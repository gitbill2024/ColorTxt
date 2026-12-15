<script setup lang="ts">
import { computed, nextTick, reactive, ref, onMounted, onUnmounted } from "vue";
import type { SearchBookItem } from "@shared/bookSource/types";
import type { FanqieDiscovery, FanqieRankPage } from "@shared/fanqie/types";

const emit = defineEmits<{ "open-book": [book: SearchBookItem] }>();
const home = ref<FanqieDiscovery>();
const error = ref(false);
const selected = ref<number | null>(null);
const category = ref(0);
const viewport = ref<HTMLElement>();
let homeTop = 0;
type Board = FanqieRankPage & { busy: boolean; failed: boolean; top: number };
const pages = reactive(new Map<string, Board>());
const key = (algo: number, filter: number) => algo + "/" + filter;
const current = computed(() => selected.value === null ? undefined : pages.get(key(selected.value, category.value)));

const loading = ref(false);
const footer = ref<HTMLElement>();
let observer: IntersectionObserver | undefined;
let disposed = false;

async function loadHome() {
  if (loading.value || home.value?.next === null || selected.value !== null) return;
  loading.value = true;
  error.value = false;
  try {
    // 小批次或重复页可继续补齐一屏，限制单次自动补页次数。
    for (let attempt = 0; attempt < 5; attempt++) {
      const cursor = home.value?.next;
      const result = await window.colorTxt.fanqieHome(cursor ? { ...cursor } : undefined);
      if (disposed) return;
      if (!home.value) home.value = result;
      else {
        const seen = new Set(home.value.books.map(book => book.id));
        home.value.books.push(...result.books.filter(book => !seen.has(book.id)));
        home.value.next = result.next;
      }
      await nextTick();
      const el = viewport.value;
      if (!result.next || !el || selected.value !== null || !el.clientHeight ||
          el.scrollHeight > el.scrollTop + el.clientHeight + 180) break;
    }
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting && !error.value) void loadHome();
  }, { root: viewport.value, rootMargin: "0px 0px 160px" });
  if (footer.value) observer.observe(footer.value);
  void loadHome();
});
onUnmounted(() => {
  disposed = true;
  observer?.disconnect();
});

async function load(algo: number, filter: number) {
  if (!home.value) return;
  const id = key(algo, filter);
  if (!pages.has(id)) pages.set(id, { entries: [], next: 0, busy: false, failed: false, top: 0 });
  // 响应只写回发起请求的榜单和分类，即使当前选择已经改变。
  const page = pages.get(id)!;
  if (page.busy || page.next === null) return;
  page.busy = true;
  page.failed = false;
  const offset = page.next;
  try {
    const result = await window.colorTxt.fanqieRank({ id: home.value.id, algo, category: filter, offset });
    const seen = new Set(page.entries.map(e => e.book.id));
    for (const entry of result.entries) {
      if (seen.has(entry.book.id)) continue;
      seen.add(entry.book.id);
      page.entries.push(entry);
    }
    page.next = result.next !== null && result.next > offset ? result.next : null;
  } catch {
    page.failed = true;
  } finally {
    page.busy = false;
  }
}

async function select(algo: number | null, filter = 0) {
  const top = viewport.value?.scrollTop ?? 0;
  if (current.value) current.value.top = top;
  else homeTop = top;
  selected.value = algo;
  category.value = filter;
  if (algo !== null && !pages.has(key(algo, filter))) void load(algo, filter);
  await nextTick();
  if (viewport.value) viewport.value.scrollTop = current.value?.top ?? homeTop;
}

const title = computed(() => home.value?.boards.find(board => board.value === selected.value)?.name);
const count = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
function words(value?: string) {
  if (!value || !/^\d+$/.test(value)) return value;
  return Number(value) >= 10000 ? count.format(Number(value) / 10000) + " 万字" : value + " 字";
}
const books = computed(() => current.value?.entries ?? home.value?.books.map(book => ({ book, position: 0 })) ?? []);
</script>

