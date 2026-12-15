import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "vite";

const bundle = await build({
  configFile: false, logLevel: "error",
  plugins: [{
    name: "discovery-fixture", enforce: "pre",
    resolveId(id) {
      if (id === "./runtime") return id;
      if (id === "@shared/fanqie/types") return this.resolve("/src/shared/fanqie/types.ts");
    },
    load(id) {
      if (id === "./runtime") return 'export const ensureFanqieRuntime = () => "http://localhost", fanqieRuntimeStatus = () => ({})';
    },
  }],
  build: { ssr: true, write: false, minify: false, target: "node22",
    rollupOptions: { input: "src/main/fanqie/service.ts" } },
});
const api = await import("data:text/javascript;base64," + Buffer.from(bundle.output[0].code).toString("base64"));
const book = { book_name: "小说", book_id: "7123456789012345678", genre: "0", type: "0" };
const card = { book_data: [book] };
const query = { id: "123", algo: 100, category: 37, offset: 30 };

test("小说首页提取真实目录字段，过滤媒体、无效 ID 和重复卡片", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { tab_item: [{
    tab_type: 2, cell_data: [
      { show_type: 511, cell_id_str: "123", rank_with_category_data: {
        rank_algo_list: [{ rank_name: "完本榜", rank_algo: 100 }, ...["短剧榜", "听书榜", "漫剧榜"].map((rank_name, i) => ({ rank_name, rank_algo: i }))],
        sub_info_list: [{ info_name: "全部", info_id: 0 }],
      } },
      { show_type: 384, cell_data: [{ show_type: 385, cell_data: [
        card, card, { book_data: [{ ...book, genre: "99", book_id: "2" }] },
        { book_data: [{ ...book, book_id: "" }] }, { video_data: [book] },
      ] }] },
    ],
  }] } }));
  const home = await api.discoverFanqie();
  assert.deepEqual(home.boards, [{ name: "完本榜", value: 100 }]);
  assert.equal(home.categories[0].value, 0);
  assert.equal(home.books.length, 1);
  assert.equal(home.books[0].bookUrl, "fanqie://book/" + book.book_id);
  assert.equal(home.books[0].id, "fanqie:" + book.book_id);
});

test("榜单支持分组与直接书卡，保留原始排名，阻止游标回退", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get("rank_sub_info_id"), "37");
    assert.equal(params.get("algo_type"), "100");
    const offset = Number(params.get("offset"));
    return Response.json({ data: { has_more: true, next_offset: 50,
      cell_view: { cell_data: offset === 30 ? [{ cell_data: [card] }] : [card] } } });
  });
  const page = await api.listFanqieRank(query);
  assert.equal(page.entries[0].position, 31);
  assert.equal(page.entries[0].book.id, "fanqie:" + book.book_id);
  assert.equal(page.next, 50);
  assert.equal((await api.listFanqieRank({ ...query, offset: page.next })).next, null);
});

test("区分榜单空态、请求失败和非法参数", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { cell_view: { cell_data: [] } } }));
  assert.deepEqual(await api.listFanqieRank(query), { entries: [], next: null });
  await assert.rejects(api.listFanqieRank({ ...query, id: "../" }), /榜单参数无效/);
  await assert.rejects(api.discoverFanqie(), /格式异常/);
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 503 }));
  await assert.rejects(api.listFanqieRank(query), /503/);
});

test("首页按外层游标传递会话，内层批次固定为 12，重复游标停止", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    const params = new URL(url).searchParams;
    const offset = Number(params.get("offset"));
    assert.equal(params.get("session_id"), offset ? "fixture" : null);
    return Response.json({ data: { tab_item: [{ tab_type: 2, next_offset: 2, session_id: "fixture",
      cell_data: [{ show_type: 384, cell_data: [{ show_type: 385, next_offset: 12,
        cell_data: [{ book_data: [book, { ...book, book_id: "123" }] }] }] }] }] } });
  });
  const first = await api.discoverFanqie();
  assert.equal(first.books.length, 2);
  assert.deepEqual(first.next, { offset: 2, session: "fixture" });
  assert.equal((await api.discoverFanqie(first.next)).next, null);
});
