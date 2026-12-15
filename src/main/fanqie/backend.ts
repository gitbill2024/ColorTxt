/** 内置 Rust 核心的小说读取客户端；数据映射仍由 service.ts 负责。 */
import type { FanqieBackendStatus } from "@shared/fanqie/types";
import { ensureFanqieRuntime, fanqieRuntimeStatus } from "./runtime";

export class FanqieBackendError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "FanqieBackendError";
    this.status = status;
  }
}

async function requestJson(
  path: string,
  query: Record<string, string | number | undefined>,
  timeoutMs = 60_000,
): Promise<unknown> {
  const base = await ensureFanqieRuntime();
  const url = new URL(path, base);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    url.searchParams.set(k, String(v));
  }
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new FanqieBackendError(`番茄请求失败：${msg}`);
  }
  if (res.status === 404) {
    throw new FanqieBackendError("番茄引擎接口不存在，请检查核心版本", 404);
  }
  if (res.status >= 500) {
    throw new FanqieBackendError(`后端服务异常（HTTP ${res.status}）`, res.status);
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new FanqieBackendError("后端返回了非 JSON 响应", res.status);
  }
  const obj = asObject(json);
  if (!res.ok || obj?.success === false || (obj?.code !== undefined && Number(obj.code) !== 0)) {
    throw new FanqieBackendError(str(obj?.error) || str(obj?.message) || ('番茄请求失败（HTTP ' + res.status + '）'), res.status);
  }
  return json;
}

