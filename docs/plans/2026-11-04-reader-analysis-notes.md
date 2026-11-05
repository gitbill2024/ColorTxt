# 统一阅读工作台：阅读器与标注现状分析

分析日期：2026-11-04。仅静态阅读当前工作区源码；本记录未修改业务文件，未运行桌面 UI。

## 1. 两套界面的实际复用与差异

| 职责 | 主界面 | 找书阅读器 | 集成判断 |
|---|---|---|---|
| 阅读表面 | `src/renderer/src/components/ReaderMain.vue` | 同一个 `ReaderMain.vue` | 已复用 Monaco、选区工具、展示、高亮绘制等底层能力，不需重写阅读器 |
| 窗口/视图编排 | `src/renderer/src/App.vue` | `src/renderer/src/bookSource/components/FindBookReaderPanel.vue` 的全屏 `AppModal` | 分裂主要在壳、状态编排和内容会话 |
| 顶栏 | `components/AppHeader.vue` | `bookSource/components/FindBookReaderHeader.vue` | 两者已复用 `HeaderFontToolbar.vue`、`HeaderFormatToolbar.vue`，但仍有重复的能力和事件编排 |
| 内容 | `composables/useTxtStreamPipeline.ts`，单个本地文件的物理行与展示映射 | `bookSource/composables/useFindBookChapterSession.ts`，单章缓存/网络正文与切章 | 应保留两个内容加载入口，输出统一阅读会话，而非强行把在线书拼为全文文件 |
| 目录 | `components/ChapterListPanel.vue`，从本地文本识别、按 `Chapter.lineNumber` 跳转 | `bookSource/components/FindBookReaderChapterSidebar.vue`，按 `BookChapter.url` 加载 | 共享目录外观与操作规范，跳转仍由各内容入口执行 |
| 书签/划线/笔记 | file meta + `useAppBookmarkPins.ts` / `useAppReaderAnnotations.ts` | 未接入；在线组件明确禁用选区标注 | 需要补足身份、锚点与存储边界，不能只打开按钮 |

**关于“在线没有目录”的纠正：** 当前 `FindBookReaderPanel.vue` 约 2390–2480 行已渲染完整目录侧栏，支持刷新、缓存、顺序和定位当前章。`showSidebar` 来自 `useFindBookSettings`，`applySidebarOpenPolicy()` 恢复偏好，单章时临时收起，`onToggleSidebar()` 可切换。用户感受暴露的是入口可发现性与两套界面习惯不一致；新设计应让“目录”成为统一阅读器左侧常驻入口，收起后也有明确可见的恢复按钮。

## 2. 本地标注的现有模型

`src/renderer/src/stores/fileMetaStore.ts`：

- `FileMetaRecord` 按 `path` / `fileName` 关联文件，含 `editorViewState`、`viewportTopPhysicalLine`、`bookmarks`、`readerAnnotations`、`highlightWordsByIndex` 等。
- `FileBookmarkItem` 当前是单文件物理行 `line` 加备注与时间。
- `ReaderAnnotationRecord` 是 `startPhysicalLine/startColumn/endPhysicalLine/endColumn`，保存原文快照 `text`、展示快照 `displayText`、划线颜色/类型、笔记内容与 `stale`。
- `useAppReaderAnnotations.ts` 从 `currentFile` 查询文件元信息，复用 `readerAnnotations.ts` 的物理行列映射、展示引文、分章列表、导入导出与失效检查。
- `readerAnnotations.ts::validateAnnotationAgainstPhysicalSource` 校验指定原文区间是否仍与快照一致；现有局部重定位主要服务旧展示列向物理列迁移，并非完整章节变更后模糊定位系统。
- `useReaderAnnotations.ts` 控制选区工具和 Monaco 标注绘制，`canUseSelectionAnnotationTools()` 目前要求存在 `readerFilePath`。

`App.vue` 向 `ReaderMain` 传入了 `reader-annotations`、`reader-file-path`、物理/展示映射、原文访问函数和 CRUD 事件。在线 `FindBookReaderPanel.vue` 没有这些绑定，并显式设置 `show-selection-annotation-tools="false"`，这就是目前不能在在线书籍划线写笔记的直接原因。

应区分两类现成功能：`highlightWordsByIndex` 是按词组全书着色；`ReaderAnnotationRecord` 是某个选区上的划线/笔记。统一设计里可以同处“标记”，但数据与编辑操作仍不同。

## 3. 在线内容与缓存的真实流程

1. `FindBookReaderPanel.vue` 使用 `useFindBookChapterSession`，输入书籍、来源、章节 URL 和目录。
2. `useFindBookChapterSession::loadChapterAtDisplayIndex` 经 `useBookSourceChapterContent` 调用主进程获取正文。
3. `src/main/bookSource/engine/getChapterContentWithCache.ts` 优先读取章节缓存，miss 才调用普通书源或番茄接口；正文与整书下载共用这一机制。
4. `chapterCache.ts` 的书目录由“书名前 9 字 + bookUrl 哈希”构成，单章文件由 `chapterUrl` 哈希命名，内容为 UTF-8 `.nb` 文本。缓存按章存在，并不保证整书已经下载。
5. IPC 返回缓存/网络原文后，`renderChapterText` 剥离重复标题、应用文本替换、简繁/全半角转换，再做空行压缩与缩进映射，最终用 `ReaderMain.setFullText` 写入当前一章。
6. `lastReaderPhysicalLines` 的当前含义是“文本替换与转换后的管线物理行”，并非 `.nb` 缓存原文；切章后行号从头开始。

