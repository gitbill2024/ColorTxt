// Node prepares a private profile and compiles only the production modules under test.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

// Chromium 的 userData 放在系统临时目录：留在仓库根目录时，profile 里的几十个文件
// 在部分托管环境会被批量删除保护拦下。编译产物仍留在仓库内，因为被测模块要
// require 项目依赖（iconv-lite 等），离开仓库会解析失败。
if (!process.versions.electron) {
  require("node:test").test("Electron reader IPC: watch, save and stream", runWindowTest);
} else {
  runElectron();
}

function runWindowTest() {
  const ts = require("typescript");
  const { spawnSync } = require("node:child_process");
  const root = fs.mkdtempSync(path.resolve(".reader-test-"));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "colortxt-reader-ud-"));
  try {
    for (const name of ["ipcSenderGuard", "readerFileIpc", "detectTextEncoding"]) {
      const source = fs.readFileSync("src/main/" + name + ".ts", "utf8");
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      });
      fs.writeFileSync(path.join(root, name + ".cjs"), outputText);
    }
    // 继承的 ELECTRON_RUN_AS_NODE 会让 electron 退化为纯 Node，必须剔除。
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RUN_AS_NODE_ORIGIN;
    const run = extra => spawnSync(require("electron"), ["--user-data-dir=" + userData, ...extra, __filename, root], {
      windowsHide: true, stdio: "inherit", timeout: 120000, env,
    });
    // 受限环境（容器 / 受限 token / root CI）无法创建 Chromium 沙箱进程，
    // 表现为无输出直接退出。此时仅对测试进程关闭沙箱，不影响打包产物的默认配置。
    let child = run([]);
    if (child.error) throw child.error;
    if (process.platform === "win32" && child.status === 0x80000003) {
      fs.rmSync(path.join(root, "passed"), { force: true });
      console.warn("[window-test] retry with --no-sandbox after exit " + child.status);
      child = run(["--no-sandbox"]);
      if (child.error) throw child.error;
    }
    assert.equal(child.status, 0, "Electron window test exited with " + child.status);
    assert.ok(fs.existsSync(path.join(root, "passed")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 3 });
  }
}

function runElectron() {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const root = process.argv.at(-1);
  const { installIpcSenderGuard, trustRendererWebContents } = require(path.join(root, "ipcSenderGuard.cjs"));
  const { registerReaderFileIpc } = require(path.join(root, "readerFileIpc.cjs"));
  const { detectTextFileEncoding, saveEncodedText } = require(path.join(root, "detectTextEncoding.cjs"));
  const file = path.join(root, "book.txt");
  const preload = path.join(root, "preload.cjs");
  fs.writeFileSync(file, "old");
  fs.writeFileSync(preload, [
    'const { contextBridge, ipcRenderer: ipc } = require("electron");',
    'contextBridge.exposeInMainWorld("probe", async file => {',
    '  await ipc.invoke("file:watchCurrent", file);',
    '  const changed = new Promise(resolve => ipc.once("file:disk-changed", (_, p) => resolve(p.path)));',
    '  await ipc.invoke("test:save");',
    '  if (await changed !== file) throw Error("Wrong file");',
    '  let text = "";',
    '  ipc.on("file:stream-chunk", (_, p) => { text += p.text; });',
    '  const end = new Promise((resolve, reject) => {',
    '    ipc.once("file:stream-end", () => resolve(text));',
    '    ipc.once("file:stream-error", () => reject(Error("Read failed")));',
    '  });',
    '  ipc.send("file:stream", file);',
    '  return end;',
    '});',
  ].join("\n"));
  installIpcSenderGuard();
  registerReaderFileIpc(file => detectTextFileEncoding(file, "zh-CN"));
  ipcMain.handle("test:save", () => saveEncodedText(file, "第一章\r\n正文", "utf8"));
  setTimeout(() => app.exit(2), 20000);
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    trustRendererWebContents(win.webContents, ["file:stream", "file:watchCurrent", "test:save"]);
    await win.loadURL("data:text/html,<body>Reader test</body>");
    const text = await win.webContents.executeJavaScript("window.probe(" + JSON.stringify(file) + ")");
    assert.equal(text, "第一章\r\n正文");
    fs.writeFileSync(path.join(root, "passed"), "");
    win.destroy();
    app.exit(0);
  }).catch(error => {
    console.error(error);
    app.exit(1);
  });
}
