/*
 * 真实 Electron 启动回归（C08）。
 *
 * 用隔离的 --user-data-dir 与临时书籍目录启动 dist/ 里真实的主进程，通过 DevTools 协议
 * 在真实渲染进程里断言：应用能起来、preload 桥可用、真实 IPC 能读到不同编码的 TXT、
 * 保存后能读回、连续开关不崩、窗口关闭后进程干净退出、同一 userData 重启后数据还在。
 *
 * 不读写用户的真实书籍、登录态、WebDAV 或配置目录。
 * 前置条件：先跑过一次构建（dist/main、dist/preload、dist/renderer 必须存在且比源码新）。
 *
 * 用法：node scripts/app-smoke-test.cjs [--keep]
 *   --fast 两次开关，跳过大文件与快速切章压力。--profile 独立采集同窗加载和 GC。
 *   --profile-search 采集小说式样本的搜索分支（零命中/唯一命中/高频/连续改写/清空）与内存。
 *   --keep 保留临时目录，便于失败后排查。
 */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const iconv = require("iconv-lite");

const keep = process.argv.includes("--keep");
let step = "init";
const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");

function fail(message) {
  console.error("[app-smoke] FAIL " + message);
  process.exitCode = 1;
}

function newestMtime(dir) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(full));
    else newest = Math.max(newest, fs.statSync(full).mtimeMs);
  }
  return newest;
}

/** 构建产物必须存在且不早于源码，否则测的是旧代码 */
function assertFreshBuild() {
  for (const sub of ["main", "preload", "renderer"]) {
    const dir = path.join(dist, sub);
    assert.ok(fs.existsSync(dir), `缺少构建产物 ${path.relative(root, dir)}，请先运行 npm run build 或 electron-vite build`);
  }
  const built = newestMtime(dist);
  const src = Math.max(newestMtime(path.join(root, "src", "main")), newestMtime(path.join(root, "src", "renderer")));
  if (built < Math.max(src, newestMtime(path.join(root,"src/preload")), newestMtime(path.join(root,"src/shared")),fs.statSync(path.join(root,"electron.vite.config.ts")).mtimeMs)) {
    throw new Error("[app-smoke] 注意：dist 早于 src，测到的是旧代码（建议先重新构建）");
  }
}

const chapters = [
  "第一章 启程",
  "　　山路很窄，他把行囊往肩上又挪了一次。",
  "第二章 夜宿",
  "　　客栈的灯在风里晃，柜台后没有人。",
  "第三章 归途",
  "　　他终于看见城门上的字，和记忆里一样斑驳。",
];
const fast = process.argv.includes("--fast");
assert.ok(!(fast && process.argv.includes("--profile")), "请选择一种模式");
assert.ok(!(process.argv.includes("--profile") && process.argv.includes("--profile-search")), "请选择一种采集模式");
const lines = chapters.flatMap((line,i) => i % 2 ? [line,...Array.from({length:120},(_,j)=> "　　河岸的风吹过小镇，旅人停在石桥旁。段落"+i+"-"+j)] : [line]);
const bookText = lines.join("\r\n") + "\r\n";

function prepareFixtures(base) {
  const books = path.join(base, "books");
  fs.mkdirSync(books, { recursive: true });
  const utf8 = path.join(books, "utf8.txt");
  fs.writeFileSync(utf8, bookText, "utf8");
  const gbk = path.join(books, "gbk.txt");
  fs.writeFileSync(gbk, iconv.encode(bookText, "gbk"));
  const u16 = path.join(books, "utf16le-bom.txt");
  fs.writeFileSync(u16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(bookText, "utf16le")]));
  // 大文件样本：重复正文行 + 末尾一行唯一标记（用来测「全文搜索仍需整篇扫描」）
  const blockLine = "　　这一段用于测量大文件读取路径。\r\n";
  const markerLine = "　　唯一标记行XYZ\r\n";
  const buildBig = (mib) => {
    const target = mib * 1024 * 1024;
    const times = Math.max(1, Math.ceil((target - Buffer.byteLength(markerLine)) / Buffer.byteLength(blockLine)));
    const text = blockLine.repeat(times) + markerLine;
    const file = path.join(books, `big-${mib}m.txt`);
    fs.writeFileSync(file, text, "utf8");
    return { file, chars: text.length };
  };
  const b1 = fast ? null : buildBig(1);
  const b10 = buildBig(10);
  const b50 = fast ? null : buildBig(50);
  return {
    books,
    utf8,
    gbk,
    u16,
    big: b10.file,
    bigChars: b10.chars,
    sized: { 1: b1?.file, 10: b10.file, 50: b50?.file },
  };
}

function getFreePort() {
  const net = require("node:net");
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForTarget(port, deadline) {
  const url = `http://127.0.0.1:${port}/json/list`;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      const list = await res.json();
      // 只认已经导航到应用页面的目标：早期 about:blank 目标随后会被替换，连上去会立刻 context destroyed
      const page = list.find(
        (t) => t.type === "page" && /index\.html/.test(t.url) && t.webSocketDebuggerUrl,
      );
      if (page) return page;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

/** 等某个 url 含 needle 的可调试页面出现（辅助窗口用） */
async function waitForTargetUrl(port, needle, deadline) {
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(
        (t) => t.type === "page" && String(t.url).includes(needle) && t.webSocketDebuggerUrl,
      );
      if (page) return page;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return null;
}

function connect(wsUrl) {
  const { WebSocket } = require("ws");
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
    const pending = new Map();
    function track(id, res, rej, method) {
      const deadline = setTimeout(() => {
        pending.delete(id);
        rej(new Error("CDP 超时 " + method));
      }, 30000);
      pending.set(id, { res, rej, deadline, method });
    }
    function disconnect(error) {
      clearTimeout(timer);
      reject(error);
      for (const slot of pending.values()) {
        clearTimeout(slot.deadline);
        slot.rej(error);
      }
      pending.clear();
      ws.terminate();
    }
    ws.once("close", () => disconnect(new Error("CDP disconnected")));
    let seq = 0;
    const timer = setTimeout(() => disconnect(new Error("CDP 连接超时")), 15000);
    ws.on("open", () => {
      clearTimeout(timer);
      resolve({
        evaluate: (expression, awaitPromise = true) =>
          new Promise((res, rej) => {
            const id = ++seq;
            track(id, res, rej, "Runtime.evaluate");
            ws.send(JSON.stringify({
              id,
              method: "Runtime.evaluate",
              params: { expression, awaitPromise, returnByValue: true, userGesture: true },
            }));
          }),
        send: (method, params) =>
          new Promise((res, rej) => {
            const id = ++seq;
            track(id, res, rej, method);
            ws.send(JSON.stringify({ id, method, params }));
          }),
        close: () => ws.close(),
      });
    });
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const slot = pending.get(msg.id);
      if (!slot) return;
      pending.delete(msg.id);
      clearTimeout(slot.deadline);
      if (msg.error) slot.rej(new Error(JSON.stringify(msg.error)));
      else if (msg.result?.exceptionDetails) {
        slot.rej(new Error(msg.result.exceptionDetails.exception?.description || "renderer 抛异常"));
      } else slot.res(slot.method === "Runtime.evaluate" ? msg.result?.result?.value : msg.result);
    });
    ws.on("error", disconnect);
  });
}

