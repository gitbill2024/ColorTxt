import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const filename = 'colortxt-fanqie-core.exe';
const destination = path.join(root, 'resources', 'fanqie-core', 'win32-x64');
const digest = (data) => createHash('sha256').update(data).digest('hex');

export async function verifyCore(directory = destination) {
  const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
  if (manifest.platform !== 'win32' || manifest.arch !== 'x64' || manifest.protocolVersion !== 1 || manifest.file !== filename) {
    throw new Error('番茄核心平台或协议不匹配，需要 Windows x64 / protocol 1');
  }
  const data = await readFile(path.join(directory, filename));
  if (digest(data) !== manifest.sha256) throw new Error('番茄核心文件校验失败，请重新准备产物');
  if (data.readUInt16LE(0) !== 0x5a4d || data.readUInt16LE(data.readUInt32LE(0x3c) + 4) !== 0x8664) {
    throw new Error('番茄核心不是 Windows x64 可执行文件');
  }
  return manifest;
}

async function main() {
  const [command = 'verify', sourceArg] = process.argv.slice(2);
  if (command === 'build') {
    if (!sourceArg) throw new Error('用法: npm run core:build -- <fqapp源码目录>');
    const source = path.resolve(sourceArg);
    execFileSync('cargo', ['build', '--manifest-path', 'rust/Cargo.toml', '--locked', '--release', '--bin', 'colortxt-fanqie-core'], { cwd: source, stdio: 'inherit', windowsHide: true });
    const exe = path.join(source, 'rust', 'target', 'release', filename);
    const data = await readFile(exe);
    const git = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8', windowsHide: true }).trim();
    const trackedDiff = git('diff', 'HEAD', '--', 'rust', 'native', '.cargo');
    const host = await readFile(path.join(source, 'rust', 'src', 'bin', 'colortxt-fanqie-core.rs'));
    const manifest = {
      platform: 'win32', arch: 'x64', protocolVersion: 1, file: filename,
      coreVersion: execFileSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true }).trim(),
      sourceCommit: git('rev-parse', 'HEAD'), sourceDirty: Boolean(git('status', '--porcelain', '--', 'rust', 'native', '.cargo')),
      sourceDiffSha256: digest(trackedDiff), hostSourceSha256: digest(host),
      cargoLockSha256: digest(await readFile(path.join(source, 'rust', 'Cargo.lock'))),
      sha256: digest(data),
    };
    await mkdir(destination, { recursive: true });
    await copyFile(exe, path.join(destination, filename));
    await copyFile(path.join(source, 'LICENSE'), path.join(destination, 'LICENSE-fqapp.txt'));
    await writeFile(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  } else if (command === 'prepare' && sourceArg) {
    const source = path.resolve(sourceArg);
    await verifyCore(source);
    if (source !== destination) {
      await mkdir(destination, { recursive: true });
      for (const file of [filename, 'manifest.json', 'LICENSE-fqapp.txt']) await copyFile(path.join(source, file), path.join(destination, file));
    }
  } else if (!['prepare', 'verify'].includes(command)) {
    throw new Error('支持的子命令: prepare [产物目录], build <fqapp源码目录>, verify');
  }
  const manifest = await verifyCore();
  console.log(`番茄核心已就绪: ${manifest.coreVersion}; ${manifest.platform}-${manifest.arch}; source=${manifest.sourceCommit}${manifest.sourceDirty ? ' (local changes)' : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`番茄核心准备失败: ${error.message}`); process.exitCode = 1; });
}
