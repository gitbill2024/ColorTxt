import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "colortxt-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
const handlers = new Map();
const ipcMain = Object.assign(new EventEmitter(), {
  handle(channel, fn) { handlers.set(channel, fn); },
  removeHandler(channel) { handlers.delete(channel); },
  handleOnce() {},
});
mock.module("electron", { namedExports: {
  app: { getPath: () => root },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain,
} });
const vault = await import("./secretStorage.ts");
const guard = await import("./ipcSenderGuard.ts");
const { fetchChapterPlainTextFromRenderer: fetchText } = await import("./ai/rag/chapterPlainTextBridge.ts");
guard.installIpcSenderGuard();
const providers = await Promise.all([
  import("./voiceRead/providers/dashscopeSynthQueue.ts").then(m =>
    ["通义", m.withDashScopeSynthSlot, m.fetchDashScopeTts]),
  import("./voiceRead/providers/volcengineSynthQueue.ts").then(m =>
    ["火山", m.withVolcengineSynthSlot, m.fetchVolcengineTts]),
]);

test("密钥损坏时禁止覆盖，恢复后可重新写入", async () => {
  mkdirSync(join(root, "ai"));
  const file = join(root, "ai", "secrets.v1.json");
  for (const raw of ["{", '{"version":1,"values":null}', '{"version":2,"values":{}}']) {
    writeFileSync(file, raw);
    await assert.rejects(vault.setSecret("sample", "test"));
    assert.equal(readFileSync(file, "utf8"), raw);
  }
  rmSync(file);
  await vault.setSecret("sample", "test");
  assert.equal(await vault.getSecret("sample"), "test");
  const { syncBuiltinESMExports } = await import("node:module");
  const { default: files } = await import("node:fs/promises");
  const original = readFileSync(file);
  const rename = files.rename;
  let calls = 0;
  try {
    files.rename = async () => {
      calls++;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    syncBuiltinESMExports();
    await assert.rejects(vault.setSecret("sample", "updated"), { code: "EBUSY" });
  } finally {
    files.rename = rename;
    syncBuiltinESMExports();
  }
  assert.equal(calls, 3);
  assert.deepEqual(readFileSync(file), original);
  assert.equal(await vault.getSecret("sample"), "test");
});

const frame = { processId: 1, routingId: 2 };
test("限制窗口通道及主 frame", () => {
  const sender = { mainFrame: frame, getURL: () => "file:///app" };
  guard.trustRendererWebContents(sender, ["ok"]);
  let calls = 0;
  for (const channel of ["ok", "blocked"]) {
    ipcMain.on(channel, () => calls++);
    for (const senderFrame of [null, frame, { ...frame, routingId: 3 }]) {
      ipcMain.emit(channel, { sender, senderFrame });
    }
    ipcMain.removeAllListeners(channel);
  }
  assert.equal(calls, 1);
});

for (const mode of ["success", "timeout", "destroyed", "failure"]) {
  test("章节请求释放 " + mode, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const sender = Object.assign(new EventEmitter(), {
      mainFrame: frame,
      isDestroyed: () => false,
      send(_channel, payload) {
        if (mode === "failure") throw Error("closed");
        if (mode === "success") ipcMain.emit(payload.replyChannel, { sender, senderFrame: frame }, "text");
      },
    });
    guard.trustRendererWebContents(sender);
    const result = fetchText(sender, 1, 10);
    if (mode === "destroyed") sender.emit("destroyed");
    if (mode === "timeout") t.mock.timers.tick(20000);
    assert.equal(await result, mode === "success" ? "text" : null);
    assert.equal(sender.listenerCount("destroyed"), 0);
    assert.deepEqual(ipcMain.eventNames(), []);
  });
}

test("文本保留 BOM、CRLF 和原文件失败保护", async () => {
  const { saveEncodedText } = await import("./detectTextEncoding.ts");
  const { linkSync } = await import("node:fs");
  const file = join(root, "book.txt");
  for (const encoding of ["utf8", "utf16le"] as const) {
    writeFileSync(file, "\uFEFF旧", encoding);
    await saveEncodedText(file, "新\r\n行", encoding);
    assert.equal(readFileSync(file, encoding), "\uFEFF新\r\n行");
  }
  const original = readFileSync(file);
  await assert.rejects(saveEncodedText(file, "bad", "unknown-codec"));
  linkSync(file, join(root, "second.txt"));
  await assert.rejects(saveEncodedText(file, "bad", "utf8"), /硬链接/);
  assert.deepEqual(readFileSync(file), original);
});

