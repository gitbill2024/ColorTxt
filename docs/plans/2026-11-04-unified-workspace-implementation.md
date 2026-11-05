# ColorTxt 统一阅读工作台 Implementation Plan

> 2026-11-04 设计与实施计划；目标平台 Windows。对应[可交互原型](../designs/2026-11-04-unified-workspace/index.html)与[设计说明](../designs/2026-11-04-unified-workspace/README.md)。本文件记录实施进度与待完成边界。

**Goal:** 在一个主窗口里管理文件、书架、书源与番茄，保持继续阅读、目录、标记、笔记和下载的统一体验，并保留既有数据与阅读能力。

**Architecture:** 先统一导航和显示层，随后把本地全文与在线逐章加载封装成同一个阅读会话接口。沿用现有持久化和书源/番茄适配层，新增本地入架关系及在线原文锚点；数据迁移分版本、可预览、可回退。

**Tech Stack:** Electron、Vue 3、Monaco、现有文件与在线书架存储、WebDAV、fqapp Rust 核心。遵循项目 AGENTS.md：最小改动、保护工作区未提交改动，ColorTxt 以 `npm run typecheck` 和手动验证为主，不引入测试框架。日常 ColorTxt 开发只使用预编译核心；变更核心才需要 Rust。

---

## 当前分支进度

工作分支：`codex/unified-reading-workspace`（从此前番茄核心工作分支的当前工作区状态创建，原有未提交改动仍保留）。

- 根据用户实测反馈调整：取消顶部导航行；主入口归入左侧活动栏，顺序为书架、目录（阅读时显示）、文件、找书、发现、番茄、搜索、书签、高亮词、笔记、AI 助手、角色卡。继续阅读仍是启动状态，不增加阅读按钮。
- 文件列表支持右键单本加入书架、编辑模式多选加入书架，以及列表/树状视图的已入架标记。本地入架关系复用文件清单的可选 inBookshelf 字段，旧文件不自动入架，重复导入保留关系。
- 书架右上角使用现有 AppCustomSelect 切换全部来源、本地、书源、番茄；本地书点击打开原阅读器，移出书架只修改入架关系，保留文件和阅读数据。本地卡片沿用文件分类。
- 在线阅读在主窗口内容区内嵌显示，保留左侧活动栏；目录按钮控制在线目录，搜索按钮控制在线正文搜索。在线书签、高亮词、笔记、AI 助手及角色卡尚未完成接入，当前明确提示并避免错误操作上一本本地书的数据。
- 仍待实现：统一在线标记/笔记与原文锚点、在线 AI 和角色卡会话、按来源独立分类与统一排序、番茄热搜/榜单/分类和作者作品页。番茄栏目当前保留已实现的搜索。
- 本轮校验使用 vue-tsc 和 Vue SFC 模板编译；尚未运行桌面交互验收。当前修改尚未生成新便携包，旧 release-unified 包不包含本轮变化。

---

## 1. 基线与用户决定

