import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { build } from "vite";


// 运行实际调度和排序函数，不加载外部书源、登录窗口或用户配置。
const mocks = {
  electron: "export class BrowserWindow { constructor() { return globalThis.createWindowFixture(); } }",
  "./sourceRequestHeaders": "export const headersToLoadUrlExtraHeaders = () => '', resolveSourceRequestHeaders = () => ({})",
  "./bookSourceUserAgent": "export const getWebViewUserAgent = () => 'fixture'",
  "./cookieManager": "export const cookieHeaderForUrl = () => '', getCookieStoreDomain = () => '', getDomainFromUrl = () => '', setCookieFromResponse = () => {}",
  "entry": 'export { runBackstageWebView } from "/src/main/bookSource/engine/backstageWebView.ts"; export * from "/src/main/bookSource/searchService.ts"; export { withSourceRateLimit } from "/src/main/bookSource/engine/concurrentRateLimiter.ts";',
  "@shared/bookSource/types": "export const isTextBookSource = () => true",
  "@shared/fanqie/types": "export const isFanqieSource = () => false",
  "../fanqie/service": "export const fanqieSearchHasMore = () => false",
  "./engine/webBook": "export const searchBook = (...args) => globalThis.searchFixture(...args)",
  "./store/bookSourceStore": "export const getBookSource = () => null, listEnabledTextSources = () => globalThis.sources",
  "./engine/sourceVerification": "export const hasActiveVerification = () => false, dismissSearchVerification = url => globalThis.dismissed.push(url)",
};
const bundle = await build({
  configFile: false, logLevel: "error",
  plugins: [{
    name: "search-fixtures", enforce: "pre",
    resolveId(id) {
      if (Object.hasOwn(mocks, id)) return id;
      if (id === "@shared/bookSource/url") return this.resolve("/src/shared/bookSource/url.ts");
    },
    load(id) { if (Object.hasOwn(mocks, id)) return mocks[id]; },
  }],
  build: {
    ssr: true, write: false, minify: false, target: "node22",
    rollupOptions: { input: "entry" },
  },
});
const service = await import("data:text/javascript;base64," + Buffer.from(bundle.output[0].code).toString("base64"));
const { withSourceRateLimit } = service;
const source = i => ({ bookSourceName: String(i), bookSourceUrl: "fixture-" + i, searchUrl: "page={{page}}" });

test("按每本书的作者分级，同级保持顺序，重复页不再发送全量列表", async () => {
  globalThis.sources = [source(1)];
  globalThis.searchFixture = async () => [
    { id: "a", name: "无关", author: "甲" },
    { id: "b", name: "山海", author: "乙" },
    { id: "c", name: "小说", author: "山" },
    { id: "d", name: "山", author: "丁" },
  ];
  const owner = new EventEmitter();
  const events = [];
  const id = service.startSearch("山", e => events.push(e), {}, owner);
  await tick();
  assert.deepEqual(events.find(e => e.type === "result").items.map(i => i.id), ["c","d","b","a"]);
  assert.equal(events.at(-1).hasMore, true);
  assert.ok(service.loadMoreSearch(id));
  await tick();
  assert.equal(events.filter(e => e.type === "result").length, 1);
  assert.equal(events.at(-1).hasMore, false);
  assert.equal(service.loadMoreSearch(id), false);
  assert.equal(owner.listenerCount("destroyed"), 0);
});

test("关闭搜索窗口中止在途四个源，不影响另一个窗口同源搜索", async () => {
  globalThis.sources = Array.from({ length: 8 }, (_, i) => source(i));
  globalThis.dismissed = [];
  const signals = [];
  globalThis.searchFixture = (_, key, page, logs, signal) => {
    signals.push(signal);
    return new Promise(() => {});
  };
  const owner = new EventEmitter();
  const events = [];
  service.startSearch("A", e => events.push(e), {}, owner);
  const other = service.startSearch("B", () => {});
  await tick();
  assert.equal(signals.length, 8);
  owner.emit("destroyed");
  await tick();
  assert.equal(signals.filter(s => s.aborted).length, 4);
  assert.deepEqual(globalThis.dismissed, []);
  assert.deepEqual(events.map(e => e.type), ["progress"]);
  service.cancelSearch(other);
  await tick();
  assert.equal(globalThis.dismissed.length, 4);
  assert.equal(signals.length, 8);
  assert.ok(signals.every(s => s.aborted));
});

test("限流等待和并发排队均可立即取消，不占用后续名额", { timeout: 3000 }, async () => {
  const limited = { ...source(9), concurrentRate: "1/60000" };
  await withSourceRateLimit(limited, async () => {});
  const ctrl = new AbortController();
  const blocked = withSourceRateLimit(limited, async () => assert.fail(), false, ctrl.signal);
  ctrl.abort();
  await assert.rejects(blocked, { name: "AbortError" });
  const gate = Promise.withResolvers();
  const active = Array.from({ length: 3 }, () => withSourceRateLimit(source(8), () => gate.promise));
  const cancel = new AbortController();
  const queued = withSourceRateLimit(source(8), async () => assert.fail(), false, cancel.signal);
  const next = withSourceRateLimit(source(8), async () => "ok");
  cancel.abort();
  await assert.rejects(queued, { name: "AbortError" });
  gate.resolve();
  await Promise.all(active);
  assert.equal(await next, "ok");
});

test("后台窗口取消和超时均清理加载监听", { timeout: 3000 }, async t => {
  const windows = [];
  globalThis.createWindowFixture = () => {
    const win = new EventEmitter();
    win.webContents = Object.assign(new EventEmitter(), {
      setUserAgent() {},
      loadURL: () => new Promise(() => {}),
    });
    win.isDestroyed = () => win.closed;
    win.destroy = () => {
      win.closed = true;
      win.webContents.emit("destroyed");
      win.emit("closed");
    };
    windows.push(win);
    return win;
  };
  t.after(() => { delete globalThis.createWindowFixture; });
  const ac = new AbortController();
  const pending = service.runBackstageWebView({ signal: ac.signal });
  ac.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(service.runBackstageWebView({ signal: ac.signal }), { name: "AbortError" });
  await assert.rejects(service.runBackstageWebView({ timeoutMs: 25 }), /超时/);
  assert.equal(windows.length, 2);
  for (const win of windows) {
    assert.ok(win.closed);
    for (const event of ["did-finish-load", "did-fail-load", "destroyed"]) {
      assert.equal(win.webContents.listenerCount(event), 0);
    }
  }
});
