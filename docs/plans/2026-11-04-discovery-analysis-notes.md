# 统一主界面：找书与番茄能力核对

2026-11-04，只读源码核对。本文件是设计依据，不表示所列功能已经接入或完成运行验收。

## 当前页面和调用归属

- `src/renderer/src/App.vue` 的 `openFindBookWindow()` 调用 preload 打开独立找书窗；主进程 `src/main/findBookLaunch.ts`、`src/main/windowFactory.ts`、`src/main/ipcHandlers.ts` 负责 `find-book.html` 及初始书架/找书标签。
- `src/renderer/src/bookSource/components/FindBookPanel.vue` 负责找书窗外壳、`bookshelf/search/discover` 标签、通用搜索、详情/阅读叠层。现有 `AppTabBar` 是局部标签，并非应用全局导航。
- `FindDiscoverPanel.vue` 管理书源列表、发现分类和分页列表；`FindBookListItem.vue`、`VirtualList.vue`、封面解析、`BookDetailPanel.vue` 和加入书架方法均可复用。
- `src/main/bookSource/searchService.ts` 已接入番茄 `has_more` 判断，`src/main/fanqie/service.ts` 已处理上游游标与同一搜索会话 bookId 去重。
- `FindBookPanel.vue` 中普通搜索默认 `excludeSourceUrls=[fanqie://novel]`；“仅番茄”开关才指定番茄源。新全局番茄入口应接管这一开关的用户职责，后台内置书源记录继续保留供旧书籍识别。
- `src/main/bookSource/store/bookSourceStore.ts::buildFanqieSource` 的番茄源标识为 `fanqie://novel`，`enabledExplore=false`。改造不能删除该记录或依赖将其设为普通 Legado 发现源。

## fqapp 已有能力及缺口

| 功能 | 实际源码 | 状态与实施边界 |
|---|---|---|
| 小说搜索、详情、目录、正文 | ColorTxt `src/main/fanqie/backend.ts` / `service.ts` | 已接入，复用现有列表、详情、书架和阅读数据流 |
| 热搜 | fqapp `rust/src/endpoints/search.rs::hot_search`，`/api/v1/search/hot` | Rust handler 已注册；ColorTxt 尚未映射；失败时应保留手工搜索 |
| 搜索框提示词 | `search_cue`，`/api/v1/search/cue` | Rust handler 已注册；属于占位提示，不能混同输入联想 |
| 输入联想 | 路由 `/api/v1/search/suggest` -> `search_predict` | **发现缺口：全局搜索 rust/src 仅 router.rs 引用 search_predict，未找到 handler 或注册。** Flutter `searchSuggestions()` 捕获失败并返回空列表，所以已有 Flutter 页面调用不代表核心已可用。需要补齐或实测明确降级 |
| 分类首页 | `category_front`，`/api/v1/category?category_tab=...` | 返回频道/维度/分类标签入口；不是分类书籍分页列表 |
| 分类书籍列表 | `lib/pages/category_page.dart` 的 `_CategoryChip` | 当前 chip 仅 Container/Text，无 onTap 或列表导航；核心路由也未找到分类列表闭环。需核对真实 categoryId 列表接口；不得用同名关键词搜索伪装精确分类 |
| 榜单目录 | `lib/services/api_client.dart::rankCatalog`，`lib/models/rank.dart::RankCatalog.fromHomepagePayload` | 先请求 `/api/v1/recommend/homepage` 小说频道；递归查含 `rank_with_category_data` 的卡片。`cell_id_str` 是 rankId，`rank_algo_list` 是榜单算法，`sub_info_list` 是分类。不能硬编码固定 rankId 或展示完整假目录 |
| 榜单书籍 | `/api/v1/rank/{rankId}` -> `rust/src/endpoints/author.rs::handle_rank_data` | 使用目录给出的 rankId、algo_type、rank_sub_info_id、offset；响应保留 has_more。筛掉短剧/漫剧条目，不能把非小说 ID 送入小说阅读接口 |
| 作者资料与作品 | `/api/v1/authors/{authorId}`、`/api/v1/authors/{authorId}/bookshelf` | Rust 两个 handler 已注册。Flutter 正式作者页从资料响应 `author_book_info` 解析作品，不把后一个账号书架接口直接当作作者作品页 |
| 相关作品 | `/api/v1/books/{bookId}/related`，`rust/src/endpoints/book.rs::related`，Flutter `relatedWorks()` | 已有核心接口；ColorTxt 尚未映射；复用现有书籍卡片 |

