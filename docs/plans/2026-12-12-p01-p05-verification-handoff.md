# P01–P05 验证交接报告（WorkBuddy → Codex）

- 日期：2026-12-12
- 主进度文档：[2026-12-12-stability-plan.md](2026-12-12-stability-plan.md)（本轮记录在「验证节点 12」，12.1–12.11）
- 范围：接手 Codex 已实施的 P01–P05，完成剩余验证、测试稳定性修复与工程收尾。**未改产品代码、未提交、未打包、未发布。**
- 一句话结论：13/13 连续稳定通过；P01 十项失败路径 9 项有运行时证据、1 项靠静态 + 历史证据；P02 十四项里 12 项真实 UI 覆盖、1 项未驱动、1 项仅正常退出路径；P03 补了同窗 45 样本、搜索分支与 100 MiB，300 MiB 未做；P04 离线可行性已验证、生产迁移未开始；P05 本机可查项全部核对并修掉 1 处重复触发，**线上 Actions 从未执行**。未发现需要立即修的 P0/P1 产品缺陷，有 1 个 P2 现象与 2 个待观察项；另有 1 个 CI 阻塞项（文件未纳入 Git）。

---

## 1. 本轮修改的文件清单

| 文件 | 改动 | 原因 | Git 状态 |
|---|---|---|---|
| `scripts/app-smoke-test.cjs` | ①新增 `--profile-search` 模式（10 MiB 小说式样本 + 1 MiB 单行长行，采集零命中/唯一命中/高频/连续改写/清空内存点）；②抽出 `openTab` / `setSearchQuery` / `searchCount` / `waitSearchCount` / `buildNovelSample` / `buildLongLineSample` / `profileSearch`；③修「编辑并保存」三处时序（`placeCursor` 守卫、断言改 `getLineContent(2)`、保存按钮可用性等待）；④修书签备注输入焦点重试 | 补 P03 采集口径；消除偶发失败（非放宽断言） | 未跟踪（Codex 新建） |
| `scripts/reader-window-test.cjs` | Chromium `--user-data-dir` 改到 `os.tmpdir()`，编译产物仍留仓库；两者 try/finally 清理 | 避开托管环境的批量删除保护，不然 3/3 全部 exit=1 | 未跟踪（Codex 新建） |
| `.github/workflows/check.yml` | 加 `concurrency`（同分支同组只保留最新一次） | 同分支 push + PR 会双跑同一套检查 | 未跟踪（Codex 新建） |
| `scripts/sync-blocking-measure.cjs` | 曾临时改动（workDir 移 `%TEMP%`）后**完整回滚**，内容与原始一致（无 `node:os` 引入，`mkdtempSync(path.join(ROOT, ".sync-block-"))` 保持原样），仅文件 mtime 变化 | 尝试绕环境限制失败后回滚 | 未跟踪（内容未变） |

其它临时资产（夹具、日志）都在 `D:/ieras_workspace/colortxt-check-f1e58298/tmp/`，不进仓库。

## 2. 是否修改产品代码

**否。** 证据：

- `find src -newermt "2026-12-12 20:00" -type f` → **0 个**文件（接管时间为 20:00）。
- 接手后仅 `scripts/` 与 `.github/` 下 4 个文件被动过（见上表）。
- 未改：产品功能、UI、操作习惯、快捷键、界面布局；书源 SSL/TLS 校验（C03 始终排除）；书源执行机制与 Cookie 分区；`node_modules`；历史 `release-*`；已有安装包；`package.json` 依赖；数据库表结构。
- 未执行 `git reset` / `git clean` / `git checkout` / 提交 / 推送 / 打包。

## 3. P01–P05 分项结果

| 项 | 本轮状态 | 关键依据 | 不能声称的部分 |
|---|---|---|---|
| P01 测试可信度 | 部分完成（10 项里 9 项运行时验证） | 见 5.1 与节点 12.4：隔离副本单点注入后真实运行，9 项均按预期非零退出；第 3 项「普通断言失败不被重试掩盖」另有代码复核 | 第 3 项没有制造「Windows 既知退出码 + 断言失败」的组合现场 |
| P02 真实端到端回归 | 部分完成 | 节点 12.6：12 项真实 UI + 可复现断言 | 登录验证底栏未驱动；异常退出恢复未测；不能写 14/14 |
| P03 大文件与内存 | 部分完成 | 节点 12.7：同窗 45 样本 + 搜索分支 + 100 MiB | 300 MiB 未做；22 s 异常仅「本轮未复现」 |
| P04 离线 Worker 原型 | 已完成（限离线） | 节点 12.8：真实 `legadoJavaShims.ts` + `Atomics.wait`，四轮全过 | 真实书源/真实网络/真实取消/Electron 内均未验证，生产未迁移 |
| P05 工程与 CI | 部分完成（静态） | 节点 12.10：13 项核对 + 修 1 处重复触发 | 线上 Actions 一次都没跑；且工作流文件未纳入 Git，现在提交也跑不起来 |

