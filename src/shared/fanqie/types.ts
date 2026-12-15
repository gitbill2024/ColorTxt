/** 番茄小说共享标识；设备、签名和正文处理由随包提供的 Rust 核心承担。 */

/** 内置番茄书源的标识 URL（用于在书源引擎中识别并走桥接分支） */
export const FANQIE_SOURCE_URL = "fanqie://novel";

/** 内置番茄书源的显示名 */
export const FANQIE_SOURCE_NAME = "番茄小说";

/** 番茄书源的 searchUrl 占位标记（引擎据此识别走桥接分支） */
export const FANQIE_SEARCH_URL = "fanqie://novel/search";

/** 番茄书源的书籍详情 URL 占位形式：fanqie://book/<bookId> */
export function fanqieBookUrl(bookId: string): string {
  return `fanqie://book/${encodeURIComponent(bookId)}`;
}

/** 从 ColorTxt 内部书籍 URL 中解析出番茄 bookId；非番茄 URL 返回 null */
export function parseFanqieBookId(bookUrl: string): string | null {
  if (!bookUrl) return null;
  const m = /^fanqie:\/\/book\/(.+)$/.exec(bookUrl);
  if (!m) return null;
  return decodeURIComponent(m[1]);
}

/** 是否内置番茄书源 */
export function isFanqieSource(
  source: { bookSourceUrl?: string; bookSourceName?: string } | null | undefined,
): boolean {
  return Boolean(source && source.bookSourceUrl === FANQIE_SOURCE_URL);
}

/** 是否番茄书籍 URL */
export function isFanqieBookUrl(bookUrl: string | undefined | null): boolean {
  return Boolean(bookUrl && bookUrl.startsWith("fanqie://book/"));
}

/** fqapp 后端是否可达 / 后端状态 */
export type FanqieBackendStatus = {
  state: "idle" | "starting" | "ready" | "failed" | "stopping";
  coreVersion?: string;
  ok: boolean;
  baseUrl: string;
  /** 后端健康检查 HTTP 状态码（仅 ok 时） */
  httpStatus?: number;
  /** 不可达原因 */
  message?: string;
  /** 后端进程是否在运行（通过 /health 探测） */
  running: boolean;
};

export type FanqieRankQuery = { id: string; algo: number; category: number; offset: number };
export type FanqieRankOption = { name: string; value: number };
export type FanqieCursor = { offset: number; session: string };
export type FanqieDiscovery = {
  next: FanqieCursor | null;
  id: string;
  boards: FanqieRankOption[];
  categories: FanqieRankOption[];
  books: import("../bookSource/types").SearchBookItem[];
};
export type FanqieRankPage = {
  entries: { position: number; book: import("../bookSource/types").SearchBookItem }[];
  next: number | null;
};