- 用户确认主窗口启动时默认**继续上次阅读**，并希望左侧随时进入书架。图中两套独立窗口只是当前状态；目标是统一主窗口，不是一次性重写两种内容加载方式。
- 现有主界面[App.vue](../../src/renderer/src/App.vue)、[ReaderSidebar.vue](../../src/renderer/src/components/ReaderSidebar.vue)、[FileListPanel.vue](../../src/renderer/src/components/FileListPanel.vue)、[ReaderMain.vue](../../src/renderer/src/components/ReaderMain.vue)负责本地阅读；[FindBookPanel.vue](../../src/renderer/src/bookSource/components/FindBookPanel.vue)、[FindBookReaderPanel.vue](../../src/renderer/src/bookSource/components/FindBookReaderPanel.vue)负责在线书架、搜索与阅读。在线阅读器其实已有[目录侧栏](../../src/renderer/src/bookSource/components/FindBookReaderChapterSidebar.vue)，入口需要更明显。
- 两套阅读器已共用 `ReaderMain.vue`、`HeaderFontToolbar.vue`、`HeaderFormatToolbar.vue`；重复主要在窗口外壳、会话编排、工具栏摆放、目录可见性和存储边界。
- 文件清单的 `colorTxt.file.list` 保存路径/名称/大小/加入时间/单分类；本地阅读信息另存 `colorTxt.file.meta`。[在线书架](../../src/renderer/src/bookSource/findBookBookshelf.ts)用 `colortxt:findBookBookshelf`，以 `origin + NUL + bookUrl` 区分同名书。`origin=fanqie://novel` 可识别番茄。当前没有本地文件与书架的独立成员关系。
- 文件与在线书架各自已有分类目录。书源与番茄原先共用在线分类；目标需要来源范围，并保留分类名称、颜色、用户编辑信息。阅读状态从分类中分开。
- 在线阅读只存章节下标、标题、时间，缺稳定章节键与章内位置。在线标记工具在 `FindBookReaderPanel.vue` 被显式设为 `show-selection-annotation-tools=false`；本地标注按文件路径与全文物理行列存储。在线按章载入且文字经过替换与简繁转换，不能直接套用本地行号。
- `findBookBookshelf.ts`、`fanqie`、`FindBookPanel.vue` 等已有未提交改动，本任务开始前重新检查 `git status` 和 diff；任何后续修改只调整本任务必要位置，保留用户及前序工作。

## 2. 页面职责与交互契约

| 主导航 | 职责 | 必须能到达 |
|---|---|---|
| 阅读 | 上次书籍、当前章节、目录/本书搜索/标记/笔记、排版/朗读/书签、章节导航 | 任一书卡、笔记和书签可回到正确书籍与章节；本地阅读不启动番茄核心 |
| 书架 | 用户明确加入的书籍；全部/本地/书源/番茄来源筛选；分类、阅读状态、排序、批量操作 | 入架、移出、改分类、继续阅读；同一本书不重复 |
| 文件 | 导入的本地目录和文件，位置、大小、失效状态、已入架标记 | 打开文件、加入/移出书架、重新定位、批量操作 |
| 书源 | 通用规则源的搜索、发现和书源管理 | 保留源选择、验证/登录、分页、卡片、详情、加入书架 |
| 番茄 | 匿名搜索与发现：热搜、联想、榜单、分类、作者/相关作品 | 保留 `fanqie://book/<id>` / chapter itemId 身份与分页游标 |
| 笔记 | 本地/书源/番茄跨书筛选，摘录、书签、笔记导出 | 准确回到原文；正文变化时保留原摘录供重新定位 |
| 下载 | 在线章节缓存状态与任务、停止/重试、缓存空间 | 已缓存章节离线可读；清缓存保留进度和笔记 |
| 设置 | 界面、排版、朗读、替换、代理、同步和核心状态 | 用户能看出全局与本书设置范围；番茄账号书架同步仍为可选后续能力 |

阅读与导航状态应保留：来源、稳定书籍键、章节 URL/itemId、章内锚点、已打开目录页、搜索词与分页。书源和番茄分别保存关键词、筛选、结果、滚动位置和请求序号；切换入口丢弃过期响应。打开详情不等于入架，加入书架不强制打开阅读器。

**既有阅读能力是硬性回归项：** 沿用项目现有按钮、图标组件、颜色变量与密度，不另造一套视觉规范；保留本地阅读中的角色立绘/角色卡、AI 阅读助手、高亮词列表与正文高亮、书签、标注笔记、朗读、搜索、替换和排版设置。整合导航时这些入口仍可达；在线书逐项接入时明确标出原生支持、暂不支持或降级原因，不得静默隐藏或删除现有入口。

## 3. 数据身份与迁移规则

