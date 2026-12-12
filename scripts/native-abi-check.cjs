/*
 * 原生模块 ABI 检查（C06）。
 *
 * 用真实 Electron 主进程（不是 ELECTRON_RUN_AS_NODE）加载各原生依赖，
 * 确认 electron-rebuild 之后的 ABI 与当前 Electron 匹配。
 * 只 require 并调用无副作用的 API，不打开用户数据库、不下模型。
 *
 * 用法：npx electron scripts/native-abi-check.cjs
 */
const path = require("node:path");
const { createRequire } = require("node:module");

const projectRequire = createRequire(path.join(process.cwd(), "package.json"));
const results = [];

function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: String(detail ?? "") });
  } catch (e) {
    results.push({ name, ok: false, detail: e && e.message ? e.message : String(e) });
  }
}

check("electron", () => `${process.versions.electron} (node ${process.versions.node}, modules ${process.versions.modules})`);
check("better-sqlite3", () => {
  const Database = projectRequire("better-sqlite3");
  const db = new Database(":memory:");
  db.exec("CREATE TABLE t(a TEXT)");
  db.prepare("INSERT INTO t VALUES (?)").run("ok");
  const row = db.prepare("SELECT a FROM t").get();
  db.close();
  return `sqlite ${row.a}`;
});
check("sqlite-vec", () => {
  const Database = projectRequire("better-sqlite3");
  const sqliteVec = projectRequire("sqlite-vec");
  const db = new Database(":memory:");
  sqliteVec.load(db);
  const { version } = db.prepare("SELECT vec_version() AS version").get();
  db.close();
  return `vec_version ${version}`;
});
check("opencc", () => {
  // 与 textConvertOpenCc.ts 一致：配置与词典都从 prebuilds/assets 解析
  const path = require("node:path");
  const mod = projectRequire("opencc");
  const OpenCC = mod.OpenCC || (mod.default && mod.default.OpenCC);
  if (!OpenCC) throw new Error("导出结构变化：找不到 OpenCC 构造函数");
  const assets = path.join(
    path.dirname(projectRequire.resolve("opencc/package.json")),
    "prebuilds",
    "assets",
  );
  const cc = new OpenCC(path.join(assets, "s2t.json"));
  const tw = new OpenCC(path.join(assets, "s2twp.json"));
  return cc.convertSync("汉字") + " / " + tw.convertSync("软件和网络");
});
check("@node-rs/jieba", () => {
  // 与 ai/rag/jieba.ts 一致：Jieba.withDict(dict)
  const { Jieba } = projectRequire("@node-rs/jieba");
  const { dict } = projectRequire("@node-rs/jieba/dict");
  const jieba = Jieba.withDict(dict);
  return JSON.stringify(jieba.cut("彩读是一个本地小说阅读器", true).slice(0, 4));
});
check("onnxruntime-node", () => {
  const ort = projectRequire("onnxruntime-node");
  return `onnxruntime ${ort.env ? "env ok" : "env missing"}`;
});
check("sharp(stub)", () => {
  const sharp = projectRequire("sharp");
  return typeof sharp;
});

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log((r.ok ? "[abi] ok   " : "[abi] FAIL ") + r.name + " → " + r.detail);
}
console.log("[abi] " + (results.length - failed) + "/" + results.length + " 通过");
app_quit(failed === 0 ? 0 : 1);

function app_quit(code) {
  const { app } = require("electron");
  app.exit(code);
}