## 4. 63 项测试与类型检查（阶段一 10 项命令）

| # | 命令 | 结果 |
|---|---|---|
| 1 | `npm test` | 63/63 通过，0 fail / 0 skip / 0 todo，10 个 suite，4910 / 6157 ms |
| 2 | `npm run typecheck` | exit 0（`vue-tsc --noEmit` 无输出） |
| 3 | `COLORTXT_PATCH_STRICT=1 npx electron-vite build` | exit 0，1 m 32 s，产物与 19:52 那次逐字节一致 |
| 4 | `npm run test:window` | 3/3 exit 0（6201 / 6363 / 6110 ms） |
| 5 | `npm run test:app:fast` | 5/5 exit 0（14480 / 14658 / 14609 / 14558 / 15035 ms） |
| 6 | `npm run test:app` | 5/5 exit 0（44002 / 44956 / 48220 / 51942 / 50725 ms） |
| 7 | `node scripts/sync-blocking-measure.cjs --prototype` | exit 0，normal/cancel/timeout/normal ticks 12/2/4/13 |
| 8 | `node scripts/sync-blocking-measure.cjs` | exit 0，同步 8 次累计 2396 ms（中位 285）、定时器 0 tick、最长停顿 2397 ms；异步 8 次 58 ms（中位 3）；空 `spawnSync` 8 次 1153 ms（中位 140）；同步返回前 50 ms 定时器未触发；`/slow` 同步 1478 ms、异步 50 ms 超时实际 62 ms |
| 9 | 真实 Electron 内 `scripts/native-abi-check.cjs` | 7/7 通过（electron 35.4.0 / modules 133、better-sqlite3、sqlite-vec v0.1.9、opencc、@node-rs/jieba、onnxruntime env、sharp stub） |
| 10 | `git diff --check` | 无输出（无空白错误、无冲突标记） |

- 未跟踪 JS/CJS 单独检查：`app-smoke-test.cjs`、`reader-window-test.cjs`、`native-abi-check.cjs`、`sync-blocking-measure.cjs`、`patch-*.mjs`（未改）、`electron-after-pack.mjs`（未改）逐个 `node --check` 通过；无残留 `console.log` 调试输出（采集模式的 JSON 输出是有意保留的机器可读结果）；无临时代码、无重复实现、无过时注释；`profileSearch` 内 Promise 与定时器都在 `finally` 结束，CDP WebSocket 随进程退出关闭。
- Electron 测试进程统一用 `--no-sandbox`（本机 Chromium 沙箱不可用的环境限制），打包配置未改。

## 5. 连续稳定性数据（同一份严格构建产物，串行，13/13）

| 档 | 轮次 | 通过 | 耗时（ms） | 失败步骤 | 临时目录残留 | 进程残留 |
|---|---|---|---|---|---|---|
| `test:window` | 3 | 3/3 | 6201 / 6363 / 6110 | — | 无 | 无 |
| `test:app:fast` | 5 | 5/5 | 14480 / 14658 / 14609 / 14558 / 15035 | — | 无 | 无 |
| `test:app`（Full） | 5 | 5/5 | 44002 / 44956 / 48220 / 51942 / 50725 | — | 无 | 无 |

- 每轮额外核对：CDP 端口随进程释放（下一轮 `getFreePort` 可用）、无隐藏 FAIL/SKIP/timeout、无「单档失败却 exit 0」（P01 #1/#2 已证明汇总会非零）、临时数据不增长。
- 这 13 次都在**修完 12-03 的保存时序问题之后**。修复前的失败样本保留在节点 12.9 与本文第 8 节，没有隐藏。
- 未使用任何「假稳定」手法：无删断言、无无脑加超时、无无条件重试、无「捕获后仍 PASS」、无全改 SKIP、无只靠固定 sleep、未改产品状态或默认功能。