1. **本地书籍身份：** 最小实现新增独立的本地入架引用，指向文件清单稳定条目。现有 8,050 个文件不自动全部入架。不能仅靠文件名自动合并；`fileMetaStore.findFileMetaRecord` 的按文件名回退只能辅助人工迁移。文件丢失保留书架项、进度、笔记，并给出重新定位流程。
2. **在线书籍身份：** 保留当前 `origin + NUL + bookUrl` 规则；番茄继续沿用 `fanqie://novel`、`fanqie://book/<bookId>`、`fanqie://chapter/<itemId>`。同键再次入架时复用原分类、进度和备注，避免重建对象覆盖用户数据。书源/番茄分别是一个来源范围，不因此复制书籍记录。
3. **分类：** 分类目录加 `scope=local|source|fanqie`。每书允许一个主分类，阅读状态单列；多标签只有明确需求和交互验收后再加。旧在线分类先映射到原 scope，并提供预览；同名分类不凭名称合并。
4. **阅读位置：** 在线新增稳定章节 URL/itemId 与章内位置，旧 `lastReadChapterIndex` 作为回退。目录更新时优先 ID，次用标题/邻近章节并提示差异，不能只按旧下标跳转。离线缓存命中优先，不为恢复本地书而启动 Rust。
5. **标记笔记：** 在线采用 `bookKey + chapterKey + 原文范围 + 引文及前后文 + contentFingerprint`。保存时从原始章节文本建立锚点，显示时经过替换/简繁转换映射到 Monaco 坐标；不能把渲染后行列写成原文位置。重取正文后若无法唯一匹配，保留笔记并标记“待定位”，不静默贴到错误段落。旧本地笔记维持现有格式，先增加适配而不批量重写。
6. **缓存与导出：** 清理章节缓存不删除书架、笔记和进度。在线导出 TXT 后目前只进本地文件清单，不自动与原在线书合并进度；后续“关联本地副本”需显式确认。
7. **同步：** 既有 WebDAV `Main/` 与 `FindBook/` 目录和分书增量语义先保持。新本地入架关系和在线笔记需版本号、远端兼容规则、冲突预览和可恢复备份；跨设备本地绝对路径显示为“待定位”。书架迁移/同步保存失败必须暴露错误，不把配额或冲突失败视为完成。

## 4. 分阶段实施

### S0 · 数据与视觉基线

**位置：** [App.vue](../../src/renderer/src/App.vue)、[FindBookPanel.vue](../../src/renderer/src/bookSource/components/FindBookPanel.vue)、[fileMetaStore.ts](../../src/renderer/src/stores/fileMetaStore.ts)、[findBookBookshelf.ts](../../src/renderer/src/bookSource/findBookBookshelf.ts)、两套 WebDAV 同步模块；设计原型和分析笔记。

- 在无写入方式下记录主窗口/找书窗打开入口、现有文件及书架数量、分类、进度、标注数据形态、现有同步路径，选真实样本形成回归清单。保留工作区已有改动。
- 校对原型在 1366×768 与 1920×1080 的阅读宽度、目录展开、双侧栏可达性、键盘与暗色；图中示例数据仅用于评审。
- 确定先启动默认继续上次阅读、主窗口关闭重开与显式新窗口的行为。给版本化迁移与失败回退定义数据快照。

**验收：** 现有样本可从原窗口读出，当前模型和用户改动有清单，迁移前后比较口径明确。

### S1 · 主窗口导航与统一书架视图

**拟改位置：** `src/renderer/src/App.vue`、`src/renderer/src/components/ReaderSidebar.vue`、`src/renderer/src/components/FileListPanel.vue`、`src/renderer/src/bookSource/components/FindBookPanel.vue`、`src/main/findBookLaunch.ts`、`src/main/windowFactory.ts`、`src/main/ipcHandlers.ts`。本地入架关系优先放在现有本地文件存储职责内；若旧存储无法清楚承担，再新增单个来源无关的书架视图适配文件并说明维护成本。

- 让现有找书入口路由到主窗口相应区域，先复用现有搜索、发现、详情、阅读组件；保留旧窗口作为迁移期间回退，待主窗口验收通过再移除默认弹窗路径。
- 文件页保留目录树与已有文件元数据，显示入架标记。明确“移出文件清单/移出书架/删除磁盘文件”的不同结果。
- 建统一书架视图，合并本地入架引用与在线旧书架投影；来源、分类、阅读状态分别筛选。分类目录按来源管理，复用现有颜色与编辑机制。明确保存错误、撤销和首次迁移预览。
- 从原书卡和笔记点击统一打开书籍入口，保留来源 ID、阅读位置和返回列表上下文；切换导航不重建正在阅读的会话。

