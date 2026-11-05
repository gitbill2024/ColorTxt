import { app, safeStorage } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import type { FanqieBackendStatus } from "@shared/fanqie/types";

let status: FanqieBackendStatus = { ok: false, running: false, baseUrl: "", state: "idle" };
let child: ChildProcessWithoutNullStreams | undefined;
let starting: Promise<string> | undefined;
let stopping: Promise<void> | undefined;
let generation = 0;

export function fanqieRuntimeStatus(): FanqieBackendStatus { return { ...status }; }

async function poolKey(directory: string): Promise<number[]> {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("系统安全存储不可用，无法初始化番茄引擎");
  const file = path.join(directory, "pool-key.bin");
  let encrypted: Buffer;
  try {
    encrypted = await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    encrypted = safeStorage.encryptString(randomBytes(32).toString("hex"));
    await writeFile(`${file}.tmp`, encrypted);
    await rename(`${file}.tmp`, file);
  }
  const hex = safeStorage.decryptString(encrypted);
  if (!/^[a-f0-9]{64}$/.test(hex)) throw new Error("番茄引擎密钥格式错误");
  return [...Buffer.from(hex, "hex")];
}

async function launch(attempt: number): Promise<string> {
  await app.whenReady();
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("内置番茄引擎目前仅支持 Windows x64");
  const resourceRoot = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "resources");
  const directory = path.join(resourceRoot, "fanqie-core", "win32-x64");
  const exe = path.join(directory, "colortxt-fanqie-core.exe");
  let manifest: { platform: string; arch: string; file: string; protocolVersion: number; sha256: string };
  try {
    manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8"));
    const digest = createHash("sha256").update(await readFile(exe)).digest("hex");
    if (manifest.platform !== "win32" || manifest.arch !== "x64" || manifest.protocolVersion !== 1 ||
        manifest.file !== path.basename(exe) || manifest.sha256 !== digest) throw new Error("文件校验失败");
  } catch {
    throw new Error(app.isPackaged ? "番茄引擎文件缺失或损坏，请重新安装应用" : "番茄引擎未准备好，请运行 npm run core:prepare");
  }
  const runtimeDir = path.join(app.getPath("userData"), "fanqie-core");
  await mkdir(runtimeDir, { recursive: true });
  const key = await poolKey(runtimeDir);
  if (attempt !== generation) throw new Error("番茄引擎启动已取消");
  const proc = spawn(exe, [], { windowsHide: true, stdio: "pipe" });
  child = proc;
  return new Promise<string>((resolve, reject) => {
    let ready = false;
    let output = "";
    const fail = (message: string) => {
      clearTimeout(timer);
      if (attempt === generation) status = { ok: false, running: false, baseUrl: "", state: "failed", message };
      reject(new Error(message));
      proc.kill();
    };
    const timer = setTimeout(() => fail("番茄引擎启动超时，请重试"), 30_000);
    proc.once("error", () => fail("番茄引擎无法启动，请检查安装文件"));
    // Logs may contain upstream identifiers; never forward raw core stderr to the UI.
    proc.stderr.resume();
    proc.stdin.on("error", () => { if (!ready) fail("番茄引擎初始化通道已关闭"); });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      if (child === proc) child = undefined;
      if (attempt === generation) status = { ok: false, running: false, baseUrl: "", state: "failed", message: `番茄引擎已退出（${code ?? "中断"}），可重试` };
      if (!ready) reject(new Error("番茄引擎在初始化完成前退出"));
    });
    proc.stdout.on("data", (chunk: Buffer) => {
      if (ready) return;
      output += chunk.toString("utf8");
      if (output.length > 16_384) { fail("番茄引擎启动响应无效"); return; }
      if (!output.includes("\n")) return;
      try {
        const message = JSON.parse(output.split("\n")[0]!);
        const url = new URL(message.baseUrl);
        if (message.type !== "ready" || message.protocolVersion !== 1 || url.protocol !== "http:" ||
            url.hostname !== "127.0.0.1" || !url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
          throw new Error("invalid ready");
        }
        if (attempt !== generation) { fail("番茄引擎启动已取消"); return; }
        ready = true;
        clearTimeout(timer);
        status = { ok: true, running: true, baseUrl: url.origin, state: "ready", coreVersion: String(message.coreVersion) };
        resolve(url.origin);
      } catch { fail("番茄引擎版本或启动响应不匹配"); }
    });
    proc.stdin.write(JSON.stringify({ runtimeDir, poolKey: key }) + "\n");
  });
}

export async function ensureFanqieRuntime(): Promise<string> {
  if (stopping) await stopping;
  if (status.state === "ready" && child) return status.baseUrl;
  if (starting) return starting;
  const attempt = ++generation;
  status = { ok: false, running: false, baseUrl: "", state: "starting" };
  const pending = launch(attempt).catch((error) => {
    if (attempt === generation) status = { ok: false, running: false, baseUrl: "", state: "failed", message: error instanceof Error ? error.message : String(error) };
    throw error;
  });
  starting = pending;
  try { return await pending; }
  finally { if (starting === pending) starting = undefined; }
}

export function stopFanqieRuntime(): Promise<void> {
  if (stopping) return stopping;
  ++generation;
  status = { ok: false, running: false, baseUrl: "", state: "stopping" };
  const proc = child;
  const pending = starting;
  stopping = (async () => {
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => { proc.kill(); resolve(); }, 3_000);
        proc.once("exit", () => { clearTimeout(timeout); resolve(); });
        proc.stdin.end();
      });
    }
    await pending?.catch(() => undefined);
    status = { ok: false, running: false, baseUrl: "", state: "idle" };
  })().finally(() => { stopping = undefined; });
  return stopping;
}