test("IPC 原始监听引用可移除，被拒消息不消耗 once", () => {
  const sender = { mainFrame: frame, getURL: () => "file:///app" };
  guard.trustRendererWebContents(sender);
  let calls = 0;
  const cb = () => calls++;
  ipcMain.on("reply", cb).off("reply", cb);
  ipcMain.once("reply", cb).removeListener("reply", cb);
  assert.equal(ipcMain.listenerCount("reply"), 0);
  ipcMain.once("reply", cb);
  for (const senderFrame of [null, frame, frame]) ipcMain.emit("reply", { sender, senderFrame });
  assert.equal(calls, 1);
  assert.equal(ipcMain.listenerCount("reply"), 0);
});

test("WebDAV 取消或冲突保留本地文件，完整下载后替换", async () => {
  const { WebDavClient } = await import("./webdav/webDavClient.ts");
  const client = new WebDavClient({ baseUrl: "https://example.invalid", username: "", password: "" });
  client.request = async () => new Response("new", { headers: { "content-length": "3" } });
  const file = join(root, "cloud.txt");
  writeFileSync(file, "old");
  const ctrl = new AbortController();
  await assert.rejects(client.getToFile("fake", file, pct => {
    if (pct > 0) ctrl.abort();
  }, ctrl.signal), { name: "AbortError" });
  assert.equal(readFileSync(file, "utf8"), "old");
  await assert.rejects(client.getToFile("fake", file, pct => {
    if (pct === 0) writeFileSync(file, "local change");
  }), /本地文件已变化/);
  assert.equal(readFileSync(file, "utf8"), "local change");
  await client.getToFile("fake", file);
  assert.equal(readFileSync(file, "utf8"), "new");
});

test("快速切书、取消监听、重复替换与窗口销毁", { timeout: 15000 }, async t => {
  const { registerReaderFileIpc } = await import("./readerFileIpc.ts");
  const { saveEncodedText, detectTextFileEncoding } = await import("./detectTextEncoding.ts");
  const { once } = await import("node:events");
  const { setTimeout: delay } = await import("node:timers/promises");
  const first = join(root, "first.txt");
  const next = join(root, "next.txt");
  writeFileSync(first, "old");
  writeFileSync(next, "book");
  const received = new EventEmitter();
  const events = [];
  let closed = false;
  const sender = Object.assign(new EventEmitter(), {
    id: 100, mainFrame: frame, isDestroyed: () => closed,
    send(channel, payload) {
      events.push([channel, payload]);
      received.emit(channel, payload);
    },
  });
  const close = () => { closed = true; sender.emit("destroyed"); };
  t.after(() => { close(); ipcMain.removeAllListeners("file:stream"); handlers.clear(); });
  guard.trustRendererWebContents(sender);
  const event = { sender, senderFrame: frame };
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  registerReaderFileIpc(async file => {
    if (file === first) {
      started.resolve();
      await release.promise;
    }
    return detectTextFileEncoding(file);
  });
  const watch = file => handlers.get("file:watchCurrent")(event, file);
  await Promise.all([watch(first), watch(null)]);
  assert.equal(sender.listenerCount("destroyed"), 0);
  await Promise.all(Array.from({ length: 50 }, (_, i) => watch(i % 2 ? next : first)));
  assert.equal(sender.listenerCount("destroyed"), 1);
  await saveEncodedText(first, "ignored", "utf8");
  for (const text of ["one", "two"]) {
    const changed = once(received, "file:disk-changed");
    await saveEncodedText(next, text, "utf8");
    assert.equal((await changed)[0].path, next);
  }
  // 外部编辑器可能恢复旧时间戳，不能只接受 mtime 单调增长。
  const { utimesSync } = await import("node:fs");
  const backdated = once(received, "file:disk-changed");
  utimesSync(next, new Date(1000000000000), new Date(1000000000000));
  assert.equal((await backdated)[0].path, next);
  const stream = file => ipcMain.emit("file:stream", event, file);
  stream(first);
  await started.promise;
  for (let i = 0; i < 50; i++) {
    const ended = once(received, "file:stream-end");
    stream(next);
    await ended;
    if (!i) release.resolve();
  }
  assert.equal(sender.listenerCount("destroyed"), 2);
  await watch(first);
  const pending = watch(next);
  close();
  await pending;
  await saveEncodedText(next, "after close", "utf8");
  await delay(400);
  assert.equal(sender.listenerCount("destroyed"), 0);
  assert.equal(events.filter(([c]) => c === "file:disk-changed").length, 3);
  const chunks = events.filter(([c]) => c === "file:stream-chunk");
  assert.equal(chunks.length, 50);
  assert.ok(chunks.every(([, p]) => p.text === "two"));
  assert.ok(events.every(([c, p]) => (p.path ?? p.filePath) === next && c !== "file:stream-error"));
});

