/**
 * 补齐 opencc 词典：把 prebuilds/assets 的 .ocd2 补到 build/Release。
 *
 * 背景：
 * - node-gyp-build 优先找 prebuilds/<platform>-<arch>/opencc.node。本项目发布的
 *   opencc 包在 win32 下没有该 prebuilt，于是回退到 build/Release/opencc.node。
 * - opencc.js 的 getAssetsPath() 根据 binding 的实际路径决定词典目录：binding 落在
 *   build/Release 时，词典也从 build/Release 读取。
 * - 本地编译（electron-rebuild）在缺少 Python 的机器上只能产出部分词典，
 *   缺 HKVariants / TWPhrases / JPVariants 等，会导致 s2hk、s2twp、t2jp 等转换在
 *   打包版里直接失败。
 *
 * 本脚本幂等：只补 build/Release 里缺失的 .ocd2，不覆盖已存在的文件（含 json 配置）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const openccDir = path.join(root, "node_modules", "opencc");
const assetsDir = path.join(openccDir, "prebuilds", "assets");
const releaseDir = path.join(openccDir, "build", "Release");

if (!fs.existsSync(assetsDir) || !fs.existsSync(releaseDir)) {
  process.exit(0);
}

let copied = 0;
for (const name of fs.readdirSync(assetsDir)) {
  if (!name.endsWith(".ocd2")) continue;
  const src = path.join(assetsDir, name);
  const dst = path.join(releaseDir, name);
  if (fs.existsSync(dst)) continue;
  fs.copyFileSync(src, dst);
  copied += 1;
}

if (copied > 0) {
  console.log(`[patch-opencc-dicts] 已补齐 ${copied} 个 opencc 词典到 build/Release`);
}