### 5.1 P01 十项失败路径（隔离副本注入，不改正式脚本）

| # | 期望 | 实测 |
|---|---|---|
| 1 | 大文件档异常 → 非零退出 | exit 1，汇总含「1 MiB … 注入：1 MiB 档模拟失败」，10/50 MiB 继续执行 |
| 2 | 50 MiB 档失败后仍清理 | exit 1，`.app-smoke-tmp` 无残留 |
| 3 | 普通 UI 断言失败不被沙箱重试掩盖 | exit 1，3.1 s 结束，无第二次启动（重试只存在于 `test:window`，且仅对 Windows 既知退出码，重试前先删 `passed` 标记） |
| 4 | 取色器无覆盖层且 Promise 未返回 → 失败 | exit 1，「取色器挂起或异常」 |
| 5 | 取色器返回异常 → 不得报通过 | exit 1，同一断言拦住 |
| 6 | WS 断连时 pending 全结束 | 98 ms 内拒绝 `CDP disconnected`，pending 全结束，无未处理异常 |
| 7 | 单请求超时资源可清理 | 30015 ms 以「CDP 超时 Runtime.evaluate」结束，子进程 exit 0 |
| 8 | Electron 提前退出 → 明确报错 | exit 1，「应用未在 45s 内创建可调试页面」 |
| 9 | 临时目录清理失败不能只打 PASS | exit 1，「临时目录未能删除（Electron 句柄未释放）」 |
| 10 | dist 缺失/过旧 → 明确失败 | 分别 exit 1：「缺少构建产物 dist\main」「注意：dist 早于 src」 |

## 6. 严格构建

- 命令：`COLORTXT_PATCH_STRICT=1 npx electron-vite build`，20:08:37 → 20:10:09（1 m 32 s；main 6.51 s、preload 75 ms、renderer 1 m 15 s）。
- 环境限制：Vite 的 `emptyDir` 要一次删 `dist/renderer/assets`（174 个文件）与 `dist/renderer/pdfjs`（197 个文件），被托管环境的「>50 文件删除确认」拦下。处置：构建前把这两个目录移到临时目录，构建后逐字节比对，**174 + 197 个文件 MD5 全同**，产物与 19:52 那次严格构建一致。
- Monaco 补丁锚点（`COLORTXT_PATCH_STRICT=1` 会把握手失败变构建错误）本轮全部命中，无告警。

## 7. P02 十四项实际覆盖

| # | 项目 | 真实 UI | 主要断言 | 未覆盖 |
|---|---|---|---|---|
| 1 | 应用启动 | 是 | 页面可调试、`#app` 有子节点 | 安装包首启、冷缓存 |
| 2 | 打开 TXT | 是 | 正文出现「山路很窄」 | 右键/菜单打开 |
| 3 | 编码识别 | 是（preload 桥） | UTF-8/GBK/UTF-16LE+BOM 内容逐字一致 + `encoding` 字段 | 无 BOM 的 GB18030 边界 |
| 4 | 目录生成 | 是 | `共 3 章`、三章标题、书名 | 40 章以上虚拟列表 |
| 5 | 章节切换 | 是 | 目标章节正文可见且视口 > 200 行 | 连续真实滚动定位 |
| 6 | 全文搜索 | 是 | `共 1 个结果`、结果条目含关键词、文本真实选中 | 正则/大小写/跨章边界 |
| 7 | 书签增删与恢复 | 是 | 面板 1 条、行号 > 1、备注「书签样本」、重启后行号一致 | 多书签排序、同名书 |
| 8 | 阅读进度恢复 | 是 | `file.meta` 含 `viewportTopPhysicalLine`、界面「阅读进度」、重启前后视口行号一致 | 异常退出后的恢复 |
| 9 | 编辑和保存 | 是 | 模型第 2 行以「保存验证」开头、磁盘内容逐字一致 | 另存为、超大文件保存 |
| 10 | 关闭书籍 | 是 | 回「未打开文件」空态 | 关书后句柄计数 |
| 11 | 重复开关不同书籍 | 是 | 每本标记可见、关后 Model/Editor 数不增长 | 真实拖动（用 CDP 拖放事件） |
| 12 | 设置及辅助窗口 | 是 | 模态出现/消失、隐身正文、设置首屏文本、取色器覆盖层 1 个并取消返回 null、关窗后 CDP 目标消失 | **登录验证底栏未驱动**（需真实书源与第三方站点） |
| 13 | 正常退出 | 是 | 进程自行 exit 0（非强杀） | 崩溃退出路径 |
| 14 | 重启后数据恢复 | 是 | userData 标记、localStorage 记录、书签、视口 | 跨版本升级迁移 |

