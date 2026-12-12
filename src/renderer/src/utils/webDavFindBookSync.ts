import { digest, syncKey, uploadWebDavJson } from "./webDavJsonSync";
import { appConfirm } from "../services/appDialog";
import type { WebDavAuthPayload, WebDavWriteCondition } from "@shared/webDavIpc";
import type { BookSourceRecord } from "@shared/bookSource/types";
import { parseBookSourceJson } from "@shared/bookSource/types";
import {
  stripVoiceReadProfileApiKeysForDisk,
  stripVoiceReadSettingsApiKeysForDisk,
} from "@shared/voiceReadProfiles";
import { persistKey, persistedSettingsChangedEvent } from "../constants/appUi";
import { parseReaderBackgroundState } from "../constants/readerBackground";
import {
  deleteUnreferencedLocalBackgroundFiles,
  downloadReaderBackgroundFiles,
  pruneRemoteOrphanBackgroundFiles,
  readerBackgroundFromLocalStorage,
  uniqueCustomBackgroundFileNames,
  uploadReaderBackgroundFiles,
} from "./webDavReaderBackgroundSync";
import {
  isBookshelfBook,
  loadFindBookBookshelf,
  saveFindBookBookshelf,
  type BookshelfBook,
} from "../bookSource/findBookBookshelf";
import {
  BOOKSHELF_CATEGORY_CATALOG_KEY,
} from "../bookSource/findBookshelfCategory";
import { DEFAULT_BOOKSHELF_SORT } from "../bookSource/findBookshelfSort";
import { ipcPlain } from "../bookSource/ipcPlain";

const REPLACE_FB = "colortxt:replaceRules:findBook";
const FB_SETTINGS = "colortxt.findBook.settings";
const FB_SORT = "colortxt:findBookBookshelfSort";
const FB_CAT_FILTER = "colortxt:findBookBookshelfCategory";
const FB_SEARCH = "colortxt:findBookSearchHistory";
/** 找书同步用的阅读/编辑/语音/配色相关 ui 字段 */
const UI_READER_KEYS = [
  "theme",
  "fontSize",
  "lineHeightMultiple",
  "lineSpacingPx",
  "letterSpacingPx",
  "readerHorizontalInsetPx",
  "fontFamily",
  "pinnedOtherFonts",
  "compressBlankLines",
  "compressBlankKeepOneBlank",
  "chapterTitleBlankMode",
  "leadIndentFullWidth",
  "textConvertZh",
  "textConvertLetter",
  "textConvertDigit",
  "monacoCustomHighlight",
  "txtrDelimitedMatchCrossLine",
  "monacoAdvancedWrapping",
  "monacoCjkWrapOptimize",
  "monacoSmoothScrolling",
  "scrollbarTrackBehavior",
  "mouseWheelScrollSensitivity",
  "fastScrollSensitivity",
  "stickyChapterTitleEnabled",
  "readerClickMode",
  "readingRulerEnabled",
  "readingRulerFocusLines",
  "readingRulerDimOpacity",
  "readingRulerDimStickyTitle",
  "readingRulerTransitionEnabled",
  "markdownImageHeightPx",
  "chapterNavToolbarEnabled",
  "readerEditShowLineNumbers",
  "readerEditMinimap",
  "editAutoRefreshChapterList",
  "timedScroll",
  "readerPaletteColorEnabledOverrides",
  "readerPaletteColorEnabledOverridesLight",
  "readerPaletteColorEnabledOverridesDark",
  "readerPaletteUserPresets",
  "readerPaletteSelectedIdLight",
  "readerPaletteSelectedIdDark",
  // 旧覆盖色：仅给对端尚未迁 selectedId 的远端；读盘后 migrateLegacyReaderPaletteOverrides 会消化并删掉
  "readerPaletteOverridesLight",
  "readerPaletteOverridesDark",
  "readerBackground",
  "highlightColorsLight",
  "highlightColorsDark",
  "lineationColorsLight",
  "lineationColorsDark",
  "lineationLastColors",
  "highlightLastColor",
  "voiceRead",
] as const;

type SyncEntry = { hash: string; fileName: string };
type SyncState = Record<string, SyncEntry>;

function loadSyncState(key: string): SyncState {
  const raw = localStorage.getItem(key);
  return Object.assign(Object.create(null), raw ? JSON.parse(raw) : {});
}

function saveSyncState(key: string, state: SyncState): void {
  localStorage.setItem(key, JSON.stringify(state));
}

