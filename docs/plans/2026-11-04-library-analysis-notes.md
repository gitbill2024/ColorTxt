# 文件与书架整合：现状和迁移分析

日期：2026-11-04。只读分析当前工作区；本文件是设计输入，未修改业务实现。

## 1. 实际职责与存储

| 职责 | 当前实现 | 实际数据 |
|---|---|---|
| 本地文件清单 | `src/renderer/src/services/fileListService.ts`：`TxtFileItem`、`mergeTxtFileLists`；`components/FileListPanel.vue` | `path/name/size/addedAt/category`；没有书架成员关系 |
| 文件列表保存 | `constants/appUi.ts`、`stores/cacheStore.ts` 的 `loadTxtFileListSnapshot/persistTxtFileListSnapshot` | localStorage `colorTxt.file.list` |
| 本地阅读元数据 | `stores/fileMetaStore.ts`、`composables/useAppPersistence.ts` | localStorage `colorTxt.file.meta`：进度、Monaco 视图、物理行、书签、划线笔记、词组、角色等，按文件路径保存 |
| 主窗口阅读恢复 | `composables/useAppPersistence.ts`、`stores/cacheStore.ts` | `colorTxt.session` 的 `currentFile` 等，目前面向本地路径 |
| 在线书架 | `bookSource/findBookBookshelf.ts` 的 `BookshelfBook`、`loadFindBookBookshelf/saveFindBookBookshelf` | localStorage `colortxt:findBookBookshelf`；`Book` 加章节目录、阅读章节、更新开关和分类 |
| 在线书架身份 | `bookshelfBookKey(bookUrl, origin)` | `origin.trim() + NUL + bookUrl.trim()`，不是书名 |
| 在线书架反应式层 | `bookSource/composables/useFindBookBookshelf.ts` | `add/remove/toggle/setCategory/setCategories/updateReadProgress`，同窗口 ref 和跨窗口 storage 事件 |
| 文件分类目录 | `constants/fileCategories.ts`、`App.vue`、`useFileListCategorySort.ts` | 每项一个 `category`；目录在 `colorTxt.ui.settings.fileCategoryCatalog` |
| 在线书架分类目录 | `bookSource/findBookshelfCategory.ts` | `colortxt:findBookBookshelfCategoryCatalog`，当前书源和番茄共用一套；筛选键 `colortxt:findBookBookshelfCategory` |
| 下载到文件清单 | `bookSource/services/findBookDownloadToFileList.ts` 的 `addFindBookDownloadToMainFileList` | 下载生成的本地文件添加到文件清单，按需复制分类；当前不保存它与原在线书籍的关联 |

结论：把两个列表放在同一窗口不会自动得到统一书架。当前没有“本地文件已加入书架”的独立持久关系，不能把所有导入文件自动迁成书架书籍。番茄已由固定 `origin=fanqie://novel` 标识，可从在线书架派生“番茄”分组，其余在线源派生“书源”。

## 2. 建议的产品概念

- **文件**是可打开的本地资源池，支持路径树、导入、筛选、编码、改名、替换路径；打开阅读不等于加入书架。已入架显示可点击的书架标记。
- **书架**是用户显式收藏的阅读清单，来源维度固定为“本地 / 书源 / 番茄”；“全部”可作为汇总视图。记录引用资源，不复制正文。
- **分类**是用户的整理维度，按上述三种来源分别保存分类目录和筛选。现有单分类加颜色足以满足当前需求；不要在这一轮自动扩展为多标签系统。
- **阅读状态**（未读 / 在读 / 已读）和 **缓存状态**（未缓存 / 部分 / 全部）应独立于分类；不把“在读”与“都市”等类型挤在同一个筛选器里。
- **从书架移除、从文件清单移除、删除磁盘文件、清除章节缓存、清除阅读记录**必须是不同动作。默认移除书架只移除收藏关系，正文和笔记保持可恢复。

## 3. 最小改动的落地方案

先建立统一视图和一层薄的资源映射，继续读写现有文件元数据和在线书架。新增本地书架成员引用是必要的新职责，因为把 `shelvedAt` 写进 `TxtFileItem` 会导致从文件清单移除时连书架关系一起丢失，而扩展 `BookshelfBook = Book` 又会给本地路径伪造无意义的在线字段。