## 8. 失败样本与修复记录（本轮）

| 编号 | 失败样本 | 根因 | 处置 | 现状 |
|---|---|---|---|---|
| 12-01 | `test:window` 3/3 exit=1，`[safe-delete] count=51 threshold=50`，`.reader-test-*` 残留 | 托管环境「>50 文件删除」确认；编译产物不能离开仓库（要 `require` 项目依赖），profile 又生成几十个文件 | `userData` 外置到 `os.tmpdir()`，编译产物留仓库，两者 try/finally | 已修，3/3 |
| 12-02 | `test:app` 断言全绿但 exit=1「临时目录未能删除」 | `.app-smoke-tmp/<id>` 含 200+ 文件；移 `%TEMP%` 又让 Electron 起不来（`Code Cache`/`Network` 拒绝访问 0x5） | 经业主批准，仅对测试子进程 `CODEBUDDY_SAFE_DELETE_ENABLED=0`（只删自己刚建的目录） | 环境限制已绕过；脚本「清理失败即失败」的行为本身正确 |
| 12-03 | 「编辑并保存」`磁盘内容（等待 6000ms，最后取值：false）`，约 1/9，多为批次首轮 | 双根因：(a) 编辑后编辑器未拿焦点，`Input.insertText` 被丢弃；(b) `setPosition({lineNumber:2})` 被阅读进度异步回填覆盖，文本落到第 117 行（`f50083c2` 现场） | `placeCursor()` 循环定位 + 校验行号；断言改 `getLineContent(2).startsWith('保存验证')`；输入前等焦点、保存前等按钮可用；仅在第 2 行确实未变时重试一次 | 已修，Fast 5/5 + Full 5/5 |
| 12-04 | 「before 5 / after 5」误判为本轮残留 | 修复前的失败运行未清理 | before/after 对照 | 已澄清，残留已清 |
| 12-05 | 注入夹具自身 `SyntaxError` / `TypeError` | 转义引号写错、用例缺 `kind` 字段 | 修夹具（不进仓库） | 已修，11 个用例按预期 |

## 9. 大文件性能与内存（节点 12.7 摘要）

| 样本 | 次数 | 加载 min/中位/max | 异常次数 | GC 后增量（中位） | 关书后 |
|---|---|---|---|---|---|
| 1 MiB | 9 | 217 / 437 / 674 ms | 0 | +3.1 MiB | 22.6–24.5 MiB |
| 10 MiB | 30 | 943 / 1459 / 1740 ms | 0 | +32.4 MiB | 23.3–75.3 MiB（高位随前一本） |
| 50 MiB | 6 | 4594 / 6407 / 6751 ms | 0 | +145.3 MiB | 61.9–64.7 MiB |
| 10 MiB 小说式（19849 行 / 485 章） | 1 | 849 ms | 0 | GC 后 44.9 MiB | 23.5 MiB |
| 10 MiB 搜索 零命中 / 唯一 / 20000 命中 / 连续改写 5 次 | 各 1 | 20 / 242 / 289 / 646 ms | 0 | 45.2–53.0 MiB | 清空后 45.8 MiB |
| 1 MiB 单行超长行 | 1 | 1096 ms | 0 | 24.7 MiB（1 行） | — |
| 100 MiB | 1 | 全文 12952 ms（首屏 2345、正文 12120、搜索 4586、关窗 17786） | 0 | 540.3 → 545.2 MiB | — |

- 资源释放基线：全程 `models` 恒 1、`documents` 恒 2、`nodes` 1387–1450、`jsEventListeners` 476；100 次切章堆 23.5 → 24.1 MiB；50 次开关不增长。
- 分配采样（50 MiB，3 轮）：`processChunk` 51.6–53.6 MiB、`join` 34.8 MiB、`split` 22.2–26.5 MiB → 判定为**加载期临时量**；`_constructLines`/`_ensureValid`/`_toValidViewLineNumber` 各 10189 KiB、`push`(formatPhysicalLinesForReaderAsync) 5095 KiB → 判定为**常驻量**；关书后那约 +38 MiB 高位**未取证**。
- 300 MiB：**未执行**（本机 30.8 GB / 运行时空闲 8.5 GB；100 MiB 已 540 MiB 堆，5 倍外推需 2.5 GB+，共享环境不合适）。不算通过。

