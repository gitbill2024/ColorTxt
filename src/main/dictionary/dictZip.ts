/**
 * DictZip / raw .dict random-access reader.
 * Chunks end at Z_FULL_FLUSH (BFINAL=0); use streaming Inflate, not inflateSync.
 */
import { createReadStream, createWriteStream, rmSync } from "node:fs";
import { mkdtemp, open as fsOpen, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { createGunzip, inflateRawSync, constants } from "node:zlib";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import path from "node:path";


const GZIP_MAGIC0 = 0x1f;
const GZIP_MAGIC1 = 0x8b;

export type DictBody = {
  read(offset: number, size: number): Promise<Buffer>;
  /** 释放底层文件句柄（临时文件实现还会删除临时文件）。可选，便于旧实现兼容。 */
  close?(): Promise<void>;
};

export type DictZipMeta = {
  chlen: number;
  chunkSizes: number[];
  compressedDataOffset: number;
};

function isGzip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 2 &&
    bytes[0] === GZIP_MAGIC0 &&
    bytes[1] === GZIP_MAGIC1
  );
}

/** ?? gzip FEXTRA ?? RA ????? RA ?? null? */
export function parseDictZipHeader(bytes: Uint8Array): DictZipMeta | null {
  if (
    bytes.length < 12 ||
    bytes[0] !== GZIP_MAGIC0 ||
    bytes[1] !== GZIP_MAGIC1 ||
    bytes[2] !== 0x08
  ) {
    return null;
  }
  const flg = bytes[3]!;
  if ((flg & 0b100) === 0) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const xlen = view.getUint16(10, true);
  let chlen = 0;
  let chcnt = 0;
  const chunkSizes: number[] = [];

  let p = 12;
  while (p + 4 <= 12 + xlen) {
    const si1 = bytes[p]!;
    const si2 = bytes[p + 1]!;
    const slen = view.getUint16(p + 2, true);
    if (si1 === 0x52 && si2 === 0x41) {
      const ver = view.getUint16(p + 4, true);
      if (ver !== 1) return null;
      chlen = view.getUint16(p + 6, true);
      chcnt = view.getUint16(p + 8, true);
      for (let i = 0; i < chcnt; i++) {
        chunkSizes.push(view.getUint16(p + 10 + 2 * i, true));
      }
    }
    p += 4 + slen;
  }
  if (chcnt === 0 || chunkSizes.length !== chcnt) return null;

  let offset = 12 + xlen;
  if (flg & 0b1000) {
    while (offset < bytes.length && bytes[offset] !== 0) offset++;
    offset++;
  }
  if (flg & 0b10000) {
    while (offset < bytes.length && bytes[offset] !== 0) offset++;
    offset++;
  }
  if (flg & 0b10) offset += 2;

  return { chlen, chunkSizes, compressedDataOffset: offset };
}

/**
 * 解压一个 DictZip 分块：各块以 Z_FULL_FLUSH 结尾（BFINAL=0），
 * 用 inflateRaw + Z_SYNC_FLUSH 才能在一次调用里吐出全部输出。
 * （pako 的 push(chunk, false) 只在 Z_STREAM_END 时产出结果，会永远是空值。）
 */
export function inflateChunkStreaming(
  chunkBytes: Uint8Array,
): Uint8Array | null {
  try {
    const out = inflateRawSync(chunkBytes, {
      finishFlush: constants.Z_SYNC_FLUSH,
    });
    return out.length === 0 ? null : out;
  } catch {
    return null;
  }
}

class LRU<K, V> {
  private readonly max: number;
  private readonly map = new Map<K, V>();

  constructor(max: number) {
    this.max = max;
  }

  get(key: K): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.max) {
      const first = this.map.keys().next().value as K | undefined;
      if (first !== undefined) this.map.delete(first);
    }
  }
}

/** 直接把 .dict 当随机访问文件读，避免整份载入内存。 */
class FileDictBody implements DictBody {
  protected readonly fh: FileHandle;
  protected readonly fileSize: number;

  constructor(fh: FileHandle, fileSize: number) {
    this.fh = fh;
    this.fileSize = fileSize;
  }

  async read(offset: number, size: number): Promise<Buffer> {
    if (size <= 0 || offset < 0 || offset >= this.fileSize) {
      return Buffer.alloc(0);
    }
    const start = Math.min(offset, this.fileSize);
    const len = Math.min(size, this.fileSize - start);
    const buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await this.fh.read(buf, 0, len, start);
    return buf.subarray(0, bytesRead);
  }

  async close(): Promise<void> {
    await this.fh.close();
  }
}

