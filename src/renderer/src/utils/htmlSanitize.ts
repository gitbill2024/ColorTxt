/**
 * 渲染进程 HTML 消毒：AI 回答与第三方词库 HTML 都要过一遍。
 *
 * 背景：`v-html` / Shadow DOM `innerHTML` 不做任何消毒时，AI 输出或词库 HTML 里的
 * 表单、外链图片、内联框架会被原样渲染（CSP 只挡住脚本执行，挡不住这些）。
 *
 * 词库 HTML 依赖自有 CSS、`<font>`、内联配色与图片，所以单独放宽白名单；
 * AI 回答只需保留 Markdown/KaTeX 的结构。
 */
import DOMPurify from "dompurify";
import type { Config } from "dompurify";

const AI_FORBID_TAGS = [
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "link",
  "meta",
  "base",
  "template",
  "noscript",
  "audio",
  "video",
  "source",
  "track",
];

const AI_OPTIONS: Config = {
  // KaTeX 同时输出 HTML、MathML 与拉伸用的内联 SVG
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  // 默认按 body 片段解析；不加这个，<style> 会被解析到 head 而整段丢失
  FORCE_BODY: true,
  ADD_TAGS: ["semantics", "annotation"],
  FORBID_TAGS: AI_FORBID_TAGS,
  FORBID_ATTR: ["formaction", "action"],
};

const DICT_FORBID_TAGS = [
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "link",
  "meta",
  "base",
  "template",
  "noscript",
  "video",
  "audio",
  "source",
  "track",
];

const DICT_OPTIONS: Config = {
  // 维基类词条会带 <math>/<svg>；交给 DOMPurify 的 MathML/SVG 白名单处理
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  // 裸片段解析：<style> 必须在 body 里才不会被丢掉
  FORCE_BODY: true,
  // 词库靠自带 <style>、<font> 与内联样式还原排版
  ADD_TAGS: ["style", "font", "center", "big", "small"],
  ADD_ATTR: [
    "color",
    "face",
    "size",
    "align",
    "valign",
    "bgcolor",
    "border",
    "cellpadding",
    "cellspacing",
    "nowrap",
  ],
  FORBID_TAGS: DICT_FORBID_TAGS,
  FORBID_ATTR: ["formaction", "action"],
  ALLOW_DATA_ATTR: true,
  // 词库的发音/图片走 data: URI（`a[href^="data:audio/"]`、`img[src^="data:image/"]`）
  ALLOWED_URI_REGEXP:
    /^(?:(?:https?|mailto|tel|data|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
};

let hooksInstalled = false;

function ensureHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  // data: 只放行音频/图片：其它 data: 链接点开会在无 CSP 的文档里执行脚本
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    if (!el.getAttribute || el.tagName !== "A") return;
    const href = el.getAttribute("href") ?? "";
    if (/^data:/i.test(href) && !/^data:(?:audio|image)\//i.test(href)) {
      el.removeAttribute("href");
    }
  });
}

/** 词库面板在模板里直接调用消毒函数，滚动/悬停会重复触发；按输入串缓存最近结果。 */
const CACHE_LIMIT = 24;
let cachedChars = 0;
const cache = new Map<string, string>();

function sanitizeCached(
  kind: "ai" | "dict",
  html: string,
  options: Config,
): string {
  if (html.length > 256 * 1024) return DOMPurify.sanitize(html, options) as unknown as string;
  const key = `${kind}\u0000${html}`;
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const out = DOMPurify.sanitize(html, options) as unknown as string;
  const size = key.length + out.length;
  if (size > 512 * 1024) return out;
  for (const [k, v] of cache) {
    if (kind === "ai" && k.startsWith("ai\u0000")) {
      cachedChars -= k.length + v.length;
      cache.delete(k);
    }
  }
  cache.set(key, out);
  cachedChars += size;
  for (const [k, v] of cache) {
    if (cache.size <= CACHE_LIMIT && cachedChars <= 2 * 1024 * 1024) break;
    cachedChars -= k.length + v.length;
    cache.delete(k);
  }
  return out;
}

export function sanitizeAiHtml(html: string): string {
  if (!html) return "";
  ensureHooks();
  return sanitizeCached("ai", html, AI_OPTIONS);
}

export function sanitizeDictionaryHtml(html: string): string {
  if (!html) return "";
  ensureHooks();
  return sanitizeCached("dict", html, DICT_OPTIONS);
}