for (const [name, run, fetchTts] of providers) {
  test(name + "取消排队段落不越过前一段", { timeout: 4000 }, async () => {
    const active = Promise.withResolvers();
    const started = Promise.withResolvers();
    const first = run(async () => { started.resolve(); await active.promise; });
    await started.promise;
    const ctrl = new AbortController();
    const cancelled = run(async () => assert.fail("取消后仍执行"), ctrl.signal);
    let played = false;
    const last = run(async () => { played = true; });
    ctrl.abort();
    await assert.rejects(cancelled, /interrupted/);
    assert.equal(played, false);
    active.resolve();
    await Promise.all([first, last]);
    assert.equal(played, true);
  });

  test(name + "退避时取消，释放响应并停止重试", { timeout: 4000 }, async t => {
    const ctrl = new AbortController();
    const released = Promise.withResolvers();
    const stub = t.mock.method(globalThis, "fetch", async () =>
      new Response(new ReadableStream({ cancel() { released.resolve(); } }), { status: 429 }));
    const request = fetchTts("https://example.invalid", {}, ctrl.signal);
    await released.promise;
    ctrl.abort();
    await assert.rejects(request, /interrupted/);
    assert.equal(stub.mock.callCount(), 1);
    await assert.rejects(fetchTts("https://example.invalid", {}, ctrl.signal), /interrupted/);
    assert.equal(stub.mock.callCount(), 1);
  });
}

test("内置向量线程串行切换、取消最后一段、退出后恢复", { timeout: 15000 }, async t => {
  const { build } = await import("vite");
  const { pathToFileURL } = await import("node:url");
  const dir = join(root, "embedding");
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(join(dir, "electron.js"), "export const app = {};");
  writeFileSync(join(dir, "mock.js"), [
    "export const env = { backends: {} };",
    "export async function pipeline(_, id, opts) {",
    "  opts.progress_callback({ status: 'progress', progress: 50 });",
    "  return async text => {",
    "    if (text === 'exit') process.exit(3);",
    "    if (text === 'slow') await new Promise(resolve => setTimeout(resolve, 150));",
    "    return { dims: [1,1], data: [id.includes('bge') ? 1 : 2] };",
    "  };",
    "}",
  ].join("\n"));
  const src = join(process.cwd(), "src");
  await build({
    configFile: false, publicDir: false, logLevel: "error",
    resolve: { alias: {
      "@shared": join(src, "shared"),
      electron: join(dir, "electron.js"),
      "@huggingface/transformers": join(dir, "mock.js"),
    } },
    ssr: { noExternal: true },
    build: {
      ssr: true, outDir: dir, emptyOutDir: false, target: "node22",
      rollupOptions: {
        input: {
          backend: join(src, "main/ai/rag/embedding/localBackend.ts"),
          "ai/rag/embedding/worker": join(src, "main/ai/rag/embedding/worker.ts"),
        },
        output: { entryFileNames: "[name].js" },
      },
    },
  });
  const backend = await import(pathToFileURL(join(dir, "backend.js")).href);
  t.after(() => backend.disposeLocalEmbeddingBackend());
  const a = "bge-small-zh-v1.5", b = "multilingual-e5-small";
  const cfg = { embedding: { builtinModel: b, hfRemoteHost: "", builtinModelCacheDir: join(dir, "cache") } };
  const progress = [];
  await Promise.all([a, b, b].map(id =>
    backend.loadBuiltinEmbeddingModel(cfg, id, () => progress.push(id))));
  assert.deepEqual(progress, [a, b]);
  assert.deepEqual(await backend.embedBuiltinTexts(cfg, ["ok"]), [[2]]);
  const ctrl = new AbortController();
  const late = backend.embedBuiltinTexts(cfg, ["slow"], ctrl.signal);
  ctrl.abort();
  await assert.rejects(late, { name: "AbortError" });
  await assert.rejects(backend.embedBuiltinTexts(cfg, ["ok"], ctrl.signal), { name: "AbortError" });
  const changing = backend.embedBuiltinTexts(cfg, ["slow", "next"]);
  const switchModel = backend.loadBuiltinEmbeddingModel(cfg, a);
  await assert.rejects(changing, /MODEL_NOT_LOADED/);
  await switchModel;
  cfg.embedding.builtinModel = a;
  await assert.rejects(backend.embedBuiltinTexts(cfg, ["exit"]), /worker exited/);
  assert.equal(backend.getLoadedBuiltinModelId(), null);
  await backend.loadBuiltinEmbeddingModel(cfg, a);
  const stopped = assert.rejects(backend.embedBuiltinTexts(cfg, ["slow"]), /worker exited|disposed/);
  await backend.disposeLocalEmbeddingBackend();
  await stopped;
  await backend.loadBuiltinEmbeddingModel(cfg, a);
  assert.deepEqual(await backend.embedBuiltinTexts(cfg, ["ok"]), [[1]]);
  await backend.clearBuiltinModelCache(cfg, a);
  assert.equal(backend.getLoadedBuiltinModelId(), null);
});