/** 进程退出时的临时文件兜底清理（正常路径由 close() 删除）。 */
const tempDirs = new Set<string>();
let exitCleanupInstalled = false;
function trackTempDir(dir: string): void {
  tempDirs.add(dir);
  if (exitCleanupInstalled) return;
  exitCleanupInstalled = true;
  process.once("exit", () => {
    for (const d of tempDirs) {
      try {
        rmSync(d, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    tempDirs.clear();
  });
}

/** 解压产物在临时目录里，close() 时整目录删除。 */
class TempFileDictBody extends FileDictBody {
  private readonly tempDir: string;

  constructor(fh: FileHandle, fileSize: number, tempDir: string) {
    super(fh, fileSize);
    this.tempDir = tempDir;
    trackTempDir(tempDir);
  }

  override async close(): Promise<void> {
    try {
      await super.close();
    } finally {
      tempDirs.delete(this.tempDir);
      await rm(this.tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

class DictZipChunkedDict implements DictBody {
  private readonly chunkOffsets: number[];
  private readonly chunkCache: LRU<number, Buffer>;
  private readonly fh: FileHandle;
  private readonly meta: DictZipMeta;

  constructor(
    fh: FileHandle,
    _fileSize: number,
    meta: DictZipMeta,
    cacheSize: number,
  ) {
    this.fh = fh;
    this.meta = meta;
    this.chunkCache = new LRU(cacheSize);
    this.chunkOffsets = computeChunkOffsets(meta);
  }

  async read(offset: number, size: number): Promise<Buffer> {
    const chlen = this.meta.chlen;
    const chunkCount = this.meta.chunkSizes.length;
    if (size <= 0 || offset < 0) return Buffer.alloc(0);
    const startChunk = Math.floor(offset / chlen);
    // 与 BufferedDictBody 的 subarray 行为对齐：越过末尾返回空
    if (startChunk >= chunkCount) return Buffer.alloc(0);
    const endChunk = Math.min(
      chunkCount - 1,
      Math.floor((offset + size - 1) / chlen),
    );

    if (startChunk === endChunk) {
      const chunk = await this.getChunk(startChunk);
      const local = offset - startChunk * chlen;
      return chunk.subarray(local, local + size);
    }
    const parts: Buffer[] = [];
    for (let i = startChunk; i <= endChunk; i++) {
      parts.push(await this.getChunk(i));
    }
    const combined = Buffer.concat(parts);
    const local = offset - startChunk * chlen;
    return combined.subarray(local, local + size);
  }

  private async getChunk(i: number): Promise<Buffer> {
    const cached = this.chunkCache.get(i);
    if (cached) return cached;
    const inflated = await readChunk(this.fh, this.meta, this.chunkOffsets, i);
    if (!inflated) throw new Error(`Failed to inflate DictZip chunk ${i}`);
    this.chunkCache.set(i, inflated);
    return inflated;
  }

  async close(): Promise<void> {
    await this.fh.close();
  }
}

function computeChunkOffsets(meta: DictZipMeta): number[] {
  const offsets: number[] = [];
  let acc = meta.compressedDataOffset;
  for (const cs of meta.chunkSizes) {
    offsets.push(acc);
    acc += cs;
  }
  return offsets;
}

async function readChunk(
  fh: FileHandle,
  meta: DictZipMeta,
  offsets: number[],
  i: number,
): Promise<Buffer | null> {
  const start = offsets[i];
  const compressedSize = meta.chunkSizes[i];
  if (start === undefined || compressedSize === undefined) return null;
  const buf = Buffer.allocUnsafe(compressedSize);
  const { bytesRead } = await fh.read(buf, 0, compressedSize, start);
  const inflated = inflateChunkStreaming(buf.subarray(0, bytesRead));
  if (!inflated || inflated.length === 0 || inflated.length > meta.chlen) {
    return null;
  }
  return Buffer.from(inflated);
}

/**
 * 抽样校验分块确实能独立解压（首块 / 中间块 / 末块）。
 * 任一块失败都退回整份解压，避免把不兼容的 dz 当成可随机访问。
 */
async function probeChunkInflate(
  fh: FileHandle,
  meta: DictZipMeta,
): Promise<boolean> {
  const count = meta.chunkSizes.length;
  if (count === 0) return false;
  const offsets = computeChunkOffsets(meta);
  const probes = [...new Set([0, count >> 1, count - 1])];
  for (const i of probes) {
    if (!(await readChunk(fh, meta, offsets, i))) return false;
  }
  return true;
}

async function gunzipToTempFile(
  filePath: string,
): Promise<TempFileDictBody> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "colortxt-dict-"));
  const tempPath = path.join(tempDir, "body.dict");
  try {
    await pipeline(
      createReadStream(filePath),
      createGunzip(),
      createWriteStream(tempPath),
    );
    const fh = await fsOpen(tempPath, "r");
    try {
      const size = (await fh.stat()).size;
      return new TempFileDictBody(fh, size, tempDir);
    } catch (e) {
      await fh.close().catch(() => {});
      throw e;
    }
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export type LoadDictBodyOpts = {
  chunkCacheSize?: number;
};

/**
 * ?? `.dict` / `.dict.dz`??? DictZip ???????? gunzip ????
 */
export async function loadDictBody(
  filePath: string,
  opts: LoadDictBodyOpts = {},
): Promise<DictBody> {
  const cacheSize = opts.chunkCacheSize ?? 16;
  const fh = await fsOpen(filePath, "r");
  try {
    const st = await fh.stat();
    const headLen = Math.min(st.size, 64 * 1024);
    const head = Buffer.alloc(headLen);
    await fh.read(head, 0, headLen, 0);

    if (isGzip(head)) {
      const meta = parseDictZipHeader(head);
      if (meta && (await probeChunkInflate(fh, meta))) {
        // ?????? fh???????
        return new DictZipChunkedDict(fh, st.size, meta, cacheSize);
      }
      await fh.close();
      return await gunzipToTempFile(filePath);
    }

    // 未压缩的 .dict：保留句柄按需读，文件本身不再整份载入内存。
    return new FileDictBody(fh, st.size);
  } catch (e) {
    try {
      await fh.close();
    } catch {
      // ignore
    }
    throw e;
  }
}