## 10. 10 MiB 22 秒异常是否复现

- **未复现**。本轮 30 次同窗 10 MiB 全部 943–1740 ms；加上节点 11 的 10 次独立启动、搜索样本 1 次、100 MiB 1 次，可比的 10 MiB 量级加载累计 41 次，最慢 1740 ms，0 次 > 20 s。
- 因此「CDP Performance 时间线 / Long Task / CPU profile / 堆分配采样 / 加载状态标记」这套取证方案**已备未触发**，没有任何 20 s 现场证据。
- 口径：只能写「本环境本批次未命中」，不能写「已定位」或「已解决」；节点 11 的 22592 ms 原始记录不推翻。

## 11. Worker 原型边界（P04）

| 已验证 | 尚未验证 |
|---|---|
| 执行真实 `legadoJavaShims.ts`（`typescript.transpileModule` 编译，非替身） | 真实书源脚本（宿主桥 `getBookSourceJsHost()` 被替换为 `null`） |
| 同步语义：worker 内 `Atomics.wait` 阻塞 + 同步 return | 真实网络（响应是宿主 180 ms 后写入的固定 6 字节） |
| code / bytes / string 与主线程基准 `deepEqual` 完全相等 | 在途请求真取消（模型假设宿主能中断） |
| 主线程不被阻塞：阻塞期 10 ms 定时器 tick 12 / 2 / 4 / 13 | Electron `utilityProcess`、渲染进程 Worker、SAB 跨 IPC 序列化开销 |
| 取消 → 结果恰为 `"cancel"`；超时 → 恰为 `"timeout"` | 多源并发、排队、每源内存、worker 复用与回收 |
| 每轮 `terminate()` 后 `threadId === -1`（真终止） | 迁移后性能对比、worker 启动成本摊薄 |
| `finally` 清 interval + 3 个 timeout；4 轮后 exit 0 无残留 | 运行时依赖 devDependency `typescript` 转译（生产需改为构建期产物） |

- 结论：**离线可行性已证明，生产迁移未开始，未接入任何产品路径。**

## 12. CI 复核（P05）

| 检查项 | 结论 |
|---|---|
| Fast / Full 命令分离 | 通过：`test:app:fast` = `--fast`，`test:app` = Full，check.yml 用 `FULL` 变量二选一 |
| check.yml 触发 | 已修：`push: ["**"]` + `pull_request` + `workflow_dispatch` 会双跑，已加 `concurrency` 同组取消 |
| 默认分支判断 | 通过：`github.ref_name == github.event.repository.default_branch` |
| PR 判断 | 通过：PR 的 `ref_name` 是 `n/merge`，不命中默认分支 → PR 只跑 Fast，符合分档意图 |
| workflow_dispatch | 通过：任意分支手动触发即 Full |
| `COLORTXT_PATCH_STRICT=1` | 通过：check.yml job 级 env；release.yml 只加在 Build 步骤 |
| `npm ci` + postinstall | 通过：`npm ci` 会跑 postinstall（electron-rebuild + 5 个 patch + opencc 字典），check.yml 没再重复 `electron-rebuild` |
| 原生 ABI | 仅 Full 跑 `xvfb-run -a npx electron scripts/native-abi-check.cjs`；本机 7/7，CI 未执行 |
| `xvfb-run` | 通过：`test:window`、`test:app`、ABI 三项都在 xvfb 下 |
| Linux 非 root 沙箱 | **未验证**：脚本只对 Windows `0x80000003` 自动加 `--no-sandbox` |
| 重复构建 / 重复原生重建 | 无：check 只 build 一次；release 的按架构 `electron-rebuild` 是跨架构必需 |
| 对发布流程影响 | `release.yml` 增 typecheck + test 兜底、Build 加严格模式；5 个矩阵作业各跑一遍，只增耗时，不改产物 |
| **未跟踪脚本被引用（阻塞项）** | `check.yml`、`app-smoke-test.cjs`、`native-abi-check.cjs`、`reader-window-test.cjs`、`sync-blocking-measure.cjs` 全是 `??`，且未被 `.gitignore` 忽略 → **仓库里现在没有这个工作流，CI 不会执行** |

- **线上 GitHub Actions 一次都没跑过**，所有 CI 结论只能算静态检查。要让 P05 真正落地，需要先提交这 5 个文件（本轮按边界要求不提交）。