## 作者身份的具体要求

ColorTxt 的 `FanqieBookDetail` 目前只有作者显示名，未保存 authorId。fqapp `lib/models/book_detail.dart::BookAuthor.fromRaw` 从 `author_info.user_id` 提取身份；缺少 author_info 时参考顶层 author_id。小说 `2_...` 命名空间必须原样保留，不能剥成数字；`1_...` 对应漫画作者，不应直接调用小说作者主页。作者显示名可重名，不能替代 authorId。

建议在现有番茄详情映射中附带可选作者身份、头像及资料；通用 `Book/SearchBookItem` 先用可选扩展或现有 variable 传递源专有身份，实施前评估比直接给全体书源新增必填字段更小的兼容方式。作者入口放在详情，资料缺失时显示普通作者名，保留全站作者名搜索作为显式操作。

## 建议的统一导航

全局导航为“阅读 / 书架 / 文件 / 书源 / 番茄 / 笔记”，设置和任务放在辅助区。用户已选择启动后继续上次阅读。

- 书源区容纳通用搜索、发现和书源管理三个子页；搜索的授权、验证码、源选择、结果合并和分页仍走现有书源引擎。
- 番茄区容纳搜索与热搜、榜单、分类；作者及相关作品从详情继续探索。保持各子页独立关键词、滚动位置和游标，不与通用搜索共享一套活跃请求状态。
- 卡片的“阅读”进入统一阅读工作区，“加入书架”只保存条目；首次阅读不必自动收录。书架来源“本地/书源/番茄”是稳定维度，不用用户自定义分类名表示来源。
- 旧找书窗快捷入口过渡期先导航到主窗口对应区域；可保留明确的“在新窗口打开”作为后续选项。先建立主窗口闭环，再移除旧壳和重复工具栏。

## 阶段依赖与既有未完成项

1. **统一外壳与导航。** 主窗口能渲染现有书架、通用搜索/发现和番茄搜索；打开书籍统一派发，旧窗口入口仍可回退。先复用视图，不先把旧 FindBookPanel 整段塞入主 App.vue。
2. **统一阅读会话。** 由阅读会话接管 book identity、目录和章节；发现页面不持有第二套阅读器。完成旧书架继续阅读、上下章、目录、缓存、朗读和退出清理验收。
3. **番茄搜索体验与榜单。** 首先验证并补齐输入联想 handler；热搜和榜单独立失败/重试。榜单目录与内容保留真实 ID 和分页，不用原型演示数据作为线上回退结果。
4. **分类闭环。** 单列接口探索门槛；取得真实 categoryId 列表契约之后再承诺筛选和排序条件。若暂时只能显示入口，应在开发验收中记为未完成，产品不要制造可点击但无结果的入口。
5. **作者与相关作品。** 先传递作者 ID，再做资料页；作品列表复用卡片和同一个阅读打开方法。
6. **可选番茄账号书架导入。** 延续原 M5：内置浏览器登录、预览去重、只导入书目；进度冲突用户选择。匿名搜索/阅读不依赖该功能。

旧计划 M0 PASS；M1/M2 有核心、构建和 Windows 包验证，但 Electron safeStorage、普通桌面安装/阅读、旧缓存及退出清理仍未完成实机验收。CI 尚无固定版本预编译核心，fqapp host 源码未提交；大界面改造不能将这些遗留项默认视为通过。M3 多平台按用户要求忽略。段评/章评、番茄真人音频、批量下载加速、Node-API 进程内集成继续后置。

## 验收要点

- 普通书源搜索与番茄搜索切换后分别恢复条件和滚动位置，旧请求不能把结果写到新页面。
- 同一本番茄书从搜索、榜单、作者作品和旧书架进入时仍使用相同 `fanqie://book/<bookId>`；重复加入不会生成新书。
- 列表页离线时展示明确的网络/缓存状态，已缓存章节仍能在统一阅读器打开。
- 榜单、分类、热搜都只展示真实请求结果；无数据、接口缺失与“零本书”分开处理。
- WebDAV 后续同步需覆盖新的导航/来源分类和统一阅读位置，但须版本化兼容旧找书书架和主窗口配置键。
