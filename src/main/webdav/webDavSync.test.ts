import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { build } from "vite";
import { WebDavClient } from "./webDavClient.ts";

test("WebDAV 创建和覆盖均绑定远端版本，冲突时禁止无条件重试", async t => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.headers);
    req.resume();
    if (req.method === "PROPFIND") {
      res.writeHead(207);
      res.end('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/book.zip</d:href><d:propstat><d:prop><d:getetag>&quot;v2&quot;</d:getetag></d:prop></d:propstat></d:response></d:multistatus>');
      return;
    }
    if (req.method === "GET") {
      res.writeHead(200, { ETag: '"v1"', "Last-Modified": "Sun, 06 Nov 1994 08:49:37 GMT" });
      res.end("old");
      return;
    }
    // 读取后第二台设备已写入 v2。
    const allowed = req.headers["if-match"] === '"v2"';
    res.writeHead(allowed ? 204 : 412);
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = "http://127.0.0.1:" + server.address().port + "/book.json";
  const client = new WebDavClient({ baseUrl: url, username: "test", password: "" });
  const old = await client.getText(url);
  await assert.rejects(client.putText(url, "x", undefined, old), /412/);
  await assert.rejects(client.delete(url, old), /412/);
  await assert.rejects(client.putText(url, "x", undefined, "absent"), /412/);
  await assert.rejects(client.delete(url, { ...old, etag: 'W/"v1"' }), /412/);
  await assert.rejects(client.delete(url, { etag: null, lastModified: null }), /版本/);
  await client.putText(url, "x", undefined, { ...old, etag: '"v2"' });
  assert.equal(requests.length, 6);
  assert.equal(requests[1]["if-match"], '"v1"');
  assert.equal(requests[2]["if-match"], '"v1"');
  assert.equal(requests[3]["if-none-match"], "*");
  assert.equal(requests[4]["if-unmodified-since"], old.lastModified);
  const [entry] = await client.list(url.replace("book.json", ""));
  assert.equal(entry.etag, '"v2"');
  const file = new URL("./webDavSync.test.ts", import.meta.url);
  const { fileURLToPath } = await import("node:url");
  const progress = [];
  await assert.rejects(client.putFile(url, fileURLToPath(file), undefined, n => progress.push(n), old), /412/);
  assert.ok(!progress.includes(100));
  await client.putFile(url, fileURLToPath(file), undefined, n => progress.push(n), entry);
  assert.equal(progress.at(-1), 100);
});

// 使用实际书架解析和同步逻辑，只替换浏览器对话框及不相关的界面依赖。
const [bundle] = await build({
  configFile: false, logLevel: "error",
  plugins: [{
    name: "shelf-test", enforce: "pre",
    resolveId(id) {
      if (id === "entry" || id.endsWith("/appDialog") || id.endsWith("/findBookshelfCategory") ||
          id.endsWith("/findBookshelfSort")) return id;
    },
    load(id) {
      if (id === "entry") return 'export { uploadFindBookBookshelf, downloadFindBookBookshelf } from "/src/renderer/src/utils/webDavFindBookSync.ts"; export { uploadWebDavJson } from "/src/renderer/src/utils/webDavJsonSync.ts";';
      if (id.endsWith("/appDialog")) return "export const appConfirm = () => globalThis.confirm();";
      if (id.endsWith("/findBookshelfCategory")) return 'export const BOOKSHELF_CATEGORY_CATALOG_KEY = "catalog";';
      if (id.endsWith("/findBookshelfSort")) return 'export const DEFAULT_BOOKSHELF_SORT = "default";';
    },
  }],
  build: {
    write: false, minify: false, target: "esnext",
    lib: { entry: "entry", formats: ["es"] },
    rollupOptions: {
      input: "entry", treeshake: { moduleSideEffects: false },
      external: id => /^(?:@shared|\.\.\/constants)/.test(id) ||
        /(?:webDavReaderBackgroundSync|ipcPlain|findBookshelfDisplay)$/.test(id),
    },
  },
});
const shelf = await import("data:text/javascript;base64," + Buffer.from(bundle.output[0].code).toString("base64"));

