/*
 * 书源同步 HTTP 的阻塞测量（B10 / C02 证据）。
 *
 * Legado 的 `OkHttpClient.newCall().execute()` 是同步语义，本项目用 spawnSync 拉起
 * 独立进程满足它，代价是**主线程同步等待**。本脚本加载**真实的生产模块**
 * `syncBookSourceHttpBody`（用 Vite 打成单文件，不复制实现），测：
 *   1. 单次同步请求耗时；
 *   2. 同步等待期间事件循环被卡多久（10ms 定时器的实际间隔）；
 *   3. 同步返回前定时器是否触发（接口不支持 signal）；
 *   4. 同样请求量用异步 fetch 的对照数据。
 *
 * HTTP 服务跑在独立 worker 线程里 —— 否则同步等待会把同进程的服务端一起卡住，
 * 测出来的数字没有意义。
 *
 * 只访问本机回环地址，不请求任何真实书源站点。
 *
 * 适用范围（重要）：
 * - 本脚本走的是 `syncBookSourceHttpBody` 的 **Node 分支**（`runNodeUndiciFetch`），
 *   即 Electron 未介入时的执行路径，用来衡量「spawnSync 的固有代价」。
 * - **Chromium helper 分支（Electron 内实际使用的路径）在本机无法测量**：本项目所在
 *   环境按受限令牌运行，Chromium 网络服务无法启动（日志 `Network service crashed`），
 *   `session.fetch` 永不返回，只能等满 90s 兜底超时。这与 Electron 需要
 *   `--no-sandbox` 才能启动是同一个环境根因，不代表产品在正常机器上的行为。
 *
 * 用法：node scripts/sync-blocking-measure.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const ROOT = path.resolve(__dirname, "..");
const ROUNDS = 8;
const SLOW_MS = 1200;

// 只为把「慢请求」这一项的等待压缩到可接受范围，不影响常规请求的耗时
if (!process.env.COLORTXT_SYNC_HTTP_TIMEOUT_MS) {
  process.env.COLORTXT_SYNC_HTTP_TIMEOUT_MS = String(SLOW_MS + 6000);
}

(process.argv.includes('--prototype') ? prototype() : main()).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

async function main() {
  const { build } = await import("vite");
  const workDir = fs.mkdtempSync(path.join(ROOT, ".sync-block-"));
  const serverCode = `
    const { parentPort } = require("node:worker_threads");
    const { createServer } = require("node:http");
    const server = createServer((req, res) => {
      const send = () => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "k=v; Path=/" });
        res.end(Buffer.alloc(1024, 65));
      };
      if (req.url === "/slow") setTimeout(send, ${SLOW_MS});
      else send();
    });
    server.listen(0, "127.0.0.1", () => parentPort.postMessage({ port: server.address().port }));
  `;

  const worker = new Worker(serverCode, { eval: true });
  try {
    const port = await new Promise((resolve, reject) => {
      worker.once("message", (m) => resolve(m.port));
      worker.once("error", reject);
    });

    // vite 的 ssr 产物是 ESM，用 .mjs 扩展名强制按模块加载
    const bundlePath = path.join(workDir, "sync-fetch-bundle.mjs");
    const bundle = await build({
      configFile: false,
      logLevel: "error",
      root: ROOT,
      ssr: { noExternal: true, target: "node" },
      build: {
        ssr: true,
        write: false,
        minify: false,
        target: "node22",
        rollupOptions: {
          input: "entry",
          external: [],
          // 打包成单文件 ESM 后，原本依赖 __dirname 的模块需要等价定义
          output: {
            banner:
              'import { fileURLToPath as __ctF } from "node:url"; import { dirname as __ctD } from "node:path"; const __filename = __ctF(import.meta.url); const __dirname = __ctD(__filename);',
          },
        },
      },
      plugins: [
        {
          name: "measure-entry",
          enforce: "pre",
          resolveId(id) {
            if (id === "entry") return id;
            // Node 分支不需要真实 electron，用最小替身避免加载 GUI 依赖
            if (id === "electron") return "electron-shim";
            if (id.startsWith("@shared/")) {
              return this.resolve(
                path.join(ROOT, "src", "shared", id.slice("@shared/".length) + ".ts"),
              );
            }
            return null;
          },
          load(id) {
            if (id === "electron-shim") {
              return `export const app = { getPath: () => ${JSON.stringify(workDir)}, getAppPath: () => ${JSON.stringify(ROOT)}, isPackaged: false };
export const session = { fromPartition: () => ({ setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), fetch: () => Promise.reject(new Error("shim")) }) };`;
            }
            if (id === "entry") {
              return 'export { syncBookSourceHttpBody } from "/src/main/bookSource/engine/syncBookSourceFetch.ts";';
            }
            return null;
          },
        },
      ],
    });
    fs.writeFileSync(bundlePath, bundle.output[0].code, "utf8");
    const { pathToFileURL } = require("node:url");
    const { syncBookSourceHttpBody } = await import(pathToFileURL(bundlePath).href);

    const base = `http://127.0.0.1:${port}`;

    // 事件循环延迟采样：每 10ms 一次，记录两次触发之间的实际间隔
    let gaps = [];
    let last = Date.now();
    const sampler = setInterval(() => {
      const now = Date.now();
      gaps.push(now - last);
      last = now;
    }, 10);
    sampler.unref();
    const resetSampler = () => {
      gaps = [];
      last = Date.now();
    };
    // 同步阻塞期间定时器根本排不上，所以先让出一轮事件循环再读结果；
    // 采样次数本身就是"主线程被卡多久"的直接证据。
    const sample = async (phaseStart) => {
      const ticks = gaps.length;
      if (!ticks) await new Promise((r) => setTimeout(r, 30));
      const max = gaps.length ? Math.max(...gaps) : 0;
      return {
        ticks,
        max,
        windowMs: Date.now() - phaseStart,
      };
    };

    const rows = [];

    // 预热一次：排除首次子进程冷启动
    const warmStart = Date.now();
    syncBookSourceHttpBody({ url: base + "/warm" });
    const warmMs = Date.now() - warmStart;

    resetSampler();
    const syncPhaseStart = Date.now();
    const syncTimes = [];
    for (let i = 0; i < ROUNDS; i++) {
      const t = Date.now();
      syncBookSourceHttpBody({ url: base + "/page" });
      syncTimes.push(Date.now() - t);
    }
    const syncPhase = await sample(syncPhaseStart);
    rows.push({
      路径: "同步 execute()（生产实现 · Node 分支）",
      次数: ROUNDS,
      累计ms: syncTimes.reduce((a, b) => a + b, 0),
      "单次中位ms": median(syncTimes),
      "定时器采样次数": syncPhase.ticks,
      "事件循环最长停顿ms": syncPhase.max,
    });

    resetSampler();
    const asyncPhaseStart = Date.now();
    const asyncTimes = [];
    for (let i = 0; i < ROUNDS; i++) {
      const t = Date.now();
      const res = await fetch(base + "/page");
      await res.arrayBuffer();
      asyncTimes.push(Date.now() - t);
    }
    const asyncPhase = await sample(asyncPhaseStart);
    rows.push({
      路径: "异步 fetch（对照）",
      次数: ROUNDS,
      累计ms: asyncTimes.reduce((a, b) => a + b, 0),
      "单次中位ms": median(asyncTimes),
      "定时器采样次数": asyncPhase.ticks,
      "事件循环最长停顿ms": asyncPhase.max,
    });

    // 空子进程：把 spawnSync 的固定开销从网络成本里分离出来
    resetSampler();
    const spawnPhaseStart = Date.now();
    const { spawnSync } = require("node:child_process");
    const spawnTimes = [];
    for (let i = 0; i < ROUNDS; i++) {
      const t = Date.now();
      spawnSync(process.execPath, ["-e", "0"], { windowsHide: true });
      spawnTimes.push(Date.now() - t);
    }
    const spawnPhase = await sample(spawnPhaseStart);
    rows.push({
      路径: "空子进程 spawnSync（固定开销）",
      次数: ROUNDS,
      累计ms: spawnTimes.reduce((a, b) => a + b, 0),
      "单次中位ms": median(spawnTimes),
      "定时器采样次数": spawnPhase.ticks,
      "事件循环最长停顿ms": spawnPhase.max,
    });

    // 同步期间主线程定时器能否执行
    resetSampler();
    let timerRan = false;
    const probe = setTimeout(() => { timerRan = true; }, 50);
    const cancelStart = Date.now();
    let cancelErr = "";
    try {
      syncBookSourceHttpBody({ url: base + "/slow" });
    } catch (e) {
      cancelErr = e && e.message ? e.message : String(e);
    }
    const cancelMs = Date.now() - cancelStart;
    clearTimeout(probe);
    console.log("同步返回前 50ms 定时器是否触发", timerRan);

    const asyncStart = Date.now();
    let asyncCancelMs = -1;
    try {
      const res = await fetch(base + "/slow", { signal: AbortSignal.timeout(50) });
      await res.arrayBuffer();
    } catch {
      asyncCancelMs = Date.now() - asyncStart;
    }

    clearInterval(sampler);
    if (cancelErr) throw new Error(cancelErr);
    console.log(
      `\n=== 书源同步 HTTP 阻塞测量（node ${process.versions.node}，本机回环，1 KiB 响应） ===`,
    );
    console.table(rows);
    console.log(`首次调用（含子进程冷启动）：${warmMs} ms`);
    console.log(
      `同步 /slow 耗时 ${cancelMs} ms（服务端固定延迟 ${SLOW_MS} ms）：` +
        (cancelMs >= SLOW_MS - 50
          ? "同步接口不接收 signal，未测试信号中断"
          : "实测提前返回，需复查"),
    );
    console.log(`异步 /slow 在 50ms 超时后返回，实际 ${asyncCancelMs} ms`);
  } finally {
    await worker.terminate();
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function median(list) {
  const sorted = list.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Offline only. Use the real Java response wrapper; no application VM or site credentials.
function offlineRule(shim, binary) {
  const api = {};
  const bindings = {
    "node:crypto": require("node:crypto"),
    "./bookSourceJsContext": { getBookSourceJsHost: () => null },
    "./syncBookSourceFetch": { syncBookSourceHttpBinary: binary },
    "./legadoJsoupShim": {}, "./legadoCrypto": {}
  };
  new Function("require","exports",shim)(id => bindings[id],api);
  const bag = api.createJavaImporter(()=>{});
  bag.importPackage();
  const request = new bag.Request.Builder().url("fixture").build();
  const response = new bag.OkHttpClient().newCall(request).execute();
  return [response.code(),response.body().bytes(),response.body().string()];
}

function blockingRule() {
  const { parentPort, workerData } = require("node:worker_threads");
  const state = new Int32Array(workerData.shared,0,2);
  const result = offlineRule(workerData.shim, req => {
    parentPort.postMessage({type:"read",key:req.url});
    if(Atomics.wait(state,0,0,2000)==="timed-out" || Atomics.load(state,0)!==1)
      throw Error("宿主响应超时");
    return Buffer.from(workerData.shared,8,state[1]);
  });
  parentPort.postMessage({type:"done",result});
}

async function prototype(){
  const assert = require("node:assert/strict");
  const ts = require("typescript");
  const shim = ts.transpileModule(fs.readFileSync(path.join(ROOT,"src/main/bookSource/engine/legadoJavaShims.ts"),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const payload = Buffer.from([0,255,65,66,128,0]);
  const expected = offlineRule(shim,()=>payload);
  for(const mode of ["normal","cancel","timeout","normal"]){
    const shared = new SharedArrayBuffer(8+payload.length);
    const state = new Int32Array(shared,0,2);
    const worker = new Worker(offlineRule.toString()+"\n("+blockingRule.toString()+")()",{eval:true,workerData:{shared,shim}});
    const controller = new AbortController();
    let ticks=0, response, deadline, cancel;
    const timer=setInterval(()=>ticks++,10);
    try {
      const outcome = await new Promise((resolve,reject)=>{
        deadline=setTimeout(()=>reject(Error("启动超时")),5000);
        worker.once("error",reject);
        worker.once("exit",()=>reject(Error("提前退出")));
        worker.on("message",msg=>{
          if(msg.type==="done") return resolve(msg.result);
          if(msg.type!=="read" || msg.key!=="fixture") return reject(Error("非样本请求"));
          clearTimeout(deadline);
          ticks=0;
          controller.signal.addEventListener("abort",()=>{
            clearTimeout(response);
            resolve(controller.signal.reason);
          },{once:true});
          deadline=setTimeout(()=>controller.abort("timeout"),mode==="timeout"?60:1500);
          if(mode==="cancel") cancel=setTimeout(()=>controller.abort("cancel"),30);
          response=setTimeout(()=>{
            new Uint8Array(shared,8).set(payload);
            state[1]=payload.length;
            Atomics.store(state,0,1);
            Atomics.notify(state,0);
          },180);
        });
      });
      assert.deepEqual(outcome,mode==="normal"?expected:mode);
      if(mode==="normal") assert.ok(ticks>0);
      console.log("offline",mode,"ticks",ticks);
    } finally {
      clearInterval(timer);
      for(const t of [response,deadline,cancel]) clearTimeout(t);
      await worker.terminate();
      assert.equal(worker.threadId,-1);
    }
  }
}
