import type { WebContents } from "electron";
import { randomUUID } from "node:crypto";

import type {
  BookSourceRecord,
  BookSourceSearchEvent,
  SearchBookItem,
} from "@shared/bookSource/types";
import { isTextBookSource } from "@shared/bookSource/types";
import { isFanqieSource } from "@shared/fanqie/types";

import { searchMatchTier, type SearchMatchTier } from "@shared/bookSource/url";

import { searchBook } from "./engine/webBook";
import { fanqieSearchHasMore } from "../fanqie/service";

import {
  getBookSource,
  listEnabledTextSources,
} from "./store/bookSourceStore";
import {
  hasActiveVerification,
  dismissSearchVerification,
} from "./engine/sourceVerification";

const SOURCE_TIMEOUT_MS = 30_000;

/** 弹出验证窗口后延长等待（用户手动登录/过验证码） */
const SOURCE_TIMEOUT_VERIFY_MS = 600_000;

async function raceSearchWithTimeout(
  sourceUrl: string,
  controller: AbortController,
  search: () => Promise<SearchBookItem[]>,
): Promise<SearchBookItem[]> {
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline = Date.now() + SOURCE_TIMEOUT_MS;
  let extended = false;
  const check = () => {
    if (!extended && hasActiveVerification(sourceUrl)) {
      extended = true;
      deadline = Date.now() + SOURCE_TIMEOUT_VERIFY_MS;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) controller.abort(new Error("超时"));
    else timer = setTimeout(check, Math.min(remaining, 800));
  };
  let cancel: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    check();
    return await Promise.race([search(), cancelled]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel!);
  }
}

const SOURCE_CONCURRENCY = 4;

const RESULT_EMIT_INTERVAL_MS = 300;

/** 对齐 Legado precisionSearch 默认关闭：信任书源搜索 API 返回的列表 */
const DEFAULT_PRECISION_SEARCH = false;

type SearchOptions = {
  sourceUrls?: string[];
  precisionSearch?: boolean;
  excludeSourceUrls?: string[];
};

/**
 * 解析本次搜索参与的书源：
 * - 未限定：仅启用且配置了 searchUrl 的文本源
 * - 限定 sourceUrls：按 URL 取源，**不要求 enabled**（特指搜索某源时应可用）
 * - excludeSourceUrls：无论是否限定，都从结果中剔除这些源（如番茄开关关闭时）
 */
function resolveSearchSources(options?: SearchOptions): BookSourceRecord[] {
  const exclude = new Set(
    (options?.excludeSourceUrls ?? []).filter(
      (u) => typeof u === "string" && u.trim(),
    ),
  );
  const scope = options?.sourceUrls?.filter((u) => typeof u === "string" && u.trim());
  let sources: BookSourceRecord[];
  if (scope?.length) {
    const out: BookSourceRecord[] = [];
    const seen = new Set<string>();
    for (const url of scope) {
      if (seen.has(url)) continue;
      seen.add(url);
      const source = getBookSource(url);
      if (!source || !isTextBookSource(source)) continue;
      if (!source.searchUrl?.trim()) continue;
      out.push(source);
    }
    sources = out;
  } else {
    sources = listEnabledTextSources().filter((s) => s.searchUrl?.trim());
  }
  if (exclude.size) {
    sources = sources.filter((s) => !exclude.has(s.bookSourceUrl));
  }
  return sources;
}

type SourceSearchState = {
  nextPage: number;
  hasMore: boolean;
};

type SearchSession = {
  id: string;
  cancelled: boolean;
  loadingMore: boolean;
  emit: (ev: BookSourceSearchEvent) => void;
  key: string;
  precisionSearch: boolean;
  sources: BookSourceRecord[];
  results: Record<SearchMatchTier, SearchBookItem[]>;
  sentCount: number;
  active: Map<string, AbortController>;
  detach?: () => void;
  resultIds: Set<string>;
  sourceStates: Map<string, SourceSearchState>;
  lastResultEmit: number;
};

const sessions = new Map<string, SearchSession>();

function sessionHasMore(session: SearchSession): boolean {
  for (const state of session.sourceStates.values()) {
    if (state.hasMore) return true;
  }
  return false;
}