设计上可使用 `LibraryEntry` 判别联合：本地引用包含稳定 `id`、当前 `filePath`、`shelvedAt`、分类；在线引用保留 `origin + bookUrl`，不改现有缓存定位。第一阶段只保存新增的本地书架成员和按来源分类的增量信息；不先把所有旧数据重写为新数据库。

“已入书架”使用路径规范化的查找表判断，避免 8050 个文件逐项扫描书架。书架来源类型是固有字段；当前文件是否仍在清单中是另外一项状态。

文件移动 / 改名跟随现有 `App.vue` 的 `onRenameFilePath/onReplaceFilePath` 重映射本地书架引用。文件丢失时保留书架条目，显示“文件待定位”并提供“重新定位文件”；不可把原笔记删掉。

## 4. 迁移风险与约束

1. `fileMetaStore.findFileMetaRecord` 当前先精确路径，再按文件名回退。两个不同目录同名书不能仅按名字合并；统一书架身份需显式稳定 ID，遇到同名资源只提示关联候选。
2. 在线进度目前是 `lastReadChapterIndex/lastReadChapterTitle/lastReadAt`，目录数组约定“最新章在前”。后续统一阅读恢复应优先保存章节 URL/ID，旧下标迁移只作为一次性定位依据，目录更新不能使进度跳章。
3. `addToFindBookBookshelf` 会删旧同键项后重建记录；后续新分类/阅读状态等字段必须在已入架时保留，不能因重复加入清空。
4. 在线书籍下载为 TXT 后，目前没有原书关联信息。建议下载完成时提供“关联为本地副本”；不同来源版本只显式关联，不凭书名作者静默去重。该关联是第二步能力，不阻塞首版书架整合。
5. 原文件分类与书架分类意义独立。迁移时保留文件分类；“加入本地书架”可将文件分类作为默认建议，后续两边修改互不强制同步。源/番茄旧分类可分别复制同一旧目录作为初始目录，随后独立管理。
6. localStorage 有容量上限，在线书架保存完整目录且保存函数吞 quota 错误；大书架必须检查保存成功并反馈失败。统一 UI 不应进一步把正文塞入 localStorage。

## 5. 同步兼容

- `utils/webDavMainSync.ts`：`Main/settings.json`、`Main/replaceRules.json`，本地阅读数据另有书包流程。
- `utils/webDavFindBookSync.ts`：`FindBook/bookshelf/*.json` 一书一文件增量同步；目录 `FindBook/bookshelfCategory.json`、排序 `FindBook/bookshelfSort.json`，书源与设置也独立同步。
- 不能因 UI 合并就改远端目录或删除旧记录。先保留旧路径读写、在新数据加 schemaVersion；新本地书架引用不能自动上传 Windows 绝对路径到另一台机器并假定可用，需“未定位/关联本地文件”状态。
- 统一来源分类目录要兼容旧的单目录 JSON；保持回退读取，迁移成功后记录版本。同步之前先导出旧键快照，验证重新载入后再启用新界面。

## 6. 分阶段验收

1. **只读投影与备份**：列出旧文件/元数据/在线书架条数，派生来源分组，快照可恢复；不改变旧读写入口。
2. **本地显式入架**：文件列表可加入 / 移出书架，已入架标记准确；从文件列表移除不会移出书架；同名不同路径不合并。
3. **统一书架与分类**：本地 / 书源 / 番茄分页列表复用既有卡片；每类独立分类，批量改类、排序、过滤可保存；旧在线书架与禁用更新偏好不丢失。
4. **恢复和位置重定位**：以用户已确认的“继续上次阅读”为启动行为，支持三来源；本地文件丢失和在线源失效均可恢复到明确状态。
5. **在线存储和同步兼容**：重复入架、目录更新、下载本地副本、主窗口与旧窗口并存、同步冲突均不丢进度与分类。

验证按项目约定使用类型检查和人工场景，不引入新的测试框架。上述设计还需与统一阅读器、标记锚点方案一起确定，然后再实施。