function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function bookContentHash(book: BookshelfBook): Promise<string> {
  return digest(JSON.stringify(book));
}

/**
 * 远端一书一文件：`书名_作者_{id短hash}.json`。
 * 去掉 \ / : * ? " < > |；绝不用 book.id（含 URL）当文件名。
 */
function shelfRemoteFileName(book: Pick<BookshelfBook, "id" | "name" | "author">): string {
  const raw = `${book.name.trim() || "未命名"}_${book.author.trim() || "佚名"}`;
  const cleaned = raw
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .replace(/_+/g, "_")
    .trim() || "book";
  const stem = `${cleaned}_${hashString(book.id).slice(0, 6)}`.slice(0, 180);
  return `${stem}.json`;
}

const SHELF_REMOTE_DIR = "FindBook/bookshelf";

function shelfRemotePath(book: Pick<BookshelfBook, "id" | "name" | "author">): string {
  return `${SHELF_REMOTE_DIR}/${shelfRemoteFileName(book)}`;
}

function isShelfBookJson(name: string): boolean {
  return name.toLowerCase().endsWith(".json");
}

function buildUiReaderJson(): string {
  let raw: Record<string, unknown> = {};
  try {
    const s = localStorage.getItem(persistKey);
    if (s) raw = JSON.parse(s) as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const out: Record<string, unknown> = { schemaVersion: 1 };
  for (const k of UI_READER_KEYS) {
    if (k in raw) out[k] = raw[k];
  }
  if (out.voiceRead && typeof out.voiceRead === "object") {
    const vr = out.voiceRead as Record<string, unknown>;
    const stripped = stripVoiceReadSettingsApiKeysForDisk(vr as never) as Record<
      string,
      unknown
    >;
    if (Array.isArray(vr.profiles)) {
      stripped.profiles = stripVoiceReadProfileApiKeysForDisk(
        vr.profiles as never,
      );
    }
    out.voiceRead = stripped;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

function applyUiReaderJson(text: string): void {
  const patch = JSON.parse(text) as Record<string, unknown>;
  if (!patch || typeof patch !== "object") {
    throw new Error("ui-reader.json 格式无效");
  }
  let raw: Record<string, unknown> = {};
  try {
    const s = localStorage.getItem(persistKey);
    if (s) raw = JSON.parse(s) as Record<string, unknown>;
  } catch {
    raw = {};
  }
  for (const k of UI_READER_KEYS) {
    if (k in patch) raw[k] = patch[k];
  }
  localStorage.setItem(persistKey, JSON.stringify(raw));
}

function peekReaderBackgroundAfterUiReader(text: string) {
  const patch = JSON.parse(text) as Record<string, unknown>;
  if (!patch || typeof patch !== "object") {
    throw new Error("ui-reader.json 格式无效");
  }
  if ("readerBackground" in patch) {
    return parseReaderBackgroundState(patch.readerBackground);
  }
  return readerBackgroundFromLocalStorage();
}

function lsGet(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function lsSet(key: string, value: string): void {
  localStorage.setItem(key, value);
}

async function putTextLines(
  auth: WebDavAuthPayload,
  path: string,
  body: string,
  condition?: WebDavWriteCondition,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };
  const text = body.endsWith("\n") ? body : `${body}\n`;
  return api.putText(auth, path, text, undefined, condition);
}

export type FindBookBookshelfSyncStats = {
  booksUploaded: number;
  booksSkipped: number;
  booksDeletedRemote: number;
  booksDownloaded: number;
  booksDownloadSkipped: number;
};

export type FindBookBookSourceSyncStats = {
  sourceCount: number;
  added: number;
  updated: number;
};

/** 上传书架（含分类 / 排序；一书一文件，增量） */
export async function uploadFindBookBookshelf(
  auth: WebDavAuthPayload,
): Promise<
  | { ok: true; stats: FindBookBookshelfSyncStats }
  | { ok: false; error: string }
> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };
  const ensure = await api.ensureLayout(auth);
  if (!ensure.ok) return ensure;

  const books = loadFindBookBookshelf(true);
  const key = await syncKey(auth);
  const state = loadSyncState(key);
  const listed = await api.list(auth, SHELF_REMOTE_DIR);
  if (!listed.ok) return listed;
  const remote = new Set(listed.entries.filter(e => !e.isDirectory && isShelfBookJson(e.name)).map(e => e.name));
  const names = new Set(books.map(shelfRemoteFileName));
  if (names.size !== books.length) return { ok: false, error: "存在重名书架文件，已停止上传" };

  let booksUploaded = 0;
  let booksSkipped = 0;
  let booksDeletedRemote = 0;
  const previous = Object.entries(state);
  const localSnapshot = JSON.stringify(books);
  if (!books.length && previous.some(([, entry]) => remote.has(entry.fileName)) &&
      !await appConfirm("本地书架为空。确定删除远端此前同步过且未修改的书籍吗？", "确认清空已同步书籍")) {
    return { ok: false, error: "已取消清空远端书架" };
  }
  for (const book of books) {
    const hash = await bookContentHash(book);
    const fileName = shelfRemoteFileName(book);
    const path = shelfRemotePath(book);
    const prev = state[book.id];
    const known = prev?.fileName === fileName;
    let condition: WebDavWriteCondition = "absent";
    if (remote.has(fileName)) {
      if (known && prev.hash === hash) {
        booksSkipped++;
        continue;
      }
      const found = await api.getText(auth, path);
      if (!found.ok) return found;
      const other: unknown = JSON.parse(found.text);
      if (!isBookshelfBook(other) || other.id !== book.id) {
        return { ok: false, error: "远端书架文件与本书不匹配：" + fileName };
      }
      const remoteHash = await bookContentHash(other);
      if (remoteHash === hash) {
        state[book.id] = { hash, fileName };
        booksSkipped++;
        continue;
      }
      if ((!known || remoteHash !== prev.hash) &&
          !await appConfirm("《" + book.name + "》的远端记录与本地不同。用本地记录覆盖远端吗？", "书架同步冲突")) {
        return { ok: false, error: "已停止上传，未覆盖冲突记录" };
      }
      condition = { etag: found.etag, lastModified: found.lastModified };
    } else if (known && !await appConfirm("《" + book.name + "》已从远端删除。重新上传吗？", "书架同步冲突")) {
      return { ok: false, error: "已停止上传，未恢复远端已删除记录" };
    }
    const result = await putTextLines(auth, path, JSON.stringify(book), condition);
    if (!result.ok) return result;
    state[book.id] = { hash, fileName };
    booksUploaded++;
  }

  // 只清理本账户曾同步且内容未变的文件，保留其他设备新建或修改的书。
  for (const [id, prev] of previous) {
    if (names.has(prev.fileName)) continue;
    if (remote.has(prev.fileName)) {
      const path = SHELF_REMOTE_DIR + "/" + prev.fileName;
      const found = await api.getText(auth, path);
      if (!found.ok) return found;
      const other: unknown = JSON.parse(found.text);
      if (!isBookshelfBook(other) || other.id !== id || await bookContentHash(other) !== prev.hash) {
        return { ok: false, error: "远端记录已变更，未删除：" + prev.fileName };
      }
      if (localSnapshot !== JSON.stringify(loadFindBookBookshelf(true))) {
        return { ok: false, error: "同步期间本地书架发生变化，已停止删除" };
      }
      const result = await api.delete(auth, path, { etag: found.etag, lastModified: found.lastModified });
      if (!result.ok) return result;
      booksDeletedRemote++;
    }
    if (state[id] === prev) delete state[id];
  }
  saveSyncState(key, state);

  const metaFiles: [string, string][] = [
    [
      "FindBook/bookshelfCategory.json",
      JSON.stringify({
        filter: lsGet(FB_CAT_FILTER, ""),
        catalog: lsGet(BOOKSHELF_CATEGORY_CATALOG_KEY, "[]"),
      }),
    ],
    [
      "FindBook/bookshelfSort.json",
      JSON.stringify(lsGet(FB_SORT, DEFAULT_BOOKSHELF_SORT)),
    ],
  ];
  for (const [path, body] of metaFiles) {
    const result = await uploadWebDavJson(auth, path, body);
    if (!result.ok) return result;
  }

  return {
    ok: true,
    stats: {
      booksUploaded,
      booksSkipped,
      booksDeletedRemote,
      booksDownloaded: 0,
      booksDownloadSkipped: 0,
    },
  };
}

/** 更新书架（增量；保留本地独有书） */
export async function downloadFindBookBookshelf(
  auth: WebDavAuthPayload,
): Promise<
  | { ok: true; stats: FindBookBookshelfSyncStats }
  | { ok: false; error: string }
> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };

  const local = loadFindBookBookshelf(true);
  const key = await syncKey(auth);
  const state = loadSyncState(key);
  const pending = new Map<string, string>();
  const cat = await api.getText(auth, "FindBook/bookshelfCategory.json");
  if (cat.ok) {
    pending.set(key + ":FindBook/bookshelfCategory.json", await digest(cat.text.trim()));
    try {
      const o = JSON.parse(cat.text) as {
        filter?: string;
        catalog?: string | unknown;
      };
      if (typeof o.filter === "string") pending.set(FB_CAT_FILTER, o.filter);
      if (typeof o.catalog === "string") {
        pending.set(BOOKSHELF_CATEGORY_CATALOG_KEY, o.catalog);
      } else if (o.catalog != null) {
        pending.set(BOOKSHELF_CATEGORY_CATALOG_KEY, JSON.stringify(o.catalog));
      }
    } catch {
      return { ok: false, error: "远端 bookshelfCategory.json 无效" };
    }
  }

  const sort = await api.getText(auth, "FindBook/bookshelfSort.json");
  if (sort.ok) {
    pending.set(key + ":FindBook/bookshelfSort.json", await digest(sort.text.trim()));
    try {
      const parsed: unknown = JSON.parse(sort.text);
      if (typeof parsed === "string" && parsed.trim()) {
        pending.set(FB_SORT, parsed.trim());
      } else if (sort.text.trim()) {
        pending.set(FB_SORT, sort.text.trim().replace(/^"|"$/g, ""));
      }
    } catch {
      const t = sort.text.trim().replace(/^"|"$/g, "");
      if (t) pending.set(FB_SORT, t);
    }
  }

  const byId = new Map(local.map(book => [book.id, book]));
  const listed = await api.list(auth, SHELF_REMOTE_DIR);
  if (!listed.ok && !/404|不存在/.test(listed.error)) return listed;
  let booksDownloaded = 0;
  let booksDownloadSkipped = 0;
  const seen = new Set<string>();
  for (const ent of listed.ok ? listed.entries : []) {
    if (ent.isDirectory || !isShelfBookJson(ent.name)) continue;
    const g = await api.getText(auth, SHELF_REMOTE_DIR + "/" + ent.name);
    if (!g.ok) return g;
    const book: unknown = JSON.parse(g.text);
    if (!isBookshelfBook(book) || seen.has(book.id)) {
      return { ok: false, error: "远端书架文件无效或重复：" + ent.name };
    }
    seen.add(book.id);
    const current = byId.get(book.id);
    const prev = state[book.id];
    const hash = await bookContentHash(book);
    if (current) {
      const localHash = await bookContentHash(current);
      if (localHash === hash || prev?.hash === hash) {
        state[book.id] = { hash, fileName: ent.name };
        booksDownloadSkipped++;
        continue;
      }
      if (localHash !== prev?.hash &&
          !await appConfirm("《" + book.name + "》有未同步的本地修改。用远端记录覆盖本地吗？", "书架同步冲突")) {
        return { ok: false, error: "已停止更新，本地书架未更改" };
      }
    }
    byId.set(book.id, book);
    state[book.id] = { hash, fileName: ent.name };
    booksDownloaded++;
  }
  if (JSON.stringify(local) !== JSON.stringify(loadFindBookBookshelf(true))) {
    return { ok: false, error: "同步期间本地书架发生变化，请重试" };
  }
  saveFindBookBookshelf([...byId.values()], true);
  for (const [name, value] of pending) lsSet(name, value);
  saveSyncState(key, state);

  return {
    ok: true,
    stats: {
      booksUploaded: 0,
      booksSkipped: 0,
      booksDeletedRemote: 0,
      booksDownloaded,
      booksDownloadSkipped,
    },
  };
}