function startApp(userData, bookPath, port) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RUN_AS_NODE_ORIGIN;
  delete env.NODE_OPTIONS;
  const args = [
    ...(process.platform === "win32" || process.getuid?.() === 0 ? ["--no-sandbox"] : []),
    "--disable-backgrounding-occluded-windows",
    "--user-data-dir=" + userData,
    "--remote-debugging-port=" + port,

    path.join(dist, "main", "index.js"),
  ];
  if (bookPath) args.push(bookPath);
  const child = spawn(require("electron"), args, { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const logs = [];
  child.stdout.on("data", (d) => logs.push(d.toString()));
  child.stderr.on("data", (d) => logs.push(d.toString()));
  return { child, logs };
}

/** 等待子进程自己退出；超时才强杀，便于区分「正常退出」与「卡死」 */
function waitExit(handle, ms = 15000) {
  return new Promise((resolve) => {
    if (handle.child.exitCode !== null) return resolve({ code: handle.child.exitCode, killed: false });
    const timer = setTimeout(() => {
      handle.child.kill();
      resolve({ code: null, killed: true });
    }, ms);
    handle.child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, killed: false });
    });
  });
}

function stopApp(handle) {
  return new Promise((resolve) => {
    if (handle.child.exitCode !== null || handle.child.signalCode) return resolve(handle.child.exitCode);
    handle.child.once("exit", (code) => resolve(code));
    handle.child.kill();
  });
}