test("书架保留异端新增和改动，拒绝陈旧覆盖，区分用户和本地损坏", async t => {
  const local = new Map();
  const remote = new Map();
  const key = "colortxt:findBookBookshelf";
  const dir = "FindBook/bookshelf/";
  const auth = { username: "first", url: "https://example.invalid" };
  const book = { id: "a", name: "A", author: "author", intro: "", coverUrl: "", kind: "",
    tocUrl: "", bookUrl: "a", origin: "local", originName: "test", savedAt: 1 };
  const set = books => local.set(key, JSON.stringify(books));
  const api = {
    ensureLayout: async () => ({ ok: true }),
    list: async () => ({ ok: true, entries: [...remote.keys()].filter(p => p.startsWith(dir))
      .map(p => ({ name: p.slice(dir.length), isDirectory: false })) }),
    getText: async (_, p) => remote.has(p) ? { ok: true, text: remote.get(p), etag: '"v1"' }
      : { ok: false, error: "404" },
    putText: async (_, p, text, type, condition) => {
      assert.equal(remote.has(p) ? condition.etag : condition, remote.has(p) ? '"v1"' : "absent");
      remote.set(p, text);
      return { ok: true };
    },
    delete: async (_, p, condition) => {
      assert.equal(condition.etag, '"v1"');
      remote.delete(p);
      return { ok: true };
    },
  };
  globalThis.window = { colorTxt: { webdav: api } };
  globalThis.localStorage = { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v) };
  globalThis.confirm = () => false;
  t.after(() => { delete globalThis.window; delete globalThis.localStorage; delete globalThis.confirm; });
  const config = "Main/settings.json";
  assert.ok((await shelf.uploadWebDavJson(auth, config, '{"font":1}')).ok);
  assert.ok((await shelf.uploadWebDavJson(auth, config, '{"font":2}')).ok);
  remote.set(config, '{"font":3}');
  assert.equal((await shelf.uploadWebDavJson(auth, config, '{"font":4}')).ok, false);
  assert.equal(remote.get(config), '{"font":3}');
  assert.equal((await shelf.uploadWebDavJson(auth, config, "{")).ok, false);
  assert.equal(remote.get(config), '{"font":3}');
  set([book]);
  const other = dir + "other.json";
  remote.set(other, JSON.stringify({ ...book, id: "b", bookUrl: "b", name: "B" }));
  assert.ok((await shelf.uploadFindBookBookshelf(auth)).ok);
  assert.ok(remote.has(other));
  const path = [...remote.keys()].find(p => p.startsWith(dir) && p !== other);
  set([{ ...book, savedAt: 2 }]);
  assert.ok((await shelf.uploadFindBookBookshelf(auth)).ok);
  const changed = JSON.stringify({ ...book, savedAt: 3 });
  remote.set(path, changed);
  set([{ ...book, savedAt: 4 }]);
  assert.equal((await shelf.uploadFindBookBookshelf(auth)).ok, false);
  assert.equal((await shelf.downloadFindBookBookshelf(auth)).ok, false);
  assert.equal(JSON.parse(local.get(key))[0].savedAt, 4);
  assert.equal(remote.get(path), changed);
  set([]);
  globalThis.confirm = () => true;
  assert.equal((await shelf.uploadFindBookBookshelf(auth)).ok, false);
  assert.ok(remote.has(path));
  remote.set(path, JSON.stringify({ ...book, savedAt: 2 }));
  assert.ok((await shelf.uploadFindBookBookshelf({ ...auth, username: "second" })).ok);
  assert.ok(remote.has(path));
  local.set(key, "{");
  await assert.rejects(shelf.uploadFindBookBookshelf(auth));
  assert.ok(remote.has(path));
  set([]);
  assert.ok((await shelf.uploadFindBookBookshelf(auth)).ok);
  assert.equal(remote.has(path), false);
  assert.ok(remote.has(other));
});
