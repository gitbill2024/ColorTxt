# ColorTxt 内置番茄小说核心 Implementation Plan

> **执行范围（2026-11-04 用户确认）：M0～M2，仅 Windows x64。M3 忽略；M4/M5 留待后续。

**Goal:** 让用户只安装和启动 ColorTxt，就能无需登录地搜索、阅读和缓存番茄小说；日常 ColorTxt 开发调试无需安装 Rust。

**Architecture:** 随 ColorTxt 打包基于 fqapp Rust 核心的独立程序，由 Electron 主进程按需启动、通过回环 HTTP 调用并管理退出。保留现有番茄适配层、书源模型、书架、阅读器和缓存；账号登录与书架同步作为后续可选功能。

**Tech Stack:** Electron、Vue 3、TypeScript、现有 fqapi_core Rust crate、Cargo、electron-builder。

实际执行以本项目 AGENTS.md 和当前可用技能为准。实施结果记录在同目录的验证报告中。

---

## 1. 已确认边界

- 搜索、详情、目录和正文不要求登录番茄账号。设备初始化由核心内部完成，不能在产品界面描述为用户注册。
- 登录只用于读取用户的番茄账号书架等个人数据；后续采用内置浏览器登录，不以手工粘贴 Cookie 作为正式交互。
- 第一版采用内置 Rust 子进程；内部仍使用本机 HTTP，用户无需配置端口或安装 fqapp。
- 普通用户和仅修改 ColorTxt 的开发者使用预编译核心；修改 Rust 或从源码构建核心的机器才需要 Rust 工具链。
- 第一阶段复用现有阅读、文本替换、朗读、收藏、进度、缓存及 TXT 导出机制。
- 第二阶段增加发现能力；账号同步单列第三阶段。段评、番茄音频和音文同步不在前三阶段中。
- 不迁移 Flutter 界面、Hive 存储、短剧、漫画或另一套下载管理系统。不重写签名和正文处理算法。
- 稳定保留 `fanqie://novel`、`fanqie://book/<bookId>`、`fanqie://chapter/<itemId>`，以维护书架、进度和缓存兼容。

## 2. 当前基线与实施规则

分析基于 2026-11-04 的工作区静态检查，未运行真实上游验证。

ColorTxt 当前已有用户未提交改动：

- `D:\mywork\colorTxtNew\src\main\fanqie\backend.ts`
- `D:\mywork\colorTxtNew\src\main\fanqie\ipc.ts`
- `D:\mywork\colorTxtNew\src\shared\fanqie\ipc.ts`

fqapp 当前已有用户未提交改动：

- `D:\mywork\fqapp\rust\src\server.rs`：HTTP 请求体传递相关调整。

实施前重新检查 diff，不覆盖、回退或未经区分地提交用户改动。账号方法在共享 IPC 中已部分移除，但 preload、设置界面和后端仍有引用；必须先记录实际类型检查结果，再按第一阶段范围协调这些引用，不擅自恢复账号同步。

验证遵循项目约定：ColorTxt 使用 `npm run typecheck` 和手动验收，不运行或新增 ColorTxt 测试框架。Rust 侧只复用或适度扩展 fqapp 已有的相关测试机制。不得以“类型检查通过”替代安装包和真实阅读验证。

首次实施先完成任务 0—1 的可行性验证。新增文件只承接现有文件没有承担的职责：独立可执行入口、进程生命周期、构建产物准备。每个里程碑记录实际文件、原因、验证结果与未完成事项；本计划不授权发布或推送代码。

## 3. 核心交付契约

### 3.1 来源与版本

- 在 fqapp 的受控分支中维护最小可执行封装，固定来源提交和 Cargo.lock；避免把整套 Rust 实现复制成另一份独立维护的代码。
- 本机可从 `D:\mywork\fqapp` 编译，但安装包、普通开发启动和 CI 不得依赖该绝对路径。
- 预编译产物必须携带平台、架构、源提交、通信协议版本和文件摘要。必要的本地修复需纳入可追溯源版本后才能作为正式产物发布。
- 初次集成时预编译产物尚不存在，需要先由有 Rust 工具链的机器生成。提供下载渠道前，开发者可以使用本地准备好的产物；不假定已有在线下载地址。
- 分发前核对 fqapp GPL-3.0 与 ColorTxt MPL-2.0 的组合要求、第三方声明及对应源码提供方式。