/** 上传找书设置（阅读 UI 子集、找书设置、替换规则、搜索历史） */
export async function uploadFindBookSettings(
  auth: WebDavAuthPayload,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };
  const ensure = await api.ensureLayout(auth);
  if (!ensure.ok) return ensure;
  const files = await uploadReaderBackgroundFiles(auth);
  if (!files.ok) return files;

  const filesJson: [string, string][] = [
    ["FindBook/ui-reader.json", buildUiReaderJson()],
    ["FindBook/settings.json", lsGet(FB_SETTINGS, "{}")],
    ["FindBook/replaceRules.json", lsGet(REPLACE_FB, "[]")],
    ["FindBook/searchHistory.json", lsGet(FB_SEARCH, "[]")],
  ];
  for (const [path, body] of filesJson) {
    const r = await uploadWebDavJson(auth, path, body);
    if (!r.ok) return r;
  }
  return pruneRemoteOrphanBackgroundFiles(auth, files.byName);
}

/** 更新找书设置 */
export async function downloadFindBookSettings(
  auth: WebDavAuthPayload,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };

  const tryGet = async (rel: string) => api.getText(auth, rel);

  const ui = await tryGet("FindBook/ui-reader.json");
  if (ui.ok) {
    try {
      const prevNames = uniqueCustomBackgroundFileNames(
        readerBackgroundFromLocalStorage(),
      );
      const nextBg = peekReaderBackgroundAfterUiReader(ui.text);
      const files = await downloadReaderBackgroundFiles(auth, nextBg);
      if (!files.ok) return files;
      applyUiReaderJson(ui.text);
      await deleteUnreferencedLocalBackgroundFiles(
        prevNames,
        uniqueCustomBackgroundFileNames(nextBg),
      );
      window.dispatchEvent(new Event(persistedSettingsChangedEvent));
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "应用 ui-reader 失败",
      };
    }
  }

  const settings = await tryGet("FindBook/settings.json");
  if (settings.ok) {
    try {
      JSON.parse(settings.text);
      lsSet(FB_SETTINGS, settings.text.trim() ? settings.text : "{}");
    } catch {
      return { ok: false, error: "远端 FindBook/settings.json 无效" };
    }
  }

  const rules = await tryGet("FindBook/replaceRules.json");
  if (rules.ok) {
    try {
      JSON.parse(rules.text);
      lsSet(REPLACE_FB, rules.text.trim() ? rules.text : "[]");
    } catch {
      return { ok: false, error: "远端 replaceRules.json 无效" };
    }
  }

  const hist = await tryGet("FindBook/searchHistory.json");
  if (hist.ok) {
    try {
      JSON.parse(hist.text);
      lsSet(FB_SEARCH, hist.text.trim() ? hist.text : "[]");
    } catch {
      return { ok: false, error: "远端 searchHistory.json 无效" };
    }
  }

  return { ok: true };
}

