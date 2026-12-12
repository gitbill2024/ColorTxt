/**
 * electron-builder afterPack：补齐包内 opencc 词典。
 *
 * 为什么需要：
 * - electron-builder 打包前会强制 electron-rebuild opencc，清空 build/Release，
 *   只留下 opencc.node。本机缺少 Python 时，编译产物不含 .ocd2 词典与 json 配置。
 * - opencc 运行时的 getAssetsPath() 按 binding 实际位置决定词典目录：binding 落在
 *   build/Release 时，词典也从 build/Release 读取，于是 s2hk / s2twp / t2jp 等转换失败。
 * - prebuilds/assets 随包发布且含全部 16 个 .ocd2 与 14 个 .json，这里补进 build/Release。
 *
 * 幂等：只补缺失项，不覆盖已有文件。
 */
import fs from "node:fs";
import path from "node:path";

/** @param {import("app-builder-lib").AfterPackContext} context */
export default async function afterPack(context) {
  const openccDir = path.join(
    context.appOutDir,
    "resources",
    "app.asar.unpacked",
    "node_modules",
    "opencc",
  );
  const assetsDir = path.join(openccDir, "prebuilds", "assets");
  const releaseDir = path.join(openccDir, "build", "Release");
  if (!fs.existsSync(assetsDir) || !fs.existsSync(releaseDir)) return;

  let copied = 0;
  for (const name of fs.readdirSync(assetsDir)) {
    if (!/\.(ocd2|json)$/.test(name)) continue;
    const dst = path.join(releaseDir, name);
    if (fs.existsSync(dst)) continue;
    fs.copyFileSync(path.join(assetsDir, name), dst);
    copied += 1;
  }
  if (copied > 0) {
    console.log(`[after-pack] 已补齐 ${copied} 个 opencc 词典/配置到 build/Release`);
  }
}