**验收：** 本地 8,050 个已导入文件不会自动全部显示在书架；文件入架后立即可见且分类可改；旧在线书和分类可见，无重复，返回阅读位置正确；书源/番茄切换不会串搜索结果。

### S2 · 阅读壳、目录和章内位置

**拟改位置：** `src/renderer/src/App.vue`、`src/renderer/src/components/ReaderMain.vue`、`src/renderer/src/components/ReaderSidebar.vue`、`src/renderer/src/bookSource/components/FindBookReaderPanel.vue`、`src/renderer/src/bookSource/components/FindBookReaderChapterSidebar.vue`、`src/renderer/src/bookSource/composables/useFindBookChapterSession.ts`、`src/renderer/src/composables/useAppChapterNavigation.ts` 和在线书架进度保存职责文件。

- 统一顶部工具栏、左侧目录/本书搜索/标记/笔记入口与底部进度；复用既有 `ReaderMain`、字型与排版工具。保留本地全文流和在线逐章会话。目录切换、上一章/下一章、滚动进度和朗读针对当前书籍。
- 保存在线稳定章节键与章内恢复锚点，升级旧章节下标读取。正文缓存命中时离线恢复；未缓存且网络失败保留当前已读内容并提示重试。
- 本地及在线完整回归：TXT/Markdown、封面、替换规则、繁简转换、朗读、阅读宽度、快捷键、全屏、书签；再移除实际不再使用的重复工具栏。

**验收：** 三类书在同一个阅读区打开；任一本目录一键可见；关闭重开恢复书、章、章内位置；读本地书不启动番茄核心；离线章可读。角色立绘、AI 助手、高亮词、书签、标注、朗读、搜索和排版功能在整合前后均可达，原有图标与控件风格保持一致。

### S3 · 在线标记、笔记和统一摘录页

**拟改位置：** `src/renderer/src/bookSource/components/FindBookReaderPanel.vue`、`src/renderer/src/components/ReaderMain.vue`、`src/renderer/src/composables/useAppReaderAnnotations.ts`、`src/renderer/src/utils/readerAnnotations.ts`、`src/renderer/src/components/AnnotationListPanel.vue`、`src/renderer/src/components/BookmarkListPanel.vue`、`src/renderer/src/bookSource/composables/useFindBookChapterSession.ts`。持久化可先在既有标注职责处按来源加命名空间，必要时再新增明确边界的在线注释存储文件。

- 把原文章节文本与显示文本变换边界记录下来，先做章节内标记，再开放笔记、跨书列表、导出与同步；复用选择工具和 Monaco 装饰层。
- `bookKey/chapterKey` 与 quote/context/fingerprint 共同定位。增加位置冲突提示，正文变化或失效章节时保留原摘录。已缓存书切断网络也可查看和编辑笔记。
- 文件/在线笔记在统一入口按来源、书名、修改时间筛选。书架移出和清缓存不删除笔记；笔记删除采用已有确认和可恢复策略。

**验收：** 同名书、不同来源、相同章节名不会串笔记；替换与繁简转换后位置正确；缓存更新后无法匹配时明确待定位；本地旧注释不变。

### S4 · 独立书源与番茄发现

**拟改位置：** `src/renderer/src/bookSource/components/FindBookPanel.vue`、`src/renderer/src/bookSource/components/FindDiscoverPanel.vue`、`src/main/bookSource/searchService.ts`、`src/main/fanqie/backend.ts`、`src/main/fanqie/service.ts`、`src/main/bookSource/store/bookSourceStore.ts`；核心缺口在 `D:\mywork\fqapp\rust\src\endpoints\search.rs`、`author.rs`、`router.rs`。