/** 轮询等待渲染进程里出现指定文本（真实打开书籍/目录/正文需要时间） */
async function waitForText(cdp, needle, ms, label) {
  const deadline = Date.now() + ms;
  let last = "";
  while (Date.now() < deadline) {
    const text = await cdp
      .evaluate("document.body.innerText || ''")
      .catch(() => null);
    if (typeof text === "string") {
      last = text;
      if (text.includes(needle)) return text;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${label}：未在 ${ms}ms 内出现「${needle}」，当前正文片段：${last.slice(0, 200)}`);
}

/** 用真实鼠标事件点元素（走 Chromium 命中测试，和用户点击一致；合成 .click() 不会） */
async function realClick(cdp, selectorExpr, label) {
  const rect = await cdp.evaluate(`(() => {
    const el = (${selectorExpr});
    if (!el) return null;
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return { empty: true, x: r.x, y: r.y, w: r.width, h: r.height };
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!rect) throw new Error(`${label}：找不到元素`);
  if (rect.empty) throw new Error(`${label}：元素尺寸为 0（不可见）${JSON.stringify(rect)}`);
  const base = { x: Math.round(rect.x), y: Math.round(rect.y), button: "left", clickCount: 1 };
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...base, button: "none", clickCount: 0 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
  await new Promise((r) => setTimeout(r, 60));
}

/** 渲染进程 JS 堆（MiB）。优先用 performance.memory，取不到则退回 CDP Performance 指标。 */
async function dropBook(cdp,file){
  const point = await cdp.evaluate(`(() => {
    const el=document.querySelector('[data-drop-zone=reader]') || document.body;
    const r=el.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  for(const type of ["dragEnter","dragOver","drop"]) {
    await cdp.send("Input.dispatchDragEvent",{type,...point,data:{items:[],files:[file],dragOperationsMask:1}});
  }
}

async function inspect(cdp) {
  return cdp.evaluate(`(async () => {
    if (!window.__readerApi) {
      const url = document.querySelector('link[rel=modulepreload][href*="FindBookPanel"]')?.href;
      if(!url) throw Error("Monaco chunk missing");
      window.__readerApi = Object.values(await import(url)).find(v=>v?.getModels && v?.getEditors);
    }
    const api = window.__readerApi, ed = api.getEditors().find(e=>e.getDomNode()?.isConnected);
    const top = ed?.getVisibleRanges()[0]?.startLineNumber;
    return {models:api.getModels().length, editors:api.getEditors().length,top,
      line:ed?.getModel()?.getLineContent(top || 1), selected:ed?.getModel()?.getValueInRange(ed.getSelection()),
      count:ed?.getModel()?.getLineCount()};
  })()`);
}

async function readHeapMB(cdp) {
  const {usedSize} = await cdp.send("Runtime.getHeapUsage", {});
  assert.ok(usedSize > 0);
  return usedSize / 1048576;
}

/** 点侧栏页签（aria-label 或 title 前缀匹配）。返回是否找到。 */
function openTab(cdp, want) {
  return cdp.evaluate(`(() => {
    const want = ${JSON.stringify("__W__")};
    const b = Array.from(document.querySelectorAll('.activityTabBtn'))
      .find((e) => ((e.getAttribute('aria-label') || e.title || '').trim()).startsWith(want));
    if (!b) return false;
    b.click();
    return true;
  })()`.replace('"__W__"', JSON.stringify(want)));
}

/** 原生 setter 写搜索框（直接赋值不触发 v-model） */
function setSearchQuery(cdp, text) {
  return cdp.evaluate(`(() => {
    const input = document.querySelector('.searchInput');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify("__Q__")});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`.replace('"__Q__"', JSON.stringify(text)));
}

/** 从正文里读「共 N 个结果」 */
function searchCount(text) {
  const m = /共\s*(\d+)\s*个结果/.exec(String(text || ""));
  return m ? Number(m[1]) : null;
}

async function waitSearchCount(cdp, predicate, ms, label) {
  const deadline = Date.now() + ms;
  let last = null;
  while (Date.now() < deadline) {
    const n = searchCount(await cdp.evaluate("document.body.innerText || ''").catch(() => ""));
    if (n !== null && predicate(n)) return n;
    last = n;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${label}：未等到期望结果数（最后 ${last}）`);
}

/** 小说式样本：随机长短段落 + 大量章节标题 + 末尾唯一标记 */
function buildNovelSample(dir, mib) {
  const target = mib * 1024 * 1024;
  const parts = [];
  let bytes = 0;
  let seed = 20261212;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let chapter = 1;
  let para = 0;
  while (bytes < target) {
    if (para % 40 === 0) {
      const title = `第${chapter++}章 ${["启程", "夜宿", "归途", "旧事", "长夜"][para % 5]}${para}`;
      parts.push(title + "\r\n");
      bytes += Buffer.byteLength(title) + 2;
    }
    const len = 30 + Math.floor(rnd() * (rnd() < 0.1 ? 1200 : 200));
    const text = "　　" + "河岸的风吹过小镇，旅人停在石桥旁。".repeat(Math.ceil(len / 18)).slice(0, len) + `段${para}`;
    parts.push(text + "\r\n");
    bytes += Buffer.byteLength(text) + 2;
    para++;
  }
  const marker = "　　唯一标记行XYZ\r\n";
  parts.push(marker);
  const file = path.join(dir, `novel-${mib}m.txt`);
  fs.writeFileSync(file, parts.join(""), "utf8");
  return { file, chars: parts.join("").length, paragraphs: para, chapters: chapter - 1 };
}

/** 超长行样本：整篇只有一行（考验 Monaco 长行渲染，不是加载） */
function buildLongLineSample(dir, bytes) {
  const body = "河岸的风吹过小镇旅人停在石桥旁".repeat(Math.ceil(bytes / 48)).slice(0, bytes);
  const file = path.join(dir, "long-line.txt");
  fs.writeFileSync(file, body + "\r\n", "utf8");
  return { file, chars: body.length + 2 };
}



/** 删除临时目录：Windows 上 Electron 刚退出时 userData 里还有句柄，需要重试几次 */
async function removeDir(dir) {
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  return false;
}

/** 轮询某个取值函数直到返回真值（元素出现/消失、数量变化等非文本状态） */
async function pollUntil(getter, ms, label) {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    last = await getter().catch(() => undefined);
    if (last) return last;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`${label}（等待 ${ms}ms，最后取值：${JSON.stringify(last)}）`);
}

/** 等渲染进程挂载出 #app（首次显示与重启都要等，导航会销毁旧上下文） */
async function waitMounted(cdp, label) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const mounted = await cdp
      .evaluate("Boolean(document.getElementById('app') && document.getElementById('app').children.length)")
      .catch(() => null);
    if (mounted === true) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(label + "：渲染进程未挂载 #app");
}

/** 通过渲染进程关窗，验证「关掉最后一个窗口 → 进程正常退出」 */
async function closeWindowAndWaitExit(cdp, handle, label) {
  await cdp.evaluate("window.close()").catch(() => {});
  const r = await waitExit(handle);
  assert.equal(r.killed, false, label + "：关闭窗口后进程未退出（疑似残留窗口/监听器）");
  assert.equal(r.code, 0, label + "：退出码应为 0，实际 " + r.code + " signal=" + r.signal);
}

// Same renderer, interleaved files. Keep startup and the reader pipeline separate.
async function profile(cdp,fixtures) {
  const sizes = [1,10,10,50,10,10,1,10,10,50,10,10,1,10,10];
  for(const [i,size] of sizes.entries()){
    const file = path.join(fixtures.books,"profile-"+i+".txt");
    fs.copyFileSync(fixtures.sized[size],file);
    await cdp.send("HeapProfiler.collectGarbage",{});
    const base = await readHeapMB(cdp);
    if(size===50) await cdp.send("HeapProfiler.startSampling",{samplingInterval:65536});
    const start = Date.now();
    await dropBook(cdp,file);
    await waitForText(cdp,"总字数",90000,"加载");
    const loaded = Date.now()-start;
    const state = await inspect(cdp);
    assert.ok(state.count>10000);
    assert.equal(state.models,1);
    await pollUntil(()=>cdp.evaluate("document.querySelector('.monaco-editor .view-lines')?.innerText.includes('大文件读取路径')"),60000,"正文");
    const visible = Date.now()-start;
    const heap = await readHeapMB(cdp);
    await cdp.send("HeapProfiler.collectGarbage",{});
    const retained = await readHeapMB(cdp);
    if(size===50){
      const {profile} = await cdp.send("HeapProfiler.getSamplingProfile",{});
      const rows=[];
      function collect(node,caller){
        const name=node.callFrame.functionName || caller;
        if(node.selfSize) rows.push([name, node.callFrame.lineNumber+1, Math.round(node.selfSize/1024)]);
        for(const child of node.children) collect(child,name);
      }
      collect(profile.head,"root");
      console.log("分配采样 KiB",JSON.stringify(rows.sort((a,b)=>b[2]-a[2]).slice(0,12)));
    }
    const mem = await cdp.send("Memory.getDOMCounters",{});
    await cdp.evaluate("Array.from(document.querySelectorAll('.sidebarTabFooterAction')).find(e=>e.textContent.trim()==='关闭文件').click()");
    await waitForText(cdp,"未打开文件",8000,"关书");
    await cdp.send("HeapProfiler.collectGarbage",{});
    const closed = await readHeapMB(cdp);
    // Keep the original allocation stacks through close and GC.
    if (size === 50) {
      const {profile} = await cdp.send("HeapProfiler.stopSampling", {});
      const survivors = [];
      function visit(node) {
        if (node.selfSize) survivors.push([node.callFrame.functionName, node.callFrame.lineNumber + 1, Math.round(node.selfSize / 1024)]);
        node.children.forEach(visit);
      }
      visit(profile.head);
      console.log("关书 GC 后存活采样 KiB", JSON.stringify(survivors.sort((a,b) => b[2]-a[2]).slice(0,12)));
    }
    console.log("sample",JSON.stringify({i,size,loaded,visible,base,heap,retained,closed,models:state.models,...mem}));
  }
}

// Search branches on a novel-like sample. Measures memory only at consistent GC points.
async function profileSearch(cdp, fixtures) {
  const gc = () => cdp.send("HeapProfiler.collectGarbage", {});
  const report = (tag, extra) => console.log("search-sample", JSON.stringify({ tag, ...extra }));
  const closeBook = async () => {
    if (!(await cdp.evaluate("!!document.querySelector('.sidebarTabFooterAction')?.offsetWidth"))) {
      assert.equal(await openTab(cdp, "章节"), true, "找不到章节页签");
    }
    await pollUntil(() => cdp.evaluate("Array.from(document.querySelectorAll('.sidebarTabFooterAction')).some(e=>e.textContent.trim()==='关闭文件' && e.offsetWidth)"), 8000, "关闭文件按钮");
    await cdp.evaluate("Array.from(document.querySelectorAll('.sidebarTabFooterAction')).find(e=>e.textContent.trim()==='关闭文件' && e.offsetWidth).click()");
    await waitForText(cdp, "未打开文件", 15000, "关闭后空态");
  };

  const novel = buildNovelSample(fixtures.books, 10);
  await gc();
  const baseHeap = await readHeapMB(cdp);
  const tLoad = Date.now();
  await dropBook(cdp, novel.file);
  await waitForText(cdp, "总字数", 120000, "小说样本加载");
  const loadMs = Date.now() - tLoad;
  await pollUntil(() => cdp.evaluate("(document.querySelector('.monaco-editor .view-lines')?.innerText||'').length>0"), 90000, "小说样本正文");
  const loadState = await inspect(cdp);
  assert.ok(loadState.count > 1000, "小说样本行数异常：" + loadState.count);
  assert.equal(loadState.models, 1);
  const loadedHeap = await readHeapMB(cdp);
  await gc();
  const loadedGcHeap = await readHeapMB(cdp);
  report("10MiB-novel-load", { loadMs, baseHeap, loadedHeap, loadedGcHeap, lines: loadState.count, chapters: novel.chapters, models: loadState.models });

  assert.equal(await openTab(cdp, "搜索"), true, "找不到搜索页签");
  const searches = [];
  const runSearch = async (label, query, predicate, timeout) => {
    const t = Date.now();
    assert.equal(await setSearchQuery(cdp, query), true, "搜索框不存在");
    const count = await waitSearchCount(cdp, predicate, timeout, label);
    const ms = Date.now() - t;
    await gc();
    const heap = await readHeapMB(cdp);
    searches.push({ label, query, count, ms, heap });
    return count;
  };
  await runSearch("零命中", "不存在的词组XYZQ", (n) => n === 0, 90000);
  await runSearch("唯一命中", "唯一标记行XYZ", (n) => n === 1, 90000);
  await runSearch("高频词", "河岸的风", (n) => n > 100, 120000);

  // 连续改写搜索内容：不等中间结果，只校验最后一次
  const tRapid = Date.now();
  for (const q of ["河岸", "河岸的", "石桥", "旅人", "唯一标记"]) {
    assert.equal(await setSearchQuery(cdp, q), true, "搜索框不存在");
    await new Promise((r) => setTimeout(r, 120));
  }
  await waitSearchCount(cdp, (n) => n >= 1, 120000, "连续改写最终结果");
  const rapidMs = Date.now() - tRapid;
  await gc();
  const rapidHeap = await readHeapMB(cdp);

  // 清空搜索结果后的内存
  assert.equal(await setSearchQuery(cdp, ""), true, "搜索框不存在");
  await pollUntil(() => cdp.evaluate("!document.querySelector('.searchResultItem')"), 30000, "清空后仍有结果项");
  await gc();
  const clearHeap = await readHeapMB(cdp);
  report("10MiB-novel-search", { searches, rapidMs, rapidHeap, clearHeap, loadedGcHeap });

  // 关闭书籍并等待稳定
  await closeBook();
  await new Promise((r) => setTimeout(r, 1000));
  await gc();
  report("10MiB-novel-closed", { closedHeap: await readHeapMB(cdp), models: (await inspect(cdp)).models });

  // 超长行样本：整篇一行
  const longLine = buildLongLineSample(fixtures.books, 1024 * 1024);
  const tLong = Date.now();
  await dropBook(cdp, longLine.file);
  await waitForText(cdp, "总字数", 90000, "长行样本加载");
  await pollUntil(() => cdp.evaluate("(document.querySelector('.monaco-editor .view-lines')?.innerText||'').length>0"), 120000, "长行样本正文");
  const longMs = Date.now() - tLong;
  const longState = await inspect(cdp);
  assert.equal(longState.models, 1);
  await gc();
  report("1MiB-longline", { loadMs: longMs, lines: longState.count, models: longState.models, heap: await readHeapMB(cdp) });
  await closeBook();
  await gc();
  report("after-all-closed", { heap: await readHeapMB(cdp), models: (await inspect(cdp)).models });
}

async function main() {
  assertFreshBuild();
  const base = path.join(root, ".app-smoke-tmp", randomUUID().slice(0, 8));
  const userData = path.join(base, "userData");
  fs.mkdirSync(userData, { recursive: true });
  let fixtures;
  const timings = {};
  const metrics = {};
  const failures = [];

  let handle;
  let cdp;
  try {
    fixtures = prepareFixtures(base);
    const port = await getFreePort();
    const t0 = Date.now();
    if(process.argv.includes("--profile")){
      handle=startApp(userData,null,port);
      const pg=await waitForTarget(port,t0+45000);
      cdp=await connect(pg.webSocketDebuggerUrl);
      await waitMounted(cdp,"性能采样");
      await waitForText(cdp,"未打开文件",15000,"空态");
      await profile(cdp,fixtures);
      await closeWindowAndWaitExit(cdp,handle,"性能采样");
      return;
    }
    if(process.argv.includes("--profile-search")){
      handle=startApp(userData,null,port);
      const pg=await waitForTarget(port,t0+45000);
      cdp=await connect(pg.webSocketDebuggerUrl);
      await waitMounted(cdp,"搜索采样");
      await waitForText(cdp,"未打开文件",15000,"空态");
      await profileSearch(cdp,fixtures);
      await closeWindowAndWaitExit(cdp,handle,"搜索采样");
      return;
    }
    handle = startApp(userData, fixtures.utf8, port);
    step = "启动后等待可调试页面";
    const page = await waitForTarget(port, t0 + 45000);
    if (!page) throw new Error("应用未在 45s 内创建可调试页面：" + handle.logs.join("").slice(-2000));
    timings["进程启动→渲染进程可调试"] = Date.now() - t0;

    step = "连接渲染进程 CDP";
    cdp = await connect(page.webSocketDebuggerUrl);
    await waitMounted(cdp, "首次运行");
    timings["进程启动→首屏组件挂载"] = Date.now() - t0;

    // 命令行走 openTxtPath 打开书籍：等到正文真的可见，才算「打开 TXT + 目录 + 首屏」通过
    step = "命令行开书到正文可见";
    await waitForText(cdp, "山路很窄", 30000, "命令行开书");
    await waitForText(cdp,"共 3 章",10000,"目录");
    const ready = () => pollUntil(()=>cdp.evaluate("!!document.querySelector('button[aria-label=切换编辑模式]:enabled')"),15000,"阅读进度同步");
    await ready();
    const initial = await inspect(cdp);
    console.log("初始",initial);
    timings["进程启动→书籍正文可见"] = Date.now() - t0;
    const firstScreen = await cdp.evaluate("document.body.innerText || ''");
    // 目录生成：3 个章节标题与字数都要列出来
    assert.ok(firstScreen.includes("第二章 夜宿"), "目录未列出全部章节：" + firstScreen.slice(0, 300));
    assert.ok(firstScreen.includes("共 3 章"), "目录章节数不对：" + firstScreen.slice(0, 300));
    assert.ok(firstScreen.includes("utf8.txt"), "界面未显示当前书名：" + firstScreen.slice(0, 300));

    // 3) 章节切换：点目录里的「第三章 归途」，正文必须真的换过去
    step = "目录点击切换章节";
    const tSwitch = Date.now();
    const clickedChapter = await cdp.evaluate(`(() => {
      const item = Array.from(document.querySelectorAll('.sidebarItem'))
        .find((e) => (e.title || '').trim() === '第三章 归途');
      if (!item) return false;
      item.click();
      return true;
    })()`);
    assert.equal(clickedChapter, true, "目录里找不到「第三章 归途」节点");
    await waitForText(cdp, "他终于看见城门上的字", 15000, "章节切换");
    assert.ok((await inspect(cdp)).top > 200, "目标章节不在视口");
    timings["目录点击→目标章节可见"] = Date.now() - tSwitch;

    // 4) 全文搜索：切到搜索页签 → 输入关键词 → 结果数正确 → 点结果回正文
    step = "全文搜索";
    const tSearch = Date.now();
    const tabOk = await cdp.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('.activityTabBtn'))
        .find((e) => (e.title || '').startsWith('搜索'));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    assert.equal(tabOk, true, "侧栏找不到「搜索」页签");
    const typed = await cdp.evaluate(`(() => {
      const input = document.querySelector('.searchInput');
      if (!input) return false;
      // 直接赋值不会触发 Vue 的 v-model，必须走原生 setter + input 事件
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '客栈');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    assert.equal(typed, true, "搜索输入框不存在");
    await waitForText(cdp, "共 1 个结果", 20000, "全文搜索");
    timings["输入关键词→搜索结果"] = Date.now() - tSearch;
    const hit = await cdp.evaluate(`(() => {
      const row = document.querySelector('.searchResultItem');
      if (!row) return null;
      const text = (row.textContent || '').trim();
      row.click();
      return text;
    })()`);
    assert.ok(hit && hit.includes("客栈"), "搜索结果条目内容异常：" + JSON.stringify(hit));

    // 5) 书签：走真实 UI —— 添加弹窗 → 书签面板出现 1 条 → 移除弹窗 → 回到空
    step = "添加书签";
    const switchSidebarTab = async (label) => {
      assert.equal(await openTab(cdp, label), true, "侧栏找不到页签：" + label);
    };
    const bookmarkItemCount = () =>
      cdp.evaluate("document.querySelectorAll('.bookmarkItem').length");

    await switchSidebarTab("书签");
    assert.equal(await bookmarkItemCount(), 0, "初始应没有书签");
    await waitForText(cdp, "当前文件暂无书签", 8000, "书签面板空态");

    await pollUntil(async()=> (await inspect(cdp)).selected === "客栈",5000,"搜索定位");
    const tBookmark = Date.now();
    // 用真实鼠标事件点工具栏书签按钮（合成 .click() 只派发事件，不走命中测试）
    await realClick(
      cdp,
      "Array.from(document.querySelectorAll('button')).find((e) => (e.getAttribute('aria-label') || '').startsWith('添加书签'))",
      "添加书签按钮",
    );
    // placeholder 不进 innerText，直接等输入框出现
    const noteBox = await pollUntil(
      () => cdp.evaluate("Boolean(document.querySelector('.bookmarkNoteInput'))"),
      8000,
      "书签弹窗未出现",
    );
    assert.equal(noteBox, true, "书签弹窗未出现");
    await cdp.evaluate("document.querySelector('.bookmarkNoteInput').focus()");
    const noteTyped = () =>
      pollUntil(() => cdp.evaluate("document.querySelector('.bookmarkNoteInput').value.includes('书签样本')"), 3000, "备注未进入输入框");
    await cdp.send("Input.insertText",{text:"书签样本"});
    if (!(await noteTyped().catch(() => false))) {
      // 输入框没拿到焦点时 insertText 会落空：确认值为空后再补一次
      await cdp.evaluate("document.querySelector('.bookmarkNoteInput').focus()");
      await cdp.send("Input.insertText",{text:"书签样本"});
      await noteTyped();
    }
    await realClick(
      cdp,
      "Array.from(document.querySelectorAll('button.btn.primary')).find((e) => (e.textContent || '').trim() === '添加')",
      "书签弹窗「添加」按钮",
    );
    await waitForText(cdp, "共 1 条书签", 8000, "书签写入面板");

    const bookmarkLine = await cdp.evaluate("document.querySelector('.bookmarkItem .itemMeta').innerText");
    assert.ok(parseInt(bookmarkLine,10)>1);
    timings["书签添加"] = Date.now() - tBookmark;

    // 6) 连续切换章节 100 次：Monaco 模型 / 监听器 / 定时器都不该随次数增长
    step = "章节页签";
    await switchSidebarTab("章节");
    await waitForText(cdp, "第一章 启程", 10000, "回到章节页签");
    if (!fast) {
      await cdp.send("HeapProfiler.collectGarbage",{});
      step = "快速切章";
      const heapBefore = await readHeapMB(cdp);
      const tCycles = Date.now();
      for (let i = 0; i < 100; i++) {
        const target = i % 2 === 0 ? "第三章 归途" : "第一章 启程";
        const ok = await cdp.evaluate(`(() => {
          const item = Array.from(document.querySelectorAll('.sidebarItem'))
            .find((e) => (e.title || '').trim() === ${JSON.stringify(target)});
          if (!item) return false;
          item.click();
          return true;
        })()`);
        assert.equal(ok, true, `第 ${i + 1} 次切章找不到节点：${target}`);
      }
      await pollUntil(async()=> (await inspect(cdp)).top === 1,5000,"切章最终位置");
      timings["100 次快速切章至最终视口"] = Date.now() - tCycles;
      const end = await inspect(cdp);
      assert.equal(end.models, initial.models);
      assert.equal(end.editors, initial.editors);
      await cdp.send("HeapProfiler.collectGarbage",{});
      const heapAfter = await readHeapMB(cdp);
      metrics["100 次切章后 JS 堆 MiB"] = `${heapBefore.toFixed(1)} → ${heapAfter.toFixed(1)}`;
      assert.ok(
        heapAfter - heapBefore < 60,
        `100 次切章后堆增长异常：${heapBefore.toFixed(1)} → ${heapAfter.toFixed(1)} MiB`,
      );
    }
    if (process.env.SMOKE_DEBUG === "1") {
      const info = await cdp.evaluate(
        "JSON.stringify({ title: document.title, text: (document.body.innerText||'').slice(0,600), nodes: document.querySelectorAll('*').length, url: location.href })",
      );
      console.error("[app-smoke][debug] " + info);
      const scrollables = await cdp.evaluate(
        "JSON.stringify(Array.from(document.querySelectorAll('*')).filter(e => e.scrollHeight - e.clientHeight > 8).map(e => ({ tag: e.tagName, cls: String(e.className).slice(0,60), sh: e.scrollHeight, ch: e.clientHeight, st: e.scrollTop })).slice(0, 20))",
      );
      console.error("[app-smoke][debug] scrollables=" + scrollables);
      const rows = await cdp.evaluate(
        "JSON.stringify(Array.from(document.querySelectorAll('.sidebarItem')).slice(0,5).map(e => ({ cls: e.className, title: e.title, name: (e.querySelector('.itemName')||{}).textContent })))",
      );
      console.error("[app-smoke][debug] sidebarRows=" + rows);
    }

    // 1) preload 桥
    step = "断言 preload 桥";
    step = "preload";
    const hasBridge = await cdp.evaluate("typeof window.colorTxt === 'object' && typeof window.colorTxt.readWholeTextFile === 'function'");
    assert.equal(hasBridge, true, "preload 未暴露 window.colorTxt");

    // 2) 真实 IPC 读取三种编码：内容与编码识别都要对
    const readRaw = (p) => cdp.evaluate(`window.colorTxt.readWholeTextFile(${JSON.stringify(p)})`);
    const read = async (p) => {
      const r = await readRaw(p);
      assert.ok(r && r.ok === true, "读取失败：" + JSON.stringify(r));
      return r.text;
    };
    const expectEnc = { utf8: "utf8", gbk: "gb18030", "utf16le-bom": "utf16le" };
    for (const [label, file] of [["utf8", fixtures.utf8], ["gbk", fixtures.gbk], ["utf16le-bom", fixtures.u16]]) {
      const r = await readRaw(file);
      assert.ok(r && r.ok === true, `读取 ${label} 失败：` + JSON.stringify(r));
      assert.equal(r.text.replace(/\r\n/g, "\n"), bookText.replace(/\r\n/g, "\n"), `读取 ${label} 内容不一致`);
      assert.equal(r.encoding, expectEnc[label], `编码识别错误 ${label} → ${r.encoding}`);
    }

    step = "读取 10 MiB 大文件";
    // 3) 大文件读取（10 MiB）不阻塞到超时
    const tBig = Date.now();
    const bigText = await cdp.evaluate(
      `window.colorTxt.readWholeTextFile(${JSON.stringify(fixtures.big)}).then(r => (r && r.ok ? r.text.length : -1))`,
    );
    timings["读取 10 MiB 全文"] = Date.now() - tBig;
    // 字符数 ≠ 字节数（UTF-8 中文 3 字节/字），与本地同一份文本对齐比较
    assert.equal(bigText, fixtures.bigChars, "10 MiB 文件读取字符数不一致");

    step = "保存后读回";
    // 4) 保存后读回（真实编码落盘 + 原子替换）
    const saved = path.join(fixtures.books, "save-roundtrip.txt");
    const writeRes = await cdp.evaluate(
      `window.colorTxt.writeTextFile(${JSON.stringify(saved)}, ${JSON.stringify("第一章 启程\r\n改写后的正文")}, "utf8")`,
    );
    assert.ok(writeRes && writeRes.ok === true, "保存失败：" + JSON.stringify(writeRes));
    const back = await read(saved);
    assert.equal(back, "第一章 启程\r\n改写后的正文", "保存后读回内容不一致");



    // 7) 隐身阅读窗口：真实创建第二个 BrowserWindow（走 stealth 的 preload 与 IPC 白名单）
    step = "打开隐身阅读窗口";
    const tStealth = Date.now();
    const enterRes = await cdp.evaluate(
      `window.colorTxt.stealthReaderEnter({
        text: ${JSON.stringify(chapters.join("\n"))},
        startLine: 1,
        chapters: [
          { title: "第一章 启程", lineNumber: 1 },
          { title: "第二章 夜宿", lineNumber: 3 },
          { title: "第三章 归途", lineNumber: 5 },
        ],
      })`,
    );
    metrics["隐身阅读 enter 返回"] = JSON.stringify(enterRes).slice(0, 120);
    const stealthPage = await waitForTargetUrl(port, "stealth-reader.html", Date.now() + 20000);
    assert.ok(stealthPage, "隐身阅读窗口未创建");
    const stealthCdp = await connect(stealthPage.webSocketDebuggerUrl);
    await waitMounted(stealthCdp, "隐身阅读窗口");
    const stealthText = await waitForText(stealthCdp, "第一章 启程", 15000, "隐身阅读正文");
    assert.ok(stealthText.includes("山路很窄"), "隐身阅读正文内容不完整：" + stealthText.slice(0, 200));
    timings["进入隐身阅读→正文可见"] = Date.now() - tStealth;

    // 摸鱼设置窗只能在覆盖层存在时打开（主进程有「无摸鱼覆盖层」守卫），所以从隐身窗发起
    step = "打开隐身设置窗口";
    const tStealthSettings = Date.now();
    await stealthCdp.evaluate("window.colorTxt.openStealthSettingsWindow()");
    const ssPage = await waitForTargetUrl(port, "stealth-settings.html", Date.now() + 20000);
    assert.ok(ssPage, "隐身设置窗口未创建");
    const ssCdp = await connect(ssPage.webSocketDebuggerUrl);
    await waitMounted(ssCdp, "隐身设置窗口");
    const ssText = await pollUntil(
      async () => {
        const t = await ssCdp.evaluate("document.body.innerText || ''").catch(() => "");
        return typeof t === "string" && t.includes("常规") && t.includes("字号") ? t : false;
      },
      15000,
      "隐身设置窗口无内容",
    );
    timings["打开隐身设置→有内容"] = Date.now() - tStealthSettings;
    metrics["隐身设置首屏文本"] = String(ssText).replace(/\s+/g, " ").trim().slice(0, 60);
    await ssCdp.evaluate("window.close()").catch(() => {});
    ssCdp.close();
    const ssGoneAt = Date.now() + 10000;
    let ssGone = false;
    while (Date.now() < ssGoneAt) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (!list.some((t) => String(t.url).includes("stealth-settings.html"))) {
        ssGone = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(ssGone, true, "隐身设置窗口关闭后仍在目标列表里");

    await stealthCdp.evaluate("window.close()").catch(() => {});
    stealthCdp.close();
    const goneAt = Date.now() + 10000;
    let stealthGone = false;
    while (Date.now() < goneAt) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (!list.some((t) => String(t.url).includes("stealth-reader.html"))) {
        stealthGone = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(stealthGone, true, "隐身阅读窗口关闭后仍在目标列表里");
    timings["隐身阅读关窗"] = Date.now() - tStealth;

    // 9) 设置面板开关（Esc 关闭）：窗口内模态框 + 关闭后不残留
    step = "设置面板开关";
    await switchSidebarTab("设置");
    const settingsOpen = await pollUntil(
      () => cdp.evaluate("Boolean(document.querySelector('.settingsPanelModal'))"),
      8000,
      "设置面板未打开",
    );
    assert.equal(settingsOpen, true, "设置面板未打开");
    await cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    const settingsClosed = await pollUntil(
      () => cdp.evaluate("!document.querySelector('.settingsPanelModal')"),
      8000,
      "设置面板按 Esc 未关闭",
    );
    assert.equal(settingsClosed, true, "设置面板按 Esc 未关闭");

    step = "校验 userData 隔离";
    // 6) 备用窗口：新建窗口后仍可调试，且 ipc 守卫不放宽
    await cdp.evaluate("window.colorTxt.getUserDataPath()");
    const userDataFromApp = await cdp.evaluate("window.colorTxt.getUserDataPath()");
    assert.equal(path.resolve(userDataFromApp), path.resolve(userData), "userData 未隔离到测试目录");

    step = "写入重启标记";
    // 7) 重启前写入标记，验证数据目录在重启后仍可读
    const marker = path.join(userData, "smoke-restart-marker.txt");
    await cdp.evaluate(
      `window.colorTxt.writeTextFile(${JSON.stringify(marker)}, "restart-ok", "utf8")`,
    );
    // 10) 取色器覆盖层：真实截图 + 全屏覆盖窗，取消后必须回收
    step = "取色器覆盖层";
    await cdp.evaluate(
      "window.__pickResult = 'pending'; window.colorTxt.eyedropperPick().then((v) => { window.__pickResult = v; }).catch((e) => { window.__pickResult = 'error:' + e.message; }); 'started'",
    );
    const pickPage = await waitForTargetUrl(port, "eyedropper.html", Date.now() + 12000);
    if (!pickPage) {
      // 本机若拿不到屏幕截图（desktopCapturer 受限），主进程会直接返回 null，不建覆盖层
      const r = await cdp.evaluate("window.__pickResult");
      assert.equal(r, null, "取色器挂起或异常");
      if (!process.env.CI) throw new Error("未创建取色器覆盖层");
      metrics["取色器"] = "SKIP 无可用抓屏结果（CI）";
    } else {
      const pickCdp = await connect(pickPage.webSocketDebuggerUrl);
      const canvasOk = await pollUntil(
        () =>
          pickCdp
            .evaluate("Array.from(document.querySelectorAll('canvas, img')).some(e => e.tagName === 'IMG' ? e.naturalWidth > 0 : e.width > 0 && e.height > 0)")
            .catch(() => false),
        10000,
        "取色器覆盖层未渲染画面",
      );
      assert.equal(canvasOk, true, "取色器覆盖层未渲染画面");
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const overlays = list.filter((t) => String(t.url).includes("eyedropper.html"));
      metrics["取色器覆盖层数量"] = overlays.length;
      await pickCdp.evaluate("window.close()").catch(() => {});
      pickCdp.close();
      // 其余显示器上的覆盖层一并关掉
      for (const t of overlays) {
        if (t === pickPage || !t.webSocketDebuggerUrl) continue;
        try {
          const c = await connect(t.webSocketDebuggerUrl);
          await c.evaluate("window.close()").catch(() => {});
          c.close();
        } catch {
          /* 已关闭 */
        }
      }
      const closedAt = Date.now() + 10000;
      let gone = false;
      while (Date.now() < closedAt) {
        const l2 = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        if (!l2.some((t) => String(t.url).includes("eyedropper.html"))) {
          gone = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 120));
      }
      assert.equal(gone, true, "取色器覆盖层关闭后仍在目标列表里");
      const picked = await pollUntil(
        async () => {
          const v = await cdp.evaluate("window.__pickResult").catch(() => "pending");
          // 取消的正确结果就是 null，所以用包装对象区分「还没结束」和「已结束且为 null」
          return v === "pending" ? false : { v };
        },
        10000,
        "取色器取消后 Promise 未结束",
      );
      assert.equal(picked.v, null, "取色器取消应返回 null，实际 " + JSON.stringify(picked.v));
      metrics["取色器"] = "覆盖层已创建并按取消回收（返回 null）";
    }

    await cdp.evaluate("window.__readerApi.getEditors()[0].setScrollTop(4100,1)");
    await new Promise(r=>setTimeout(r,800));
    const before = await inspect(cdp);
    assert.ok(before.top > 20);
    console.log("重启前",before);
    step = "首次运行优雅退出";
    await closeWindowAndWaitExit(cdp, handle, "首次运行");
    timings["进程启动→关窗退出"] = Date.now() - t0;
    cdp.close();
    cdp = null;
    handle = null;

    step = "重启后读取标记";
    // 8) 同一 userData 重启，数据仍在
    const port2 = await getFreePort();
    const t1 = Date.now();
    // 同一 userData + 同一本书：验证「重启后回到上次阅读位置」
    handle = startApp(userData, null, port2);
    const page2 = await waitForTarget(port2, t1 + 45000);
    if (!page2) throw new Error("重启后未创建可调试页面");
    cdp = await connect(page2.webSocketDebuggerUrl);
    timings["重启→渲染进程可调试"] = Date.now() - t1;
    await waitMounted(cdp, "重启运行");
    const markerBack = await cdp.evaluate(
      `window.colorTxt.readWholeTextFile(${JSON.stringify(marker)}).then(r => (r && r.ok ? r.text : ""))`,
    );
    assert.equal(markerBack, "restart-ok", "重启后 userData 数据丢失");

    // 阅读进度存在渲染进程 localStorage（userData 内），跨进程重启必须还在
    const lsDump = await cdp.evaluate(
      "JSON.stringify(Object.keys(localStorage).map(k => [k, localStorage.getItem(k) || '']))",
    );
    const ls = JSON.parse(lsDump);
    if (process.env.SMOKE_DEBUG === "1") {
      const meta = ls.find(([k]) => k.includes("file.meta"));
      console.error("[app-smoke][debug] file.meta=" + String(meta?.[1]).slice(0, 500));
    }
    // 记录里保存的是阅读位置（viewportTopPhysicalLine）+ 书签，不是百分比字段
    const metaEntry = ls.find(
      ([k, v]) => k.includes("file.meta") && v.includes("utf8.txt") && v.includes("viewportTopPhysicalLine") && v.includes("bookmarks"),
    );
    assert.ok(metaEntry, "重启后未找到本书的阅读进度记录，localStorage 键：" + ls.map(([k]) => k).join(","));
    await waitForText(cdp, "阅读进度", 20000, "重启后恢复进度");
    await ready();
    await pollUntil(async()=> {
      const state = await inspect(cdp);
      return state.line === before.line && state.top === before.top;
    },8000,"恢复视口");
    const restored = await cdp.evaluate("document.body.innerText || ''");
    assert.ok(restored.includes("utf8.txt"), "重启后未重新打开上次的书籍");
    assert.ok(!restored.includes("未打开文件"), "重启后仍显示未打开文件");
    // 书签跨进程恢复：面板里必须还在（写入走 file.meta 落盘）
    step = "重启后书签恢复";
    await switchSidebarTab("书签");
    await waitForText(cdp, "共 1 条书签", 15000, "重启后书签恢复");
    await waitForText(cdp,"书签样本",5000,"书签备注");
    const restoredBookmarks = await bookmarkItemCount();
    assert.equal(restoredBookmarks, 1, "重启后书签数量应为 1，实际 " + restoredBookmarks);

    // 移除书签：重启后第一次打开弹窗（本会话此前没有开过任何模态框）
    step = "重启后移除书签";
    assert.equal(await cdp.evaluate("document.querySelector('.bookmarkItem .itemMeta').innerText"),bookmarkLine);
    await cdp.send("Page.bringToFront",{});
    await cdp.evaluate("document.querySelector('.bookmarkItem').click()");
    await pollUntil(()=>cdp.evaluate(`(() => {
      const ed = window.__readerApi.getEditors()[0];
      const target = ${parseInt(bookmarkLine,10)};
      return ed.getVisibleRanges().some(r=>r.startLineNumber<=target && r.endLineNumber>=target)
        && !!document.querySelector('.bookmarkItem.active')
        && !!document.querySelector('button[aria-label^=移除书签]');
    })()`),8000,"书签定位").catch(async error=>{
      console.error("书签目标",bookmarkLine,"当前",await inspect(cdp));
      throw error;
    });
    await realClick(
      cdp,
      "Array.from(document.querySelectorAll('button')).find((e) => (e.getAttribute('aria-label') || '').startsWith('移除书签'))",
      "移除书签按钮",
    );
    if (process.env.SMOKE_DEBUG === "1") {
      const dump = await cdp.evaluate(
        "JSON.stringify({ backdrops: document.querySelectorAll('.appModalBackdrop').length, tail: (document.body.innerText||'').slice(-300), dialogs: document.querySelectorAll('[role=dialog]').length })",
      );
      console.error("[app-smoke][debug] removeDump=" + dump);
    }
    // 备注会预填「编辑器当前选中文本」，所以不能按「无备注」断言，直接等确认按钮
    const removeBtn = await pollUntil(
      () =>
        cdp.evaluate(
          "Boolean(Array.from(document.querySelectorAll('button.btn.danger')).find((e) => (e.textContent || '').trim() === '移除'))",
        ),
      8000,
      "移除书签确认弹窗未出现",
    );
    assert.equal(removeBtn, true, "移除书签确认弹窗未出现");
    await realClick(
      cdp,
      "Array.from(document.querySelectorAll('button.btn.danger')).find((e) => (e.textContent || '').trim() === '移除')",
      "移除书签弹窗「移除」按钮",
    );
    await waitForText(cdp, "当前文件暂无书签", 8000, "书签移除后回到空态");
    assert.equal(await bookmarkItemCount(), 0, "移除后书签面板仍非空");

    await pollUntil(()=>cdp.evaluate("!document.querySelector('.appModalBackdrop')"),5000,"删除弹窗关闭");
    step = "编辑并保存";
    const edit = "document.querySelector('button[aria-label=切换编辑模式]')";
    await realClick(cdp,edit,"编辑");

    await pollUntil(()=>cdp.evaluate("!!document.querySelector('button[aria-label=保存]')"),5000,"编辑模式");
    // 输入前必须确认编辑器真的拿到焦点：Monaco 用隐藏 textarea 接收键盘输入，
    // 焦点没落上时 Input.insertText 会被静默丢弃（后续保存的是空改动，断言会失败但不是产品问题）。
    await cdp.send("Page.bringToFront",{});
    const editorFocused = () =>
      cdp.evaluate("(() => { const a = document.activeElement; return !!a && (a.classList.contains('inputarea') || !!a.closest('.monaco-editor')); })()");
    // 进入编辑模式后阅读进度会异步回填光标，setPosition 可能被覆盖；
    // 因此定位后要确认光标真的停在第 2 行，否则插入会落到别处（正文有字但不在预期行）。
    const cursorAtLine2 = () =>
      cdp.evaluate("window.__readerApi.getEditors()[0].getPosition()?.lineNumber === 2");
    const placeCursor = async () => {
      for (let i = 0; i < 10; i++) {
        await cdp.evaluate("window.__readerApi.getEditors()[0].setPosition({lineNumber:2,column:1});window.__readerApi.getEditors()[0].focus()");
        await new Promise((r) => setTimeout(r, 120));
        if (await cursorAtLine2().catch(() => false)) {
          await pollUntil(editorFocused, 5000, "编辑器未获得焦点");
          return;
        }
      }
      throw new Error("光标未能停在第 2 行");
    };
    const line2HasText = () =>
      cdp.evaluate("(window.__readerApi.getEditors()[0].getModel().getLineContent(2)||'').startsWith('保存验证')");
    await placeCursor();
    await cdp.send("Input.insertText",{text:"保存验证"});
    if (!(await pollUntil(line2HasText, 3000, "输入未进入第 2 行").catch(() => false))) {
      // 只在第 2 行确实没有变化时重试一次，不会重复插入
      await placeCursor();
      await cdp.send("Input.insertText",{text:"保存验证"});
      await pollUntil(line2HasText, 3000, "输入未进入第 2 行");
    }
    // 保存按钮在编辑器加载/改动落定前是禁用的，此时点击会被吞掉（磁盘不会变）
    await pollUntil(()=>cdp.evaluate("!document.querySelector('button[aria-label=保存]')?.disabled"), 8000, "保存按钮未就绪");
    await realClick(cdp,"document.querySelector('button[aria-label=保存]')","保存");
    await pollUntil(async()=>fs.readFileSync(fixtures.utf8,"utf8").replaceAll("\r","").trimEnd()===bookText.replace("　　山路","保存验证　　山路").replaceAll("\r","").trimEnd(),6000,"磁盘内容");
    await pollUntil(()=>cdp.evaluate("!!document.querySelector('button[aria-label=保存]:enabled')"),5000,"保存结束");
    await cdp.evaluate(edit+".click()");
    await pollUntil(()=>cdp.evaluate("!document.querySelector('button[aria-label=保存],.appModalBackdrop')"),5000,"退出编辑");
    await waitForText(cdp,"总字数",10000,"退出编辑");
    const closeBook = async()=>{
      if(!await cdp.evaluate("!!document.querySelector('.sidebarTabFooterAction')?.offsetWidth")) await switchSidebarTab("章节");
      await pollUntil(()=>cdp.evaluate("Array.from(document.querySelectorAll('.sidebarTabFooterAction')).some(e=>e.textContent.trim()==='关闭文件' && e.offsetWidth)"),5000,"关闭文件按钮");
      await cdp.evaluate("Array.from(document.querySelectorAll('.sidebarTabFooterAction')).find(e=>e.textContent.trim()==='关闭文件' && e.offsetWidth).click()");
      await waitForText(cdp,"未打开文件",5000,"关闭后空态");
    };
    await closeBook();
    const baseline = await inspect(cdp);
    console.log("关书基线",baseline);
    for(let i=0;i<(fast?2:50);i++){
      step = "文件拖放 "+i;
      const file = path.join(fixtures.books,"sample"+i+".txt");
      const marker = "桥边的旅人编号"+i+"号";
      fs.writeFileSync(file,"第一章 清晨\n"+marker);
      await dropBook(cdp,file);
      await waitForText(cdp,marker,10000,step);
      await closeBook();
      const after = await inspect(cdp);
      assert.equal(after.models,baseline.models);
      assert.equal(after.editors,baseline.editors);
    }
    console.log("开关次数",fast?2:50,"结束",await inspect(cdp));
    step = "重启运行优雅退出";
    await closeWindowAndWaitExit(cdp, handle, "重启运行");
    cdp.close();
    cdp = null;
    handle = null;

    // 9) B02：大文件在真实界面里打开。每次独立进程 + 独立 userData，避免相互影响。
    //    100/300 MiB 只在主进程读取基线里覆盖，界面侧不跑（Monaco 模型过大，风险与收益不匹配）。
    step = "大文件打开（1/10/50 MiB）";
    for (const size of fast ? [] : [1, 10, 50]) {
      const file = fixtures.sized[size];
      const dir = path.join(base, `big-${size}`);
      const ud = path.join(dir, "userData");
      fs.mkdirSync(ud, { recursive: true });
      const portN = await getFreePort();
      const tN = Date.now();
      const hN = startApp(ud, file, portN);
      try {
        const pgN = await waitForTarget(portN, tN + 90000);
        if (!pgN) throw new Error(`大文件 ${size} MiB：未创建可调试页面`);
        const cN = await connect(pgN.webSocketDebuggerUrl);
        cdp = cN;
        await waitMounted(cN, `大文件 ${size} MiB`);
        timings[`${size} MiB → 首屏挂载`] = Date.now() - tN;
        await pollUntil(async () => {
          const state = await cN.evaluate(`({
            loaded: document.body.innerText.includes("总字数"),
            readable: document.querySelector('.monaco-editor .view-lines')?.innerText.includes('大文件读取路径')
          })`);
          if (state.loaded) timings[size+" MiB → 全文加载"] ??= Date.now()-tN;
          if (state.readable) timings[size+" MiB → 正文可见"] ??= Date.now()-tN;
          return state.loaded && state.readable;
        },90000,"底栏和可读正文");
        const loaded = await inspect(cN);
        assert.ok(loaded.count > 10000);
        assert.equal(await cN.evaluate("window.__readerApi.getEditors()[0].getModel().getLineContent("+loaded.count+").trim()"),"唯一标记行XYZ");
        metrics[`${size} MiB 加载后 JS 堆 MiB`] = (await readHeapMB(cN)).toFixed(1);

        // 全文搜索：文件里只有一处「唯一标记」，仍要整篇扫一遍
        const tS = Date.now();
        await switchSidebarTab("搜索");
        const typed = await cdp.evaluate(`(() => {
          const input = document.querySelector('.searchInput');
          if (!input) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(input, '唯一标记');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        assert.equal(typed, true, `大文件 ${size} MiB：搜索输入框不存在`);
        await waitForText(cN, "共 1 个结果", 180000, `大文件 ${size} MiB 全文搜索`);
        timings[`${size} MiB → 全文搜索`] = Date.now() - tS;
        metrics[`${size} MiB 搜索后 JS 堆 MiB`] = (await readHeapMB(cN)).toFixed(1);

        step = `大文件 ${size} MiB 关闭`;
        await closeWindowAndWaitExit(cdp, hN, `大文件 ${size} MiB`);
        timings[`${size} MiB → 关窗退出`] = Date.now() - tN;
      } catch (e) {
        // 单档失败不掐掉整轮：记下来，继续下一档
        metrics[`${size} MiB`] = "失败：" + (e?.message || String(e)).slice(0, 160);
        failures.push(size + " MiB " + String(e));
        if (hN.child.exitCode === null && !hN.child.signalCode) await stopApp(hN);
      } finally {
        if (cdp) cdp.close();
        cdp = null;
        await removeDir(dir);
      }
    }

    if (failures.length) throw new Error(failures.join("\n"));
    for (const [k, v] of Object.entries(timings)) console.log(`  ${k}: ${v} ms`);
    for (const [k, v] of Object.entries(metrics)) console.log(`  ${k}: ${v}`);

  } catch (e) {
    fail(`[${step}] ` + (e?.stack || String(e)));
    if (handle?.logs?.length) console.error(handle.logs.join("").slice(-3000));
  } finally {
    if (cdp) cdp.close();
    if (handle) await stopApp(handle);
    if (keep) console.error("[app-smoke] 保留临时目录：" + base);
    else {
      const gone = await removeDir(base);
      if (!gone) {
        process.exitCode = 1;
        console.error("[app-smoke] 临时目录未能删除（Electron 句柄未释放）：" + base);
      }
      // 顺手收掉空的父目录，避免仓库根目录留下空壳
      try {
        const parent = path.dirname(base);
        if (!fs.readdirSync(parent).length) fs.rmdirSync(parent);
      } catch {
        /* 还有别的运行在用，忽略 */
      }
    }
  }
}

main().then(() => { if (!process.exitCode) console.log("[app-smoke] PASS"); }).catch(e=>fail(e.stack));
