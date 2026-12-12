import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "vite";

// 只打包真实合并函数。其余导出依赖浏览器中的 Monaco，不在 Node 中加载。
const [bundle] = await build({
  configFile: false,
  logLevel: "error",
  plugins: [{
    name: "file-meta-test",
    resolveId(id) { if (id === "test-entry") return id; },
    load(id) {
      if (id === "test-entry") return 'export { mergeFileMetaRecords } from "/src/renderer/src/stores/fileMetaStore.ts";';
    },
  }],
  build: {
    write: false, minify: false, target: "esnext",
    lib: { entry: "test-entry", formats: ["es"] },
    rollupOptions: {
      input: "test-entry",
      external: id => id.startsWith("../utils/") || id.startsWith("@shared/"),
      treeshake: { moduleSideEffects: false },
    },
  },
});
const { mergeFileMetaRecords } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.output[0].code).toString("base64")
);

const local = {
  path: "D:/A/book.txt", fileName: "book.txt", updatedAt: 1,
  progress: 55, viewportTopPhysicalLine: 88, editorViewState: { scrollTop: 880 }, bookmarks: [],
};
const remote = {
  ...local, updatedAt: 2, progress: 20, viewportTopPhysicalLine: 30, editorViewState: { scrollTop: 300 },
  bookmarks: [{ line: 32, title: "新书签" }],
};

test("合并时保留本窗口已同步的位置和另一窗口较新的书签", () => {
  const [result] = mergeFileMetaRecords([local], [remote], { preferLocalReadingPath: local.path });
  assert.deepEqual(result, { ...remote, progress: 55, viewportTopPhysicalLine: 88, editorViewState: local.editorViewState });
});

test("同步磁盘删除时不恢复旧书，不污染另一个目录的同名书", () => {
  const other = { ...remote, path: "D:/B/book.txt" };
  const result = mergeFileMetaRecords([local], [other], {
    reloadFromDisk: true, preferLocalReadingPath: local.path,
  });
  assert.deepEqual(result, [other]);
});

test("尚未恢复阅读位置时同步磁盘中的完整记录", () => {
  const result = mergeFileMetaRecords([{ ...local, updatedAt: 3 }], [remote], {
    reloadFromDisk: true, preferLocalReadingPath: null,
  });
  assert.deepEqual(result, [remote]);
});