/** 普通书源无分页占位时仅请求第一页；内置番茄源单独使用上游游标。 */
function searchUrlSupportsPagination(source: BookSourceRecord): boolean {
  const url = source.searchUrl?.trim() ?? "";
  if (!url) return false;
  if (/\{\{page\}\}/.test(url)) return true;
  if (/<[^>]*,[^>]*>/.test(url)) return true;
  if (/@js:|@Json:|@XPath:|@json:/i.test(url)) return true;
  return false;
}

function countAppendableItems(
  session: SearchSession,
  items: SearchBookItem[],
): number {
  let count = 0;
  for (const item of items) {
    const tier = searchMatchTier(item.name, item.author, session.key);
    if (session.precisionSearch && tier === "other") continue;
    if (session.resultIds.has(item.id)) continue;
    count++;
  }
  return count;
}

async function initSourceState(
  session: SearchSession,
  source: BookSourceRecord,
  itemCount: number,
  failed: boolean,
): Promise<void> {
  session.sourceStates.set(source.bookSourceUrl, {
    nextPage: 2,
    hasMore: !failed && (isFanqieSource(source)
      ? await fanqieSearchHasMore(session.key, 1)
      : itemCount > 0 && searchUrlSupportsPagination(source)),
  });
}

function emitSortedResults(session: SearchSession, force = false): void {
  if (session.cancelled || session.sentCount === session.resultIds.size) return;

  const now = Date.now();
  if (!force && now - session.lastResultEmit < RESULT_EMIT_INTERVAL_MS) return;

  session.lastResultEmit = now;

  const { exact, contains, other } = session.results;
  const items = exact.concat(contains, other);
  session.sentCount = items.length;

  session.emit({
    searchId: session.id,
    type: "result",
    items,
  });
}

/** 追加书源结果（不按书名+作者跨源合并，与 Legado 各源独立展示一致） */
function appendItems(session: SearchSession, items: SearchBookItem[]): void {
  for (const item of items) {
    const tier = searchMatchTier(item.name, item.author, session.key);
    if (session.precisionSearch && tier === "other") continue;
    if (session.resultIds.has(item.id)) continue;
    session.resultIds.add(item.id);
    session.results[tier].push(item);
  }
  emitSortedResults(session, false);
}

async function searchOneSource(
  session: SearchSession,
  source: BookSourceRecord,
  page: number,
): Promise<{ items: SearchBookItem[]; logs: string[]; failed: boolean; error?: string }> {
  const logs: string[] = [];
  const controller = new AbortController();
  session.active.set(source.bookSourceUrl, controller);
  const start = performance.now();
  try {
    const items = await raceSearchWithTimeout(
      source.bookSourceUrl,
      controller,
      () => searchBook(source, session.key, page, logs, controller.signal),
    );
    return { items, logs, failed: false };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { items: [], logs, failed: true, error };
  } finally {
    session.active.delete(source.bookSourceUrl);
    if (process.env.COLORTXT_TRACE_SYNC_HTTP === "1") {
      console.info("[bookSource] search ms", Math.round(performance.now() - start), "page", page, "aborted", controller.signal.aborted);
    }
  }
}

async function runInitialSearch(
  session: SearchSession,
  options?: SearchOptions,
): Promise<void> {
  const searchId = session.id;
  session.sources = resolveSearchSources(options);

  const total = session.sources.length;
  let completed = 0;

  session.emit({ searchId, type: "progress", completed: 0, total });

  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(SOURCE_CONCURRENCY, session.sources.length) },
    async () => {
      while (cursor < session.sources.length) {
        if (session.cancelled) return;

        const source = session.sources[cursor++];
        const { items, logs, failed, error } = await searchOneSource(session, source, 1);

        if (!session.cancelled) {
          appendItems(session, items);
          await initSourceState(session, source, items.length, failed);
        }

        if (session.cancelled) return;
        const summary = failed
          ? `[${source.bookSourceName}] 搜索失败${error ? `: ${error}` : ""}`
          : `[${source.bookSourceName}] ${items.length} 条结果`;
        const outLogs = logs.length ? [...logs, summary] : [summary];

        session.emit({
          searchId,
          type: "sourceDone",
          sourceUrl: source.bookSourceUrl,
          sourceName: source.bookSourceName,
          itemCount: items.length,
          failed,
          ...(failed && error ? { error } : {}),
          logs: outLogs,
        });

        completed += 1;
        session.emit({ searchId, type: "progress", completed, total });
      }
    },
  );

  await Promise.all(workers);

  if (session.cancelled) return;
  emitSortedResults(session, true);
  if (!sessionHasMore(session)) releaseSession(session);
  session.emit({
    searchId,
    type: "done",
    cancelled: session.cancelled,
    hasMore: sessionHasMore(session),
  });
}