<template>
  <section ref="viewport" class="fq-discover" aria-label="番茄发现">
    <template v-if="home">
      <header v-if="current">
        <button @click="select(null)">‹ 返回发现</button>
        <h2>{{ title }}</h2>
      </header>
      <nav v-if="home.boards.length" aria-label="小说榜单" class="boards">
        <button v-for="board in home.boards" :key="board.value"
          :aria-pressed="selected === board.value" @click="select(board.value)">{{ board.name }}</button>
      </nav>
      <h2 v-if="selected === null">小说推荐</h2>
      <nav v-else-if="home.categories.length" aria-label="榜单分类" class="filters">
        <button v-for="item in home.categories" :key="item.value"
          :aria-pressed="category === item.value" @click="select(selected, item.value)">{{ item.name }}</button>
      </nav>
      <div class="books" :class="{ full: current }">
        <button v-for="{ book, position } in books" :key="book.id" class="card" @click="emit('open-book', book)">
          <span class="cover">
            <img v-if="book.coverUrl" loading="lazy" :src="book.coverUrl" alt=""
              @error="($event.target as HTMLImageElement).hidden = true" />
            <b v-if="position" :data-rank="position">{{ position }}</b>
          </span>
          <span class="info"><strong>{{ book.name }}</strong>
            <small>{{ [book.author, book.kind, words(book.wordCount)].filter(Boolean).join(" · ") }}</small>
            <span class="intro">{{ book.intro }}</span>
          </span>
        </button>
      </div>
      <div v-if="current && selected !== null" class="notice" role="status">
        <template v-if="current.busy">加载中…</template>
        <button v-else-if="current.next !== null" @click="load(selected, category)">
          {{ current.failed ? "加载失败，重试" : "加载更多" }}
        </button>
        <template v-else>{{ books.length ? "已显示全部" : "暂无上榜小说" }}</template>
      </div>
    </template>
    <div v-show="!current" ref="footer" class="notice" role="status">
      <button v-if="error" @click="loadHome">推荐加载失败，点击重试</button>
      <template v-else-if="loading">正在加载推荐小说…</template>
      <button v-else-if="home?.next" @click="loadHome">加载更多</button>
      <template v-else>{{ books.length ? "已显示全部" : "暂无推荐小说" }}</template>
    </div>
  </section>
</template>

<style scoped>
.fq-discover {
  flex: 1; min-height: 0; overflow: auto; padding: 16px 20px 0; container-type: inline-size;
  --tint: color-mix(in srgb, var(--accent) 11%, transparent);
}
header, nav, .card { display: flex; align-items: center; gap: 12px; }
header { margin-bottom: 14px; }
h2 { margin: 18px 0 10px; font-size: 17px; }
header h2 { margin: 0; padding-left: 14px; border-left: 1px solid var(--border); }
button { cursor: pointer; border: none; font: inherit; color: inherit; background: transparent; padding: 0; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
header button, .notice button { color: var(--accent); font-size: 14px; }
nav { flex-wrap: wrap; gap: 6px 10px; }
nav button { border-radius: 8px; padding: 7px 16px; font-size: 14px; }
.boards button { background: color-mix(in srgb, currentColor 6%, transparent); font-weight: 600; }
.filters { margin: 12px 0 6px; padding: 12px 0; border-block: 1px solid var(--border); gap: 3px; }
.filters button { padding: 5px 10px; font-size: 13px; color: var(--muted); border-radius: 20px; }
nav button:hover, nav button[aria-pressed=true] { color: var(--accent); background: var(--tint); }
.boards button[aria-pressed=true] { box-shadow: inset 0 -2px var(--accent); }
.books { display: grid; gap: 10px 16px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); }
.card { min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: 10px; text-align: left; }
.full { gap: 0 24px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 375px), 1fr)); }
.full .card { padding: 16px 8px; border: none; border-bottom: 1px solid var(--border); border-radius: 0; }
.card:hover { background: var(--tint); }
.card:hover strong { color: var(--accent); }
.cover { position: relative; flex: none; width: 70px; height: 96px; background: var(--border); border-radius: 5px; }
img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
b { position: absolute; top: -4px; left: -4px; padding: 2px 5px; min-width: 15px; text-align: center;
  font-size: 13px; color: white; background: #53657a; border-radius: 5px 5px 8px 5px; }
b[data-rank="1"] { background: #ca482a; }
b[data-rank="2"] { background: #b86716; }
b[data-rank="3"] { background: #966342; }
.info, strong, small { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
strong { font-size: 16px; }
small, .intro, .notice { color: var(--muted); font-size: 13px; }
small { margin: 6px 0; }
.intro { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; line-height: 1.6; overflow: hidden; }
.notice { text-align: center; padding: 18px; }
</style>