/** 读取后端返回的业务载荷：兼容 { data } 或裸对象两种形态 */
function unwrapData(payload: unknown): Record<string, unknown> | unknown[] | null {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(obj, "data")) {
      const d = obj.data;
      if (d !== null && d !== undefined) return d as Record<string, unknown> | unknown[];
    }
    return obj;
  }
  if (Array.isArray(payload)) return payload;
  return null;
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) {
    for (const e of v) {
      const s = str(e);
      if (s) return s;
    }
    return "";
  }
  return String(v).trim();
}

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = Number.parseInt(v.trim(), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export type FanqieSearchItem = {
  bookId: string;
  name: string;
  author: string;
  cover: string;
  intro: string;
  kind: string;
  wordCount: number;
  lastChapter: string;
};

export type FanqieSearchResult = {
  hasMore: boolean;
  nextOffset: number | null;
  items: FanqieSearchItem[];
};

/** 从单个搜索 cell 里抽取书籍字段（book_data 可能是对象或数组）。 */
function extractBookItem(cell: Record<string, unknown>): FanqieSearchItem | null {
  const bookData = asObject(cell.book_data) ?? cell;
  // book_data 可能是数组：取第一个元素作为书籍对象（对齐 fqapp 客户端行为）
  let bookObj: Record<string, unknown> = bookData;
  if (Array.isArray(cell.book_data)) {
    const first = cell.book_data[0];
    const fo = asObject(first);
    if (fo) bookObj = { ...cell, ...fo };
  }
  const bd = bookObj;
  const bookId =
    str(bd.book_id) ||
    str(bd.bookId) ||
    str(bd.item_id) ||
    str(bd.id) ||
    str(cell.book_id) ||
    "";
  const name =
    str(bd.book_name) ||
    str(bd.title) ||
    str(bd.name) ||
    str(bd.raw_book_name) ||
    "";
  if (!bookId || !name) return null;
  const author =
    str(bd.author_name) ||
    str(bd.author) ||
    str(bd.author_text) ||
    "";
  const cover =
    str(bd.thumb_url) ||
    str(bd.audio_thumb_uri) ||
    str(bd.cover) ||
    str(bd.cover_url) ||
    str(bd.book_cover) ||
    "";
  const intro = str(bd.abstract) || str(bd.intro) || str(bd.description) || "";
  const kind = str(bd.category) || str(bd.kind) || str(bd.cat_name) || "";
  const wordCount = num(
    bd.word_number ??
      bd.wordNumber ??
      bd.word_num ??
      bd.words_count,
  );
  const lastChapter = str(bd.last_chapter) || str(bd.last_chapter_title) || "";
  return {
    bookId,
    name,
    author,
    cover,
    intro,
    kind,
    wordCount,
    lastChapter,
  };
}

/** 搜索小说（tab_type=3 书籍；不传则取第一个含书籍的 tab） */
export async function searchFanqieBooks(
  query: string,
  offset = 0,
  count = 20,
): Promise<FanqieSearchResult> {
  const payload = await requestJson("/api/v1/search", {
    query,
    offset,
    count,
    tab_type: 3,
  });
  const data = unwrapData(payload);
  const root = asObject(data ?? payload) ?? {};
  const tabs = asArray(root.search_tabs).length
    ? asArray(root.search_tabs)
    : asArray(asObject(root.data)?.["search_tabs"] ?? []);
  let items: FanqieSearchItem[] = [];
  let hasMore = false;
  let nextOffset: number | null = null;
  for (const rawTab of tabs) {
    const tab = asObject(rawTab);
    if (!tab) continue;
    if (tab.tab_type !== undefined && Number(tab.tab_type) !== 3) continue;
    for (const rawCell of asArray(tab.data)) {
      const cell = asObject(rawCell);
      if (!cell) continue;
      const fb = extractBookItem(cell);
      if (fb) items.push(fb);
    }
    hasMore = hasMore || tab.has_more === true || tab.has_more === 1;
    if (tab.next_offset !== undefined) {
      nextOffset = num(tab.next_offset);
    }
  }
  // 去重
  const seen = new Set<string>();
  items = items.filter((it) => {
    if (seen.has(it.bookId)) return false;
    seen.add(it.bookId);
    return true;
  });
  return { hasMore, nextOffset, items };
}

export type FanqieBookDetail = {
  bookId: string;
  name: string;
  author: string;
  cover: string;
  intro: string;
  kind: string;
  wordCount: number;
  lastChapter: string;
  creationStatus: number;
  serialCount: number;
  score: string;
  tags: string[];
  tocUrl: string;
};

/** 读取书籍详情（/api/v1/books/{id}/detail） */
export async function getFanqieBookDetail(bookId: string): Promise<FanqieBookDetail | null> {
  const id = encodeURIComponent(bookId);
  const payload = await requestJson(`/api/v1/books/${id}/detail`, {});
  const data = unwrapData(payload);
  const d = asObject(data ?? payload) ?? {};
  const name =
    str(d.book_name) || str(d.title) || str(d.name) || str(d.book_title) || "";
  const gotId = str(d.book_id) || bookId;
  if (!gotId || !name) return null;
  const authorObj = asObject(d.author) ?? asObject(d.author_data) ?? {};
  const author =
    str(d.author_name) ||
    str(authorObj.user_name) ||
    str(d.author) ||
    str(d.author_text) ||
    "";
  const cover =
    str(d.thumb_url) || str(d.cover) || str(d.cover_url) || str(d.book_cover) || "";
  const intro = str(d.abstract) || str(d.intro) || str(d.description) || "";
  const kind = str(d.category) || str(d.category_name) || str(d.cat_name) || "";
  const wordCount = num(d.word_number ?? d.wordNumber);
  const lastChapter = str(d.last_chapter_title) || str(d.last_chapter) || "";
  const creationStatus = num(d.creation_status ?? d.creationStatus);
  const serialCount = num(d.serial_count ?? d.serialCount);
  const score = str(d.score);
  const tags = str(d.tags)
    ? str(d.tags).split(/[,，]/).map((s) => s.trim()).filter(Boolean)
    : [];
  return {
    bookId: gotId,
    name,
    author,
    cover,
    intro,
    kind,
    wordCount,
    lastChapter,
    creationStatus,
    serialCount,
    score,
    tags,
    tocUrl: str(d.directory_url) || "",
  };
}

export type FanqieChapter = {
  itemId: string;
  title: string;
  index: number;
  isVip: boolean;
};

export type FanqieDirectory = {
  bookId: string;
  chapters: FanqieChapter[];
};

/** 读取章节目录（/api/v1/books/{id}/directory） */
export async function getFanqieDirectory(bookId: string): Promise<FanqieDirectory | null> {
  const id = encodeURIComponent(bookId);
  const payload = await requestJson(`/api/v1/books/${id}/directory`, {});
  const data = unwrapData(payload);
  const root = asObject(data ?? payload) ?? {};
  // 不同后端/协议版本章节列表字段名不一，逐个尝试
  const chapterList =
    root.item_data_list ??
    root.item_list ??
    root.chapter_list_with_chapter_num ??
    root.chapterList ??
    root.chapter_list;
  const items = asArray(chapterList);
  if (items.length === 0) {
    const arr = asArray(root.data);
    if (arr.length) {
      return { bookId, chapters: arr.map(mapChapter) };
    }
    return null;
  }
  return { bookId, chapters: items.map(mapChapter) };
}

function mapChapter(raw: unknown, idx: number): FanqieChapter {
  const c = asObject(raw) ?? {};
  const itemId =
    str(c.item_id) || str(c.itemId) || str(c.chapter_id) || str(c.chapterId) || str(c.id) || "";
  const title = str(c.title) || str(c.chapter_title) || str(c.chapter_name) || `第${idx + 1}章`;
  return {
    itemId,
    title,
    index: idx,
    isVip: Boolean(c.is_vip ?? c.isVip ?? false),
  };
}

/** 读取已解密的章节正文（/api/v1/chapters/{itemId}/novel） */
export async function getFanqieChapterContent(itemId: string): Promise<string> {
  const id = encodeURIComponent(itemId);
  const payload = await requestJson(`/api/v1/chapters/${id}/novel`, {}, 60_000);
  const data = unwrapData(payload);
  const d = asObject(data ?? payload) ?? {};
  let content = str(d.content);
  if (!content) {
    // 有些后端把正文放在 data.data 或 item_infos
    const inner = asObject(d.data);
    if (inner) content = str(inner.content ?? inner.text);
  }
  if (!content) {
    const infos = asObject(d.item_infos);
    if (infos) {
      const val = infos[itemId] ?? infos[str(d.item_id)];
      const iv = asObject(val);
      if (iv) content = str(iv.content);
    }
  }
  if (!content) {
    throw new FanqieBackendError("后端未返回章节正文");
  }
  return content;
}

/** 只探测已启动核心，不因打开设置而启动进程。 */
export async function probeFanqieBackend(timeoutMs = 3_000): Promise<FanqieBackendStatus> {
  const current = fanqieRuntimeStatus();
  if (current.state !== "ready") return current;
  try {
    const response = await fetch(current.baseUrl + "/health", { signal: AbortSignal.timeout(timeoutMs) });
    const data = await response.json();
    if (!response.ok || data.status !== "ok") throw new Error("番茄引擎健康检查失败");
    return { ...current, httpStatus: response.status };
  } catch {
    return { ...current, ok: false, state: "failed", message: "番茄引擎暂时不可用，请重试" };
  }
}

import type { FanqieRankQuery, FanqieRankOption } from "@shared/fanqie/types";

function rows(value: unknown) {
  return Array.isArray(value) ? value.map(asObject).filter((v): v is Record<string, unknown> => !!v) : [];
}

function novel(cell: Record<string, unknown>) {
  const book = rows(cell.book_data)[0];
  // 只接受小说区块中的正文书卡，不递归采集帖子、音频或关联媒体。
  if (!book || String(book.genre) !== "0" || String(book.type) !== "0" ||
      typeof book.book_id !== "string" || !/^\d{1,20}$/.test(book.book_id)) return null;
  return extractBookItem(book);
}

function options(raw: unknown, label: string, field: string): FanqieRankOption[] {
  const result = new Map<number, string>();
  for (const row of rows(raw)) {
    const value = row[field], name = str(row[label]);
    if (name && typeof value === "number" && Number.isSafeInteger(value) && value >= 0) result.set(value, name);
  }
  return Array.from(result, ([value, name]) => ({ value, name }));
}

export async function fetchDiscovery(cursor?: import("@shared/fanqie/types").FanqieCursor) {
  if (cursor !== undefined && (!Number.isSafeInteger(cursor?.offset) || cursor.offset <= 0 ||
      typeof cursor.session !== "string" || cursor.session.length > 2048)) throw new FanqieBackendError("推荐分页参数无效");
  const offset = cursor?.offset ?? 0;
  const data = asObject(unwrapData(await requestJson("/api/v1/recommend/homepage", { tab_type: 2, offset, session_id: cursor?.session }, 30000)));
  const tab = rows(data?.tab_item).find(t => t.tab_type === 2);
  if (!Array.isArray(tab?.cell_data)) throw new FanqieBackendError("小说首页数据格式异常");
  const cells = rows(tab.cell_data);
  const rank = cells.find(c => c.show_type === 511);
  const catalog = asObject(rank?.rank_with_category_data);
  const id = str(rank?.cell_id_str);
  const books = new Map<string, FanqieSearchItem>();
  for (const feed of cells.filter(c => c.show_type === 384)) {
    for (const group of rows(feed.cell_data).filter(c => c.show_type === 385)) {
      for (const card of rows(group.cell_data)) {
        for (const book of rows(card.book_data)) {
          const item = novel({ book_data: [book] });
          if (item) books.set(item.bookId, item);
        }
      }
    }
  }
  // 外层页签的偏移量随请求推进，内层 385 的 next_offset 只是本批卡片数。
  const next = num(tab.next_offset);
  return {
    next: Number.isSafeInteger(next) && next > offset
      ? { offset: next, session: str(tab.session_id) || cursor?.session || "" } : null,
    id,
    boards: /^\d{1,20}$/.test(id) ? options(catalog?.rank_algo_list, "rank_name", "rank_algo")
      .filter(({ name }) => !/短剧|漫剧|漫画|听书|音频|有声|视频|影视/.test(name)) : [],
    categories: options(catalog?.sub_info_list, "info_name", "info_id"),
    books: [...books.values()],
  };
}

export async function fetchRankPage(q: FanqieRankQuery) {
  if (typeof q?.id !== "string" || !/^\d{1,20}$/.test(q.id) ||
      ![q.algo, q.category, q.offset].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new FanqieBackendError("榜单参数无效");
  }
  const data = asObject(unwrapData(await requestJson("/api/v1/rank/" + q.id, {
    algo_type: q.algo, rank_sub_info_id: q.category, offset: q.offset || undefined,
  }, 30000)));
  const view = asObject(data?.cell_view);
  if (!Array.isArray(view?.cell_data)) throw new FanqieBackendError("榜单数据格式异常");
  const cards = rows(view.cell_data).flatMap(c => Array.isArray(c.book_data) ? [c] : rows(c.cell_data));
  const entries = cards.flatMap((card, i) => {
    const book = novel(card);
    return book ? [{ book, position: q.offset + i + 1 }] : [];
  });
  const next = num(data?.next_offset);
  return { entries, next: data?.has_more === true && Number.isSafeInteger(next) && next > q.offset ? next : null };
}