async function runLoadMore(session: SearchSession): Promise<void> {
  const searchId = session.id;
  const pending = session.sources.filter((source) => {
    const state = session.sourceStates.get(source.bookSourceUrl);
    return state?.hasMore;
  });

  if (!pending.length || session.cancelled) {
    session.loadingMore = false;
    session.emit({
      searchId,
      type: "loadMoreDone",
      hasMore: sessionHasMore(session),
    });
    return;
  }

  const total = pending.length;
  let completed = 0;
  session.emit({ searchId, type: "loadMoreStart", total });
  session.emit({ searchId, type: "progress", completed: 0, total });

  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(SOURCE_CONCURRENCY, pending.length) },
    async () => {
      while (cursor < pending.length) {
        if (session.cancelled) return;

        const source = pending[cursor++];
        const state = session.sourceStates.get(source.bookSourceUrl);
        if (!state?.hasMore) continue;

        const page = state.nextPage;
        const { items, failed } = await searchOneSource(session, source, page);

        if (session.cancelled) return;

        state.nextPage = page + 1;
        const newCount = countAppendableItems(session, items);
        if (items.length) appendItems(session, items);
        state.hasMore = !failed && (isFanqieSource(source)
          ? await fanqieSearchHasMore(session.key, page)
          : newCount > 0);

        if (session.cancelled) return;
        completed += 1;
        session.emit({ searchId, type: "progress", completed, total });
      }
    },
  );

  await Promise.all(workers);
  if (session.cancelled) return;
  if (!sessionHasMore(session)) releaseSession(session);
  emitSortedResults(session, true);
  session.loadingMore = false;
  session.emit({
    searchId,
    type: "loadMoreDone",
    hasMore: sessionHasMore(session),
  });
}

function releaseSession(session: SearchSession) {
  sessions.delete(session.id);
  session.detach?.();
}

export function cancelSearch(searchId: string): void {
  const s = sessions.get(searchId);
  if (s) {
    s.cancelled = true;
    releaseSession(s);
    for (const [url, controller] of s.active) {
      controller.abort();
      if (![...sessions.values()].some(other => other.active.has(url))) {
        dismissSearchVerification(url);
      }
    }
  }
}

export function startSearch(
  key: string,
  emit: (ev: BookSourceSearchEvent) => void,
  options?: SearchOptions,
  owner?: WebContents,
): string {
  const searchId = randomUUID();
  const session: SearchSession = {
    id: searchId,
    cancelled: false,
    loadingMore: false,
    emit,
    key,
    precisionSearch: options?.precisionSearch ?? DEFAULT_PRECISION_SEARCH,
    sources: [],
    results: { exact: [], contains: [], other: [] },
    sentCount: 0,
    active: new Map(),
    resultIds: new Set(),
    sourceStates: new Map(),
    lastResultEmit: 0,
  };

  sessions.set(searchId, session);
  if (owner) {
    const close = () => cancelSearch(searchId);
    owner.once("destroyed", close);
    session.detach = () => owner.off("destroyed", close);
  }

  setImmediate(() => {
    if (!session.cancelled) void runInitialSearch(session, options);
  });

  return searchId;
}

/** Legado 搜索列表上拉加载下一页 */
export function loadMoreSearch(searchId: string): boolean {
  const session = sessions.get(searchId);
  if (!session || session.cancelled || session.loadingMore) return false;
  if (!sessionHasMore(session)) return false;

  session.loadingMore = true;
  void runLoadMore(session);
  return true;
}
