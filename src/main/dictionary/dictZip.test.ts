import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { after, describe, it } from "node:test";
import { loadDictBody, parseDictZipHeader } from "./dictZip.ts";

const CHLEN = 4096;

/** 造一段可压缩但非全零的词典正文 */
function makeContent(chunks: number): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < chunks; i++) {
    parts.push(
      Buffer.from(
        `entry${String(i).padStart(4, "0")}\tdefinition ${"lorem ipsum ".repeat(3)}\n`,
        "utf8",
      ),
    );
  }
  return Buffer.concat(parts);
}

/** 真实 DictZip 布局：同一条 deflate 流按 Z_FULL_FLUSH 切块，末尾写结束块 */
async function deflateChunks(content: Buffer): Promise<{
  data: Buffer;
  sizes: number[];
}> {
  const deflate = zlib.createDeflateRaw({ level: 9 });
  const parts: Buffer[] = [];
  let total = 0;
  deflate.on("data", (d: Buffer) => {
    parts.push(d);
    total += d.length;
  });
  const flush = (kind: number) =>
    new Promise<void>((res, rej) =>
      deflate.flush(kind, (e) => (e ? rej(e) : res())),
    );

  const sizes: number[] = [];
  for (let i = 0; i < content.length; i += CHLEN) {
    deflate.write(content.subarray(i, Math.min(content.length, i + CHLEN)));
    await flush(zlib.constants.Z_FULL_FLUSH);
    sizes.push(total - sizes.reduce((a, b) => a + b, 0));
  }
  deflate.end();
  await new Promise<void>((res, rej) => {
    deflate.on("end", res);
    deflate.on("error", rej);
  });
  sizes[sizes.length - 1] =
    total - sizes.slice(0, -1).reduce((a, b) => a + b, 0);
  return { data: Buffer.concat(parts), sizes };
}

function wrapDictZip(
  payload: Buffer,
  sizes: number[],
  content: Buffer,
): Buffer {
  const sub = Buffer.alloc(6 + 2 * sizes.length);
  sub.writeUInt16LE(1, 0);
  sub.writeUInt16LE(CHLEN, 2);
  sub.writeUInt16LE(sizes.length, 4);
  sizes.forEach((s, i) => sub.writeUInt16LE(s, 6 + 2 * i));

  const header = Buffer.alloc(12);
  header[0] = 0x1f;
  header[1] = 0x8b;
  header[2] = 0x08;
  header[3] = 0x04; // FEXTRA
  header.writeUInt32LE(0, 4);
  header[8] = 0x00;
  header[9] = 0xff;
  header.writeUInt16LE(4 + sub.length, 10);

  const raHead = Buffer.alloc(4);
  raHead.write("RA", 0, "latin1");
  raHead.writeUInt16LE(sub.length, 2);

  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(zlib.crc32(content) >>> 0, 0);
  trailer.writeUInt32LE(content.length >>> 0, 4);

  return Buffer.concat([header, raHead, sub, payload, trailer]);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colortxt-dict-test-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const content = makeContent(200);
const rawPath = path.join(dir, "sample.dict");
const gzPath = path.join(dir, "sample.dict.gz");
const dzPath = path.join(dir, "sample.dict.dz");
fs.writeFileSync(rawPath, content);
fs.writeFileSync(gzPath, zlib.gzipSync(content));

const probes: [number, number][] = [
  [0, 1],
  [0, CHLEN * 2 + 5],
  [CHLEN - 1, 2],
  [CHLEN, 10],
  [content.length - 5, 50],
  [content.length, 10],
];

async function assertSameReads(filePath: string) {
  const body = await loadDictBody(filePath);
  try {
    for (const [offset, size] of probes) {
      const want = content.subarray(offset, offset + size);
      const got = await body.read(offset, size);
      assert.equal(got.toString("hex"), want.toString("hex"), `${filePath} read(${offset},${size})`);
    }
    // 抽查中段，确认读到的确实是原文
    const mid = Math.floor(content.length / 2);
    assert.equal((await body.read(mid, 64)).toString("hex"), content.subarray(mid, mid + 64).toString("hex"));
  } finally {
    await body.close?.();
  }
}

describe("dictZip 随机访问", () => {
  it("未压缩 .dict 按需读取，不解压也不整份载入", async () => {
    await assertSameReads(rawPath);
  });

  it("整份 gzip 的 .dict 能正确读取", async () => {
    await assertSameReads(gzPath);
  });

  it("DictZip 分块可独立解压并随机读取", async () => {
    const { data, sizes } = await deflateChunks(content);
    fs.writeFileSync(dzPath, wrapDictZip(data, sizes, content));

    const head = Buffer.alloc(64 * 1024);
    const fh = fs.openSync(dzPath, "r");
    const read = fs.readSync(fh, head, 0, head.length, 0);
    fs.closeSync(fh);
    const meta = parseDictZipHeader(head.subarray(0, read));
    assert.ok(meta, "应解析出 DictZip 头");
    assert.equal(meta.chlen, CHLEN);
    assert.equal(meta.chunkSizes.length, sizes.length);

    await assertSameReads(dzPath);
  });

  it("gzip 临时文件在 close 后删除", async () => {
    const before = fs
      .readdirSync(os.tmpdir())
      .filter((n) => n.startsWith("colortxt-dict-") && n !== path.basename(dir))
      .length;
    const body = await loadDictBody(gzPath);
    const during = fs
      .readdirSync(os.tmpdir())
      .filter((n) => n.startsWith("colortxt-dict-") && n !== path.basename(dir))
      .length;
    assert.equal(during, before + 1, "应创建 1 个解压临时目录");
    await body.close?.();
    const afterClose = fs
      .readdirSync(os.tmpdir())
      .filter((n) => n.startsWith("colortxt-dict-") && n !== path.basename(dir))
      .length;
    assert.equal(afterClose, before, "close 后应删除临时目录");
  });

  it("越界读取返回空 buffer", async () => {
    const body = await loadDictBody(rawPath);
    try {
      assert.equal((await body.read(content.length, 10)).length, 0);
      assert.equal((await body.read(0, 0)).length, 0);
    } finally {
      await body.close?.();
    }
  });
});

it("损坏的 gzip 保留解压错误", async () => {
  const bad = path.join(dir, "bad.gz");
  fs.writeFileSync(bad, zlib.gzipSync(content).subarray(0, -4));
  await assert.rejects(loadDictBody(bad), { code: "Z_BUF_ERROR" });
});