1. 书源区域沿用通用规则搜索与发现，番茄默认从其搜索范围移出；保留书源验证/登录和每源分页。独立番茄栏目先接已验证的匿名搜索、分页、详情与阅读。
2. 热搜端点已在 fqapp；输入联想路由 `/search/suggest` 指向 `search_predict`，但目前无对应 handler 注册。先补核心处理并用真实响应验证，再发布联想；失败降级为手工搜索，防抖与过期响应丢弃。
3. 榜单目录从小说 `/recommend/homepage` 的实际响应提取 `rankId`、算法和子分类，不能写死 ID。榜单详情走 `/rank/{rankId}`，过滤短剧/漫画并验证分页、排名与跨页去重。
4. 分类目前只有 `category_front` 的入口瓦片；需要查明真实分类书籍列表接口与分页，再让 categoryId 进入列表。不得把分类名搜索结果冒充分类。只展示接口实际提供的筛选项。
5. 作者页需从详情保留 `author_info.user_id` 或 `author_id`，包括 `2_` 命名空间；正式作者作品从 `/authors/{id}` 的 `author_book_info` 解析。无有效作者 ID 时只提供按作者名搜索；相关作品从实际书籍接口读取。

**验收：** 书源/番茄分别保留关键词、筛选、滚动和请求状态；热搜失败不影响输入；榜单和分类可回到同一本书的详情/阅读；重复分页无循环；媒体类型不混入小说列表。

### S5 · 下载、设置、同步及旧窗口收束

**拟改位置：** `src/renderer/src/bookSource/components/FindBookReaderPanel.vue`、`src/renderer/src/bookSource/services/findBookDownloadToFileList.ts`、现有缓存/下载服务、`src/renderer/src/components/AppOverlays.vue`、现有设置组件、`src/renderer/src/utils/webDavMainSync.ts`、`src/renderer/src/utils/webDavFindBookSync.ts`、主进程窗口入口。

- 统一下载任务与缓存空间入口，停止后保留成功章节，重试只补失败内容。明确导出 TXT 后可作为独立本地文件阅读，与在线原书关联需用户选择。
- 整理阅读、通用书源、番茄与同步设置；账号书架同步仍按之前计划独立验收内置浏览器登录、合并预览和进度冲突，不并入匿名阅读交付。
- 新数据同步采用版本化增量升级；先验证旧 `Main/` 与 `FindBook/` 客户端兼容，再调整任何远端目录。旧找书窗口入口在主窗口功能等价后收束；显式打开第二窗口如仍有价值，作为独立需求评审。

**验收：** 暂停/恢复/失败重试正确；旧缓存、旧书架、分类、进度和标注不丢；WebDAV 同步或恢复失败可报告具体冲突；主窗口可完成原找书窗口的日常流程。

## 5. 本轮之前尚未完成的验证

先前番茄 M0 Rust 核心和真实接口冒烟通过，ColorTxt 类型检查与本地打包通过；M1/M2 的 Electron `safeStorage`、普通 Windows 桌面安装版/便携版实测、旧缓存离线回归、正常与异常退出清理，以及 CI 中固定版本的核心产物尚未完整验收。新界面开发不能默认这些已经通过。正式发布前按[验证记录](2026-11-04-fanqie-core-verification.md)逐项补做；仅 Windows，M3 跨平台继续忽略。

## 6. 交付与停止条件

- 每阶段先核对工作区状态和实际代码职责，再做局部变更。保留已存在未提交改动；不因为统一界面而同时改写两套数据库、原生核心和 WebDAV 远端目录。
- 源码完成以 `npm run typecheck` 为必需门槛；项目没有可依赖的通用测试框架，手动验收真实文件、旧书架、在线内容、进度和笔记。Windows 包需在普通桌面环境安装/运行验证，打包成功不等于阅读通过。
- 各阶段完成后记录实际文件、迁移样本、PASS/FAIL/BLOCKED 与回退方式。分类书籍列表、联想 handler、在线原文锚点或旧数据恢复一旦未打通，对应功能保持未完成状态，不用静态演示结果充当验收。
- 第一批可交付是 S0–S1 的导航与书架，接着 S2 阅读，再 S3 标记笔记与 S4 发现。用户在设计评审中确认的视觉和交互细节作为实施输入；本次 HTML 是可评审设计，不是应用功能实现。
