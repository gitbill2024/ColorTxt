/** Windows 本地测试打包；双击根目录「一键打包.cmd」。不发布、不修改版本号。 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { verifyCore } from "./fanqie-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requiredNode = fs.readFileSync(path.join(root, ".node-version"), "utf8").trim();
const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const env = {
  ...process.env,
  CSC_IDENTITY_AUTO_DISCOVERY: "false",
  ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || "https://npmmirror.com/mirrors/electron/",
};

function preparePython() {
  // node-gyp 能经 py 找到 Python，但 OpenCC 的词典命令直接调用 python.exe。
  for (const command of [env.npm_config_python, env.PYTHON, "py.exe", "python.exe"].filter(Boolean)) {
    const result = spawnSync(command, [
      ...(command === "py.exe" ? ["-3"] : []),
      "-c", "import sys; print(sys.executable)",
    ], { env, encoding: "utf8", windowsHide: true });
    const python = result.stdout?.trim();
    if (result.status !== 0 || !python || !fs.existsSync(python)) continue;
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
    env[pathKey] = [path.dirname(python), path.dirname(process.execPath), path.join(root, "node_modules/.bin"), env[pathKey]].join(path.delimiter);
    env.npm_config_python = python;
    console.log(`Python：${python}`);
    return;
  }
  throw new Error("未找到可用 Python。请先安装 Python 3 及 Visual Studio C++ 构建工具，再运行打包脚本。");
}

function runNode(script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${path.basename(script)} 执行失败（${result.signal ?? result.status}），请查看上方输出。`);
  }
}

function runNpm(args) {
  runNode(npmCli, args);
}

function runBin(packageName, binName, args) {
  const directory = path.join(root, "node_modules", packageName);
  const pkg = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"));
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin[binName];
  runNode(path.resolve(directory, bin), args);
}

async function buildSources() {
  // 本机 Windows 会拒绝 esbuild 删除大输入的临时文件。让其走已有的管道输入回退，
  // 仅作用于当前打包进程；不修改 node_modules、项目配置或生成的应用代码。
  const originalWrite = fs.writeFile;
  fs.writeFile = function (file, ...args) {
    if (typeof file === "string" && /^esbuild-[a-f0-9]{64}$/.test(path.basename(file))) {
      args.at(-1)(new Error("Use esbuild pipe input"));
      return;
    }
    return originalWrite.call(this, file, ...args);
  };
  try {
    const { build } = await import("electron-vite");
    await build();
  } finally {
    fs.writeFile = originalWrite;
    // Windows 上先释放 esbuild.exe，再让 npm ci 恢复 node_modules。
    const { stop } = await import("esbuild");
    await stop();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--check")) {
    throw new Error("支持直接运行，或使用 --check 仅检查打包环境。");
  }
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("一键打包目前用于 Windows x64。");
  }
  if (process.versions.node !== requiredNode) {
    throw new Error(`需要 Node.js ${requiredNode}，当前为 ${process.versions.node}。请安装对应版本后重试。`);
  }
  if (!fs.existsSync(npmCli)) throw new Error("未找到 npm，请使用包含 npm 的完整 Node.js 安装。");
  process.chdir(root);
  console.log(`项目：${root}\nNode.js：${process.versions.node}`);
  preparePython();
  try {
    await verifyCore();
  } catch (error) {
    throw new Error(`番茄核心未就绪：${error.message}\n请先按 README 的「Windows 番茄小说开发准备」准备核心产物。`);
  }

  // 裁剪会删除这些编译期文件，缺失时须先恢复，才能再次编译与重建原生模块。
  const needsInstall = [
    "node_modules/electron-vite/bin/electron-vite.js",
    "node_modules/better-sqlite3/deps",
    "node_modules/opencc/src",
  ].some((file) => !fs.existsSync(path.join(root, file)));
  console.log(`番茄核心：校验通过\n开发依赖：${needsInstall ? "打包前将自动安装或恢复" : "已就绪"}`);
  if (args[0] === "--check") return;

  if (needsInstall) runNpm(["ci", "--include=dev", "--ignore-scripts=false"]);
  console.log("\n[1/5] 检查 TypeScript 类型");
  runNpm(["run", "typecheck"]);
  console.log("\n[2/5] 编译 Electron 和 Vue 页面");
  // Rollup 的原生 .node 在 Windows 上会锁到进程退出，须隔离编译再恢复依赖。
  runNode(fileURLToPath(import.meta.url), ["--compile-only"]);
  console.log("\n[3/5] 重建 Electron 原生依赖");
  runBin("@electron/rebuild", "electron-rebuild", ["-f", "-w", "better-sqlite3,opencc"]);

  let packageError;
  try {
    console.log("\n[4/5] 裁剪依赖并生成 Windows x64 免安装测试包");
    runNode(path.join(root, "scripts/prune-pack-deps.mjs"), ["--platform", "win32", "--arch", "x64"]);
    runBin("electron-builder", "electron-builder", ["--win", "portable", "--x64", "--publish", "never"]);
  } catch (error) {
    packageError = error;
    console.error(`\n打包失败：${error.message}`);
  } finally {
    console.log("\n[5/5] 恢复开发依赖（包含原生重建及项目补丁）");
    try {
      runNpm(["ci", "--include=dev", "--ignore-scripts=false"]);
    } catch (error) {
      console.error("开发依赖恢复失败。请在项目目录执行 npm ci 后再继续开发或打包。");
      packageError ??= error;
    }
  }
  if (packageError) throw packageError;

  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const output = path.resolve(root, pkg.build.directories.output);
  const artifact = pkg.build.portable.artifactName
    .replaceAll("${name}", pkg.name)
    .replaceAll("${version}", pkg.version)
    .replaceAll("${ext}", "exe");
  const portable = path.join(output, artifact);
  if (!fs.existsSync(portable) || fs.statSync(portable).size === 0) {
    throw new Error(`未找到本次测试包：${portable}`);
  }
  console.log(`\n打包完成！\n免安装测试包：${portable}\n也可直接运行：${path.join(output, "win-unpacked", `${pkg.build.productName}.exe`)}`);
}

const task = process.argv.length === 3 && process.argv[2] === "--compile-only"
  ? buildSources
  : main;
task().catch((error) => {
  console.error(`\n一键打包未完成：${error.message}`);
  process.exitCode = 1;
});