/** 上传书源库 → FindBook/bookSource.json */
export async function uploadFindBookBookSources(
  auth: WebDavAuthPayload,
): Promise<
  | { ok: true; stats: FindBookBookSourceSyncStats }
  | { ok: false; error: string }
> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };

  const listed = await window.colorTxt.bookSourceList();
  const sources: BookSourceRecord[] = [];
  for (const item of listed) {
    const source = await window.colorTxt.bookSourceGet(item.bookSourceUrl);
    if (source) sources.push(source);
  }
  if (!sources.length) {
    return { ok: false, error: "没有可上传的书源" };
  }

  const ensure = await api.ensureLayout(auth);
  if (!ensure.ok) return ensure;

  const r = await uploadWebDavJson(
    auth,
    "FindBook/bookSource.json",
    JSON.stringify(sources, null, 2),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    stats: { sourceCount: sources.length, added: 0, updated: 0 },
  };
}

/** 更新书源库（合并：新增 / 更新，不删本地多出的源） */
export async function downloadFindBookBookSources(
  auth: WebDavAuthPayload,
): Promise<
  | { ok: true; stats: FindBookBookSourceSyncStats }
  | { ok: false; error: string }
> {
  const api = window.colorTxt?.webdav;
  if (!api) return { ok: false, error: "WebDAV 接口不可用" };

  const got = await api.getText(auth, "FindBook/bookSource.json");
  if (!got.ok) return got;

  const sources = parseBookSourceJson(got.text);
  if (!sources.length) {
    return { ok: false, error: "远端书源文件无效或为空" };
  }

  const preview = await window.colorTxt.bookSourceImportPreview(sources);
  const addUrls: string[] = [];
  const updateUrls: string[] = [];
  const commitSources: BookSourceRecord[] = [];
  for (const item of preview) {
    if (item.status === "new") {
      addUrls.push(item.source.bookSourceUrl);
      commitSources.push(item.source);
    } else if (item.status === "update") {
      updateUrls.push(item.source.bookSourceUrl);
      commitSources.push(item.source);
    }
  }
  if (!addUrls.length && !updateUrls.length) {
    return {
      ok: true,
      stats: { sourceCount: sources.length, added: 0, updated: 0 },
    };
  }
  await window.colorTxt.bookSourceImportCommit(
    ipcPlain({
      addUrls,
      updateUrls,
      sources: commitSources,
    }),
  );
  return {
    ok: true,
    stats: {
      sourceCount: sources.length,
      added: addUrls.length,
      updated: updateUrls.length,
    },
  };
}