所以“已经缓存成文字”足以支持标记笔记，但不能直接套用本地整本书的全局行号：同一物理行号会出现在每章；目录会新增或重排；文本替换可能增删行或改变长度；刷新缓存也可能改变内容。缓存路径还会随书名变化，不能作为长期书籍身份。

## 4. 建议的统一身份和锚点（待主设计确认）

推荐先保留本地现有数据，在线标注增加章节作用域，以少量共享类型和适配方法支撑统一 UI；不要把在线 URL 伪装成磁盘文件路径，也不要先重建所有存储。

逻辑书籍引用可采用判别联合：

```ts
type ReadingBookRef =
  | { kind: 'local'; libraryId: string; filePath: string }
  | { kind: 'source'; libraryId: string; origin: string; bookUrl: string }
  | { kind: 'fanqie'; libraryId: string; bookId: string; bookUrl: string };
```

在线现有 `bookshelfBookKey(origin, bookUrl)` 可继续做唯一性依据；番茄的 `fanqie://book/<bookId>` 和 `fanqie://chapter/<itemId>` 保持原样。不要以书名或目录数组下标作主键。`libraryId` 的确切持久化位置应与统一书架方案共同决定，避免为了读者 UI 多建一个重复书库。

在线标注最少增加：

```ts
type ChapterAnnotationScope = {
  bookKey: string;
  chapterKey: string;       // chapter URL / itemId，不是 index
  chapterTitle: string;     // 展示和失效兜底
  contentFingerprint: string;
};
```

范围仍复用 `ReaderAnnotationRecord` 的行列和选区快照，但绑定在章内原文上。补充引文前后各一小段上下文，供正文刷新后的唯一匹配重定位；若匹配不唯一就展示“原文已变化，待重新定位”，保留笔记内容，不静默绑定到相似段落。

建议规范化原文层为“接口解析完成的纯文本正文 + 统一换行”，在展示替换之前计算锚点与指纹。原文 → 替换 → 简繁/宽度转换 → 空行压缩/缩进 → 展示的区间映射必须明确：现有简单行映射不足以覆盖任意 `@js` 增删改写。首版可允许能精确回映的选区建立标注；无法精确映射时以明确的展示版本锚点保存并标记其依赖，不能假装它是原文坐标。

现有本地标注坐标与 JSON 导入/导出保持兼容；不要在首次统一 UI 时全量迁移本地旧记录。后续若采用新的统一格式，应带 `schemaVersion` 和来源作用域，先备份、可重入迁移，再升级同步/书包格式。

## 5. 阅读进度与恢复缺口

本地 `FileMetaRecord` 已保存视图状态与原文首行。在线 `findBookBookshelf.ts` 的 `lastReadChapterIndex/lastReadChapterTitle/lastReadAt` 只保存章节，不保存章节内精确位置；在线 `useFindBookChapterSession` 切章默认滚至章首或章尾。

用户选择“启动继续上次阅读”后，统一最近阅读记录至少需持有书籍引用、稳定章节键（在线）与章内原文/展示恢复锚点。旧在线记录只有 index 时，可利用已有标题和目录做首次解析，成功后记 URL；不能在目录倒序或插章后继续信任旧 index。内容未缓存且离线时应保留阅读任务，明确展示“该章未缓存”，提供已缓存章节入口。

## 6. 最小实施顺序与验收

1. 先统一工作台导航、目录与阅读壳；本地流式会话和在线单章会话保留各自加载流程，退出旧窗口前保证进度已写入。目录点击不经详情页，详情为可选信息面板。
2. 提取顶栏共用职责，继续复用 `HeaderFontToolbar`、`HeaderFormatToolbar`，来源专用的刷新、登录、离线缓存、编辑书源放书籍菜单。不同来源的不可用操作只在有意义的位置显隐。
3. 定义统一恢复锚点与章节元信息，先完成在线恢复、缓存状态、刷新和切章正确性，再接标注。
4. 在线标注建立章内身份与存储后，接 `ReaderMain` 的标注 props/CRUD；复用 `AnnotationListPanel.vue`、`ReaderNoteInputPanel.vue`、`useReaderAnnotations.ts` 和装饰层。清除缓存只删缓存，不能删除用户标注；移出书架默认保留阅读记录和笔记。
5. 接全书标注列表：按章分组，点击先载入目标章再定位选区；某章未缓存时允许联网重载，失败保留列表引文与重试。导入导出、WebDAV 与书包需显式支持在线作用域之后，才能宣称在线笔记可同步。

必要手工验收：三种来源打开/切章/目录定位；滚动和换字号后恢复；空行压缩、缩进、文本替换和简繁转换前后标注位置；刷新正文、重复引文、重排目录、缓存清理、断网重开；跨章笔记跳转；旧本地书签/标注/书包导入保持可用。项目约定下验证使用 `npm run typecheck` 与手工场景，不新增 ColorTxt 测试框架。