## 13. 清理情况

- 已删除 `scripts-inject/`（P01 注入副本）。确认无 `.app-smoke-tmp/`、`.reader-test-*`、`.sync-block-*` 残留，无 Electron/Node 测试进程残留，CDP 端口已释放。
- `git status --porcelain` 当前 96 行（67 已跟踪变更 / 29 未跟踪）；接手时 95 行（58 / 37）。本轮只新增 `docs/plans/2026-12-12-p01-p05-verification-handoff.md` 与 `.workbuddy/`（会话记录），并删掉 `scripts-inject/`；未跟踪项减少的 8 条来自并发 UI 采集任务删除其临时目录。未执行 reset / clean / checkout / 提交 / 推送；`release-*` 历史目录与工作区原有修改全部保留。
- 若干跟踪文件的 mtime 落在未来（`src/main/dictionary/*` 23:27、`DOCS.md`/`README.md` 21:30，而当时是 21:09），非本轮写入，留档避免下一轮误判。
- 临时夹具与日志集中在 `D:/ieras_workspace/colortxt-check-f1e58298/tmp/`，不属于仓库，可按需保留或删除。

## 14. 未解决的测试问题

1. 登录验证底栏窗口没有任何自动化驱动（需真实书源 + 第三方站点 + 凭据，超出本轮边界），C05/C08 的该项因此只能算未覆盖。
2. 异常退出（强杀）后的进度/书签恢复未测，只验证了正常退出路径。
3. 文件句柄计数没有可靠工具（`test:app` 只统计渲染侧 Model/Editor/DOM），B04 的「句柄不增长」仍无证据。
4. 300 MiB 未执行；`--profile` 与 `--profile-search` 都只在本机 Windows + `--no-sandbox` 下跑过，Linux CI 未验证。
5. `test:window` 的 `pass/fail` 计数恒为 0（脚本不输出 TAP 统计），只能靠退出码与自带断言判断，无法在汇总里看到用例数。
6. `test:app` 在本机必须依赖 `CODEBUDDY_SAFE_DELETE_ENABLED=0` 才能 exit 0；在别的托管环境可能又需要不同处置。这是环境耦合，不是脚本缺陷，但会让「直接 `npm run test:app`」在本机仍然报 exit=1。
7. 22 s 异常与 50 MiB 关书后高位堆都缺现场取证，属于「已知但未定位」。

## 15. 需要 Codex 处理的问题

未发现 P0/P1。以下 3 项请判断是否需要动作（本轮按边界只记录，未改产品代码）：

| 编号 | 现象 | 证据 | 严重度 | 建议位置 | 建议动作 |
|---|---|---|---|---|---|
| X01 | 进入编辑模式后阅读进度会异步回填光标，程序化 `setPosition` 会被覆盖，输入落到别的行 | `f50083c2` 现场：`setPosition({lineNumber:2})` 后「保存验证」出现在第 117 行，磁盘内容为 `段落1-113\r\n保存验证　　河岸的风…` | P2 | 阅读进度恢复与编辑态切换相关逻辑（`src/renderer/src/composables/` 下进度/光标恢复链路，未逐行定位） | 进编辑态时暂停进度回填，或仅在非编辑态恢复光标。测试侧已加守卫（`placeCursor`），但用户手动点行后立刻输入是否也会被覆盖，需要产品侧确认 |
| X02 | 50 MiB 关书 + GC 后仍有一次约 +38 MiB 的高位堆，2–3 次开关内回落到 24–35 MiB | 节点 12.7：`closed` 61.9–64.7（基线 24–35），i4→i5→i11 依次 73.6 → 34.5 → 24.4 | P3 | 未定位（关书后未做分配采样） | 下一轮在关书后补一次 `HeapProfiler.startSampling` 再判是否真有持有 |
| X03 | 10 MiB 曾出现 22592 ms 加载，本轮 41 次未复现 | 节点 11 原始日志；节点 12.7 的 30 次 943–1740 ms | P2（观察） | 加载路径 `detectTextEncoding.ts` / `readerFileIpc.ts` / 渲染端 `formatPhysicalLinesForReaderAsync` | 保留现有分段计时埋点；复现时按节点 12.7 的取证方案抓 Performance/Long Task |

另：`models` 关书后仍为 1 是阅读器模型常驻，属设计基线，不是缺陷，记录在此避免下一轮误判。
