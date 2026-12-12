import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

// 受限环境下系统临时目录不允许 esbuild 删除自己的中转文件（Access is denied）。
// 把 esbuild 的临时目录指到工作区内，避免测试与构建在沙箱里随机失败。
const buildTmp = join(process.env.INIT_CWD || process.cwd(), "node_modules", ".ct-build-tmp");
mkdirSync(buildTmp, { recursive: true });
process.env.TMPDIR = buildTmp;
process.env.TMP = buildTmp;
process.env.TEMP = buildTmp;
const { build } = await import("vite");

/*
 * C04 书源 Cookie 分区回归。
 *
 * 加载真实的 cookieManager（tough-cookie + tldts）与 chromiumNetFetch（undici），
 * 只把 electron 与书源持久化层替换成内存替身，验证：
 * 1. Cookie 仍按可注册域（eTLD+1）归档，同域书源共享、跨域隔离；
 * 2. `enabledCookieJar=false` 的书源不把响应 Set-Cookie 写进共享域库；
 * 3. 网络层 `saveCookieJar` 开关真正贯通到写入点。
 * 不访问任何真实站点，全部使用本机回环 HTTP 服务。
 */

const mocks = {
  electron:
    "export const app = { getPath: () => '/tmp' }; export const session = { fromPartition: () => ({ setCertificateVerifyProc() {}, setProxy: () => Promise.resolve() }) };",
  "../store/bookSourceStore":
    "export const jarStore = globalThis.jarStore = new Map(); export const getCookieJar = d => Object.fromEntries(jarStore.get(d) ?? []); export const saveCookieJar = (d, m) => jarStore.set(d, Object.entries(m)); export const getCacheValue = () => null; export const putCacheValue = () => {};",
  entry: 'export * from "/src/main/bookSource/engine/cookieManager.ts"; export { fetchViaChromiumNet } from "/src/main/bookSource/engine/chromiumNetFetch.ts";',
};

const bundle = await build({
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "cookie-fixtures",
      enforce: "pre",
      resolveId(id) {
        if (Object.hasOwn(mocks, id)) return id;
        return null;
      },
      load(id) {
        if (Object.hasOwn(mocks, id)) return (mocks as Record<string, string>)[id];
        return null;
      },
    },
  ],
  // 打包成单文件再以 data: URL 加载，因此第三方依赖必须内联（node: 内置模块仍外置）。
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: true,
    write: false,
    minify: false,
    target: "node22",
    rollupOptions: { input: "entry", external: [] },
  },
});

const mod = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.output[0].code).toString("base64")
);

const { cookieHeaderForUrl, getCookieStoreDomain, getCookieKey, isSourceCookieJarEnabled, setCookieFromResponse } =
  mod as Record<string, (...args: unknown[]) => unknown> & {
    cookieHeaderForUrl: (url: string) => string;
    getCookieStoreDomain: (url: string) => string;
    getCookieKey: (url: string, name: string) => string | null;
    isSourceCookieJarEnabled: (s: unknown) => boolean;
    setCookieFromResponse: (
      url: string,
      sc: string | string[],
      o?: { allowWrite?: boolean },
    ) => void;
  };
const fetchViaChromiumNet = (
  mod as {
    fetchViaChromiumNet: (o: {
      url: string;
      method?: string;
      headers?: Record<string, string>;
      saveCookieJar?: boolean;
      useCookieJar?: boolean;
      timeoutMs?: number;
    }) => Promise<{ body: string; statusCode: number }>;
  }
).fetchViaChromiumNet;

test("Cookie 按可注册域归档：同域子域共享，跨域隔离", () => {
  assert.equal(getCookieStoreDomain("https://accounts.example.com/login"), "example.com");
  assert.equal(getCookieStoreDomain("https://www.example.com/book"), "example.com");
  assert.equal(getCookieStoreDomain("http://127.0.0.1:8080/x"), "127.0.0.1");

  // 登录一般发生在 accounts.*，业务请求在 www.*：域级 Cookie 必须跨子域可用
  setCookieFromResponse(
    "https://accounts.example.com/login",
    "sid=abc; Domain=example.com; Path=/",
  );
  assert.match(cookieHeaderForUrl("https://www.example.com/book"), /sid=abc/);
  assert.match(cookieHeaderForUrl("https://accounts.example.com/login"), /sid=abc/);
  // 其它站点取不到
  assert.equal(cookieHeaderForUrl("https://other-site.test/book"), "");
  // host-only Cookie 不跨子域（保持 tough-cookie 既有语义，不人为放宽）
  setCookieFromResponse("https://host-only.example.org/login", "hs=1; Path=/");
  assert.equal(cookieHeaderForUrl("https://other.example.org/book"), "");
});

test("未启用 CookieJar 的书源不写共享域库", () => {
  assert.equal(isSourceCookieJarEnabled({ enabledCookieJar: true }), true);
  assert.equal(isSourceCookieJarEnabled({ enabledCookieJar: false }), false);
  assert.equal(isSourceCookieJarEnabled(null), false);

  const url = "https://c04-disabled.test/login";
  setCookieFromResponse(url, "session=fromDisabledSource; Path=/", {
    allowWrite: false,
  });
  assert.equal(cookieHeaderForUrl(url), "");
  assert.equal(getCookieKey(url, "session"), null);

  // 同域的另一个书源（启用 CookieJar）只看到自己的登录态
  setCookieFromResponse(url, "own=fromEnabledSource; Path=/");
  assert.equal(cookieHeaderForUrl(url), "own=fromEnabledSource");
  assert.equal(getCookieKey(url, "session"), null);

  // 不传选项时保持既有调用方行为
  setCookieFromResponse(url, "legacy=kept; Path=/");
  assert.match(cookieHeaderForUrl(url), /legacy=kept/);
});

test("网络层 saveCookieJar 开关贯通到真实响应 Set-Cookie 写入", async () => {
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/login")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "netsid=netvalue; Path=/",
      });
      res.end("<html>ok</html>");
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    // 关闭写入：响应里的 Set-Cookie 不得进入 CookieJar
    const off = await fetchViaChromiumNet({
      url: `${base}/login?source=disabled`,
      saveCookieJar: false,
      timeoutMs: 5000,
    });
    assert.equal(off.statusCode, 200);
    assert.equal(getCookieKey(base + "/login", "netsid"), null);

    // 打开写入：默认行为不变
    const on = await fetchViaChromiumNet({
      url: `${base}/login?source=enabled`,
      saveCookieJar: true,
      timeoutMs: 5000,
    });
    assert.equal(on.statusCode, 200);
    assert.equal(getCookieKey(base + "/login", "netsid"), "netvalue");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