### 3.2 生命周期和通信

- 生命周期：`idle → starting → ready`；启动失败进入 `failed`，用户重试后重新启动；停止过程使用 `stopping`。
- 查询状态不主动注册设备；首次实际使用番茄功能触发启动，多请求共享同一个启动 Promise。
- 核心仅监听回环地址，使用动态端口。保留现有请求来源防护，不开放局域网模式。
- stdout 仅输出机器可读的就绪消息；日志走 stderr。就绪消息拟包含 `protocolVersion`、`coreVersion` 和 `baseUrl`，不得输出账号 Cookie 或设备密钥。
- 进程启动成功与上游可用分别判断。健康检查必须验证状态码和预期响应，不能将任意 HTTP 响应视为正常。
- 通过 stdin 控制通道通知关闭；stdin EOF 触发子进程退出，以覆盖父进程异常退出。正常关闭先优雅停止，超时后仅结束自己持有的子进程。
- 初始化、等待就绪、停止均有明确超时；失败不做无限自动重启，不影响本地 TXT 或其他书源。
- 保持现有请求路径及 JSON 形态；不把原始底层异常、登录态等直接展示或写入普通日志。

### 3.3 开发和存储

- 开发态拟使用 `D:\mywork\colorTxtNew\resources\fanqie-core\<platform>-<arch>\` 的预编译产物，打包时仅复制目标平台对应文件。
- 安装态从 `process.resourcesPath` 定位核心，程序放在 ASAR 外。
- 可写运行数据放入 ColorTxt `userData/fanqie-core/`；不共享 fqapp 的设备池或读取其账号数据目录。
- 书架、正文缓存、目录和进度继续由 ColorTxt 原有模块管理。
- 设备池的加密密钥需在启动封装中安排持久化和注入，复用核心已有密钥接口；不通过命令行或日志传递密钥。
- `npm run dev` 不自动运行 Cargo；拟新增 `npm run core:prepare` 和 `npm run core:build`，前者准备匹配的预编译文件，后者显式编译。

## 4. 第一阶段：独立搜索与阅读

### 任务 0：核对基线和现有接口（前置）

**涉及位置：** 两仓库当前 diff；ColorTxt 的番茄 backend、IPC、preload 和设置面板。

1. 在两仓库分别执行 `git status --short` 和针对性 `git diff`，记录用户已有改动。
2. 在 `D:\mywork\colorTxtNew` 执行 `npm run typecheck`，记录现有错误，不把基线错误归为新改动。
3. 核对搜索、详情、目录、正文的实际调用及缓存键，记录一组用于手动验收的书籍和章节。
4. 第一阶段账号入口暂不展示未完成操作；按最小范围协调残留引用，保留账号同步作为后续任务，不误删用户正在维护的逻辑。
5. 确认核心源码与产物的版本记录方式，实施时使用隔离分支；需要隔离工作区时带入明确需要的基线改动。

**完成条件：** 已明确类型检查基线、用户改动归属和核心来源；普通阅读路径与账号路径分离。

### 任务 1：构建独立 Rust 程序（第一道可行性门槛）

**新增：** `D:\mywork\fqapp\rust\src\bin\colortxt-fanqie-core.rs`

**按实际编译需要修改：**

- `D:\mywork\fqapp\rust\Cargo.toml`
- `D:\mywork\fqapp\rust\src\api\mod.rs`
- `D:\mywork\fqapp\rust\src\lib.rs`
- `D:\mywork\fqapp\rust\build.rs`

新增二进制入口是因为现有 crate 只提供库；其职责仅限参数、运行目录、启动、就绪消息和退出，不复制业务处理。

1. 用现有初始化、base_url、shutdown 接口建立最小入口，绑定动态回环端口。
2. 从启动参数接收运行目录；在该目录准备最小配置，不依赖 Flutter 负责复制资源。
3. 实现 stdout 就绪消息、stderr 日志及 stdin 关闭/EOF 处理。
4. 在 `D:\mywork\fqapp` 执行 `cargo build --manifest-path rust/Cargo.toml --locked --release --bin colortxt-fanqie-core`。
5. 检查 Flutter bridge 和 Windows 媒体 C 依赖是否阻碍独立构建；仅在确有需要时用 feature 条件隔离，保留 fqapp 默认构建行为。
6. 在独立临时运行目录启动核心，验证 `/health`、搜索、详情、目录、正文；终止父进程验证子进程退出。
7. 对本任务实际改动复用相关 Rust 检查，例如 `cargo test --manifest-path rust/Cargo.toml --locked --test static_and_loopback --test loopback_guard`；使用临时目录和现有 mock，不操作用户实际设备池。

**完成条件：** 不启动 Flutter/fqapp 即可获取真实小说正文；启动和退出可控。编译或上游验证未通过时，不进入全面 UI 接入。

### 任务 2：准备开发产物

**新增：** `D:\mywork\colorTxtNew\scripts\fanqie-core.mjs`

**修改：** `D:\mywork\colorTxtNew\package.json`、`D:\mywork\colorTxtNew\.gitignore`、`D:\mywork\colorTxtNew\README.md`

一个脚本承接 prepare/build 子命令，避免为两个操作新增两套辅助程序。

1. 定义核心产物布局及版本清单，排除设备池、Cookie、临时数据等运行文件。
2. `core:prepare` 支持校验和准备本地匹配产物；有实际交付地址后再提供固定版本下载，禁止静默下载不确定的 latest。
3. `core:build` 接收显式源码目录，调用 Cargo 并将结果复制到当前平台资源目录；不修改普通 `dev` 的编译链。
4. 增加缺文件、错误架构、摘要或协议不匹配的明确提示。
5. 记录普通 ColorTxt 调试、Rust 核心修改两种开发流程。

**完成条件：** 准备好产物后，即使 PATH 中没有 Cargo，`npm run dev` 也可使用番茄功能；只有显式 core:build 需要工具链。

### 任务 3：接入 Electron 生命周期

**新增：** `D:\mywork\colorTxtNew\src\main\fanqie\runtime.ts`

**修改：** `D:\mywork\colorTxtNew\src\main\fanqie\backend.ts`、`D:\mywork\colorTxtNew\src\main\index.ts`

runtime 独立承担进程职责；backend 保留请求和返回数据解析职责。

1. 实现开发态/安装态路径解析和单实例启动等待。
2. 使用异步子进程 API、`windowsHide: true`，不启动 shell 或可见控制台。
3. 接收并验证就绪消息，只有当前进程代次可更新地址，防止旧进程退出事件覆盖新状态。
4. 在 backend 发请求前等待核心就绪；保留现有业务函数签名，减少上层改动。
5. 在真正退出应用时停止核心；兼容当前 Electron 退出事件可能被窗口拦截的情况。
6. 对核心异常退出清理地址和启动 Promise，允许下一次明确重试，不循环拉起。

**验收：** 同时触发多个搜索只启动一个核心；启动失败不影响本地阅读；反复启动和退出没有孤儿进程。

### 任务 4：设置面板与请求契约

**修改：**

- `D:\mywork\colorTxtNew\src\main\fanqie\ipc.ts`
- `D:\mywork\colorTxtNew\src\shared\fanqie\ipc.ts`
- `D:\mywork\colorTxtNew\src\shared\fanqie\types.ts`
- `D:\mywork\colorTxtNew\src\preload\index.ts`
- `D:\mywork\colorTxtNew\src\renderer\src\bookSource\components\FanqieSettingsPanel.vue`
- `D:\mywork\colorTxtNew\src\main\fanqie\backend.ts`
- `D:\mywork\colorTxtNew\src\main\fanqie\service.ts`

1. 默认走内置核心；旧后端地址不应在升级后静默覆盖内置地址，原配置先保留，便于诊断和回退。
2. 设置面板提供番茄源开关、未启动/初始化中/可用/失败状态及重试入口；移除必须安装 fqapp 的提示。
3. 统一非 2xx 和上游业务失败处理，不将其解析为空书籍列表；详情使用搜索种子回退时保留可诊断错误。
4. 核对搜索分页契约，正确利用 next_offset/has_more，避免假设每页固定步长造成重复或漏书。
5. 核对目录顺序和章节 ID；缺少有效章节 ID 时不得把 bookId 当 chapterId 请求。
6. 保持正文和章节标识兼容，验证首章、中间章、末章、上一章和下一章。

**完成条件：** 用户无需登录、填地址或启动 fqapp 即可完成搜索和阅读；错误可区分于无搜索结果。

### 任务 5：缓存、下载和旧数据兼容

**优先只验证，必要时局部修改：**

- `D:\mywork\colorTxtNew\src\main\bookSource\engine\getChapterContentWithCache.ts`
- `D:\mywork\colorTxtNew\src\main\bookSource\engine\chapterCache.ts`
- `D:\mywork\colorTxtNew\src\main\bookSource\downloadService.ts`
- `D:\mywork\colorTxtNew\src\renderer\src\bookSource\findBookBookshelf.ts`

1. 验证旧番茄书架记录、阅读进度和已有正文缓存仍能被识别。
2. 验证缓存命中不启动核心，不发送上游请求。
3. 检查断网重开书籍是否已有目录/元数据恢复链路；仅在缺失时沿现有归属补足，不新建小说数据库。
4. 复用逐章下载及 TXT 导出，记录失败章节；第一版不引入批量正文接口或新队列系统。
5. 核对下载停止语义：现有标志只阻止后续章节时，不宣传为取消在途请求。HTTP Abort 与 Rust api::cancel 不在同一路径，若需要在途取消，应单独贯通并验收。
6. 如多处同时请求同一正文会重复访问上游，在现有番茄请求层加入有限的在途去重；先依据实际复现决定。

**完成条件：** 缓存可离线读、重启进度正确、旧书无需重新加入、下载和阅读不串章节。

### 任务 6：安装包与平台覆盖

**修改：** `D:\mywork\colorTxtNew\package.json`、`D:\mywork\colorTxtNew\.github\workflows\release.yml`

**必要时修改：** `D:\mywork\colorTxtNew\scripts\electron-before-pack.mjs`

1. 使用 extraResources 打包目标平台产物，并在打包前校验文件、架构和版本；不因缺产物自动触发网络下载或 Cargo 构建。
2. 先完成 Windows x64 的安装版和便携版，使用不含 Rust/fqapp 的环境验收。
3. 本次按用户确认仅验证 Windows x64；macOS 和 Linux 构建不在执行范围。
4. 检查可执行权限、系统动态库、macOS 签名/公证和 Linux 兼容基线。记录 Windows 运行库是否需随包交付。
5. 保持现有原生模块重建、裁剪和发布标签规则；本次只检查 Windows 安装包。
6. 本地打包会裁剪 node_modules，后续开发按项目约定执行 npm ci 恢复。
7. 发布前整理核心来源版本、许可证、第三方声明及对应源码材料；本任务验证安装包，不自动发布。

**完成条件：** 声明支持的平台均有可运行且版本匹配的核心；未验证的平台明确标记，不宣称跨平台已完成。

## 5. 第二阶段：完善找书能力（后续范围）

在第一阶段验收后依次安排：

1. 书籍 ID 定位、搜索联想与热搜。
2. 小说分类和排行榜，接入现有发现分类和列表流程。
3. 作者资料、作者作品及相关作品，复用现有书籍结果卡片。

**拟修改位置：**

- `D:\mywork\colorTxtNew\src\main\fanqie\backend.ts`、`D:\mywork\colorTxtNew\src\main\fanqie\service.ts`
- `D:\mywork\colorTxtNew\src\main\bookSource\store\bookSourceStore.ts`
- `D:\mywork\colorTxtNew\src\main\bookSource\engine\exploreKinds.ts`、`D:\mywork\colorTxtNew\src\main\bookSource\engine\webBook.ts`
- `D:\mywork\colorTxtNew\src\main\bookSource\registerBookSourceIpc.ts`
- `D:\mywork\colorTxtNew\src\renderer\src\bookSource\components\FindBookPanel.vue` 及实际负责发现展示的现有组件。

实施前进一步定位具体 UI 归属，不先新增整套首页。内置书源当前 enabledExplore=false，更新时不能覆盖用户的启用偏好。分类/推荐会话分页需保留核心要求的游标或会话信息；筛掉短剧、漫画等非小说内容。

**验收：** 从分类、榜单、作者作品均可进入现有详情和阅读流程；列表分页不重复、不混入其他媒体；发现请求失败不影响手工搜索。

## 6. 第三阶段：可选的账号书架同步

目标交互：用户点击同步 → 必要时在内置浏览器登录 → 读取番茄书架 → 预览合并结果 → 合并到 ColorTxt。

**优先复用位置：** 番茄 backend/IPC、设置面板、现有书架保存方法，以及 `D:\mywork\colorTxtNew\src\main\bookSource\engine\sourceVerification.ts` 中可复用的浏览器会话模式。现有验证窗口若不能清晰承接账号会话，再说明原因后新增专用文件。

1. 核对 fqapp 内置登录的页面和登录态提取流程，在 Electron 中适配，不搬 Flutter 界面。
2. 登录窗口隔离会话，远程页面无 Node 权限；账号凭据仅由主进程持有，不回传渲染页面或写进日志。
3. 复用 Rust 账号读取端点，确认 HTTP POST body 路径有效，保留当前用户 server.rs 改动。
4. 首版先支持书架书目合并：bookId 去重，保留本地分类和用户编辑信息，不把上游删除自动同步成本地删除。
5. 阅读进度导入作为显式选项；按章节 itemId 对齐，有冲突时展示差异并由用户选择，不能单凭较新的导入时间覆盖本地进度。
6. 提供登录取消、失效重登和退出账号；上述状态不影响匿名搜索阅读。
7. 不实现向番茄写回本地进度或收藏，除非另行确认并验证对应能力。

**验收：** 首次同步和重复同步不产生重复书籍；取消登录不改变书架；失效登录态不阻断阅读；同步前后本地已有进度不会被静默覆盖。

## 7. 暂缓事项

- 段评/章评：需保留原始段落编号，并建立与文本替换后显示内容的映射。
- 番茄音频、真人听书及音文同步：需独立确定与 ColorTxt 当前朗读模块的职责和进度模型。
- 批量章节接口、下载并发优化：待现有逐章方式出现实际性能瓶颈后安排。
- Rust Node-API 进程内集成：只有明确要求去掉内部 HTTP/子进程时再评估。

## 8. 第一阶段手动验收清单

| 场景 | 预期 |
|---|---|
| 全新用户目录，fqapp 未运行 | 无账号登录即可搜索、查看详情目录并阅读正文 |
| 开发环境无 Cargo，已准备核心 | npm run dev 正常使用番茄功能 |
| 只阅读本地 TXT | 不启动番茄核心 |
| 多窗口/多请求同时首次使用 | 只启动一个核心，调用均能正确完成 |
| 核心丢失或架构错误 | 明确提示，其他功能可用 |
| 上游网络失败或业务错误 | 展示对应失败，不显示为“没有书”或缓存错误正文 |
| 搜索第二页及后续页 | 游标正确，无异常重复、遗漏 |
| 旧书架、旧缓存和旧进度 | 可继续阅读，无需重新添加书籍 |
| 断网重开缓存书籍 | 已缓存目录/正文可读，未缓存章节明确提示 |
| 下载、停止、再次下载 | 已成功缓存保留，停止语义与界面一致 |
| 核心异常退出后重试 | 状态恢复，无重复进程或旧地址残留 |
| 正常退出与强制终止主进程 | 本次启动的核心退出，不误关独立 fqapp |
| 安装路径含空格/中文 | 核心能启动，数据写入 userData |
| 安装版、便携版和多平台包 | 仅对实际验证通过的平台记录完成 |

## 9. 交付顺序与停止条件

1. **M0：基线和 Rust 独立运行验证。** 任务 0—1；如果编译耦合或真实正文无法打通，先解决该问题，不扩大 UI 改造。
2. **M1：Windows 开发环境端到端。** 任务 2—4；无需 fqapp、无需登录，预编译核心支持正常开发。
3. **M2：Windows 可交付安装包。** 任务 5—6 的 Windows 部分；兼容旧数据，缓存/退出/异常恢复验收完成。
4. **M3：现有平台发布覆盖。** 任务 6 剩余部分；完成各平台构建和运行验证。
5. **M4：发现能力。** 按第二阶段顺序逐项交付。
6. **M5：可选账号书架同步。** 单独验收登录、合并和进度冲突。

本次交付目标为 M2，第一阶段以 Windows 验收为准，不要求 M3。具体工期在 M0 完成后估算，主要不确定性是独立核心构建、上游接口实际可用性和跨平台打包。

执行过程每个里程碑单独评审文件差异和验证记录；任何新增范围先标记为建议，不自动并入当前任务。回退只撤回本次实施引入的变更，保留用户原有工作和运行数据。
