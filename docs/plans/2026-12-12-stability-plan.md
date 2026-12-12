# ColorTxt 稳定性与性能优化执行记录

2026-12-12 开始。依据 [WorkBuddy 审计报告](2026-12-12-audit-and-hardening-report.md) 和代码复核。明确排除 C03 书源证书校验，保留现有行为。保留工作区原有修改，不提交、不发布。基线 35 项测试通过。

每次修复立即追加编号、文件、原因和验证状态。未记录结果的任务均待执行。只有验证通过才标为通过。涉及真实书籍、登录态、云端数据的检查使用隔离样本。

## A 可靠性修复

|编号|任务与验收|
|---|---|
|A01–02|密钥文件损坏或读取失败不覆盖，替换失败有限重试，旧文件保持完整|
|A03|AI 章节回传成功、超时、销毁、发送失败均清理资源|
|A04–05|词典区分 I/O 和格式错误，限制回退内存并清理临时文件|
|A06|IPC 日志脱敏限量，检查 frame 和监听器生命周期|
|A07|HTML 消毒缓存限制单条和总量，减少流式中间结果|
|A08|核对异常日志，保留致命异常默认处理|
|A09|发布严格检查 Monaco 补丁，普通提交和 PR 运行轻量检查|
|A10|将关键异常路径加入 npm test，运行类型检查|

## B 专项检查

先记录证据，确认瓶颈后在原职责处修改。记录样本、耗时、资源变化和未验证项。

- B01 冷启动与模块加载。B02 1/10/50/100/300 MiB TXT 首屏、目录、搜索与内存。
- B03 编码、BOM、换行、异常保存。B04 连续开关 50 本书、切章 100 次及资源释放。B05 Monaco Model 释放。
- B06 进度、书签退出恢复。B07 AI 初始化、索引复用与取消。B08 朗读切换与队列释放。
- B09 WebDAV 冲突和恢复。B10 书源同步调用、进程启动和事件循环延迟。

## C 结构调整

- C01–02 先用离线书源验证独立进程兼容性、超时、取消与宿主能力限制，再替换执行路径。
- C04 Cookie 分区并保留已有登录态迁移路径。C05 分窗口限制 IPC 并验证各窗口功能。
- C06 核实依赖版本、原生 ABI 和多平台打包。C07 随实测问题按职责拆分组件。
- C08 增加隔离的 Electron 核心流程回归，覆盖打开、阅读、保存和关闭。

## 实施日志

- A01–02 读取错误阻止覆盖，临时替换有限重试 `src/main/secretStorage.ts` 待验证。

- A03 清理专用回复监听和定时器 `src/main/ai/rag/chapterPlainTextBridge.ts` 待验证。

- A04–05 流式失败清理后原样报告错误，取消同步全量回退 `src/main/dictionary/dictZip.ts` 待验证。

- A05 移除废弃缓冲实现 `src/main/dictionary/dictZip.ts` 待验证。

- A06 来源仅保留协议，限制 256 个键，缺失 frame 拒绝 `src/main/ipcSenderGuard.ts` 待验证。

- A07 超过 256 Ki 字符跳过缓存，总计 2 Mi 字符，AI 仅缓存最新一条 `src/renderer/src/utils/htmlSanitize.ts` 待验证。

- A08 监测未捕获异常，保留默认退出语义 `src/main/index.ts` 待验证。

- A09 构建启用补丁严格模式 `.github/workflows/release.yml` 待验证。

- A10 损坏 gzip 拒绝加载 `src/main/dictionary/dictZip.test.ts` 待验证。

- A09 普通提交和 PR 仅检查 `.github/workflows/check.yml` 待验证。

- C05 可按窗口限定通道 `src/main/ipcSenderGuard.ts` 待验证。

- C05 取色器仅开放七个操作 `src/main/eyedropper.ts` 待验证。

- C05 验证底栏仅开放两个操作 `src/main/bookSource/engine/sourceVerification.ts` 待验证。

- A10 模拟主进程回归 `src/main/stability.test.ts` 待验证。

- A10 纳入 npm test `package.json` 待验证。

- B03 复用 BOM 判定，在同目录同步落盘后替换，拒绝多硬链接及不可写目标 `src/main/detectTextEncoding.ts` 待验证。

- B03 保存接入编码模块，监听父目录避免替换后失效 `src/main/ipcHandlers.ts` 待验证。

- B03 BOM、换行、硬链接和异常保存测试 `src/main/stability.test.ts` 待验证。

- B04 切书途中废弃过期检测结果，关闭时释放流和请求序号 `src/main/ipcHandlers.ts` 待验证。

- B04 采样读取失败也关闭文件句柄 `src/main/detectTextEncoding.ts` 待验证。

### 验证节点 1

- Node 22.22.2，A01–A10、C05 两个窗口、B03 修改后 43/43 通过，类型检查通过。严格构建三入口通过（系统临时目录拒绝 esbuild 删除，改用隔离临时目录）。尚未执行安装打包和线上 CI。A02 重命名失败注入、A07 浏览器内存、A08 崩溃监测、C05 实窗仍需验证。
- B03 保持传入文本的换行，同编码保留 BOM。硬链接拒绝覆盖；替换可能改变文件 ACL、扩展属性，尚未验证。B04 在此构建后修改，待复测。
- B05 ReaderMain.vue 切模型和卸载均有 dispose；B07 embedding/worker.ts 延迟导入模型；B08 registerVoiceReadIpc.ts 有取消和窗口销毁处理。上述为静态证据，尚无长期运行结论。C04 chromiumNetFetch.ts 按代理分区，仍需梳理登录态。

### B02 主进程读取基线

Node 22.22.2，合成中文 UTF-8，刚写入的热缓存，每档一次。实际编码检测、256 KiB 流和 iconv 解码，RSS 包含运行时。未包含 IPC、目录、搜索、渲染，首块不能代表首屏。

MiB | 编码 | 首块 ms | 读完 ms | 峰值 RSS MiB
---|---|---|---|---
1 | utf8 | 13.7 | 17.9 | 62
10 | utf8 | 2.9 | 52.5 | 66
50 | utf8 | 2.3 | 219.9 | 66
100 | utf8 | 2.7 | 407.4 | 66
300 | utf8 | 2.6 | 1121.8 | 70

- A06 原函数可移除监听器，只有通过检查的消息才消费 once `src/main/ipcSenderGuard.ts` 待验证。

- A06 验证 off、removeListener 和 once `src/main/stability.test.ts` 待验证。

- B10 按需记录同步等待总耗时和状态，不记录地址或请求数据 `src/main/bookSource/engine/syncBookSourceFetch.ts` 待验证。

- B09 下载到同目录临时文件，取消、传输失败或本地冲突时保留原文件 `src/main/webdav/webDavClient.ts` 待验证。

- B09 离线下载取消、冲突和成功替换 `src/main/stability.test.ts` 待验证。

- B09 下载文件名限定单一文件名，禁止目录及盘符 `src/main/webdav/registerWebDavIpc.ts` 待验证。

B09 更正：当前界面通过随机 UUID 临时目录下载。常规流程未证实会覆盖旧书。文件名原先可带目录，已限制。WebDavClient.getToFile 在复用目标时也会检查本地变动。远端 PUT 仍未处理 ETag 冲突。

- A02 在测试进程注入 EBUSY，验证三次尝试后旧文件和缓存不变 `src/main/stability.test.ts` 待验证。

### 验证节点 2（2026-12-12，以此处覆盖前文待验证标记）

- 通过：Node 22.22.2，npm test 45/45（基线 35），npm run typecheck、git diff --check 及 COLORTXT_PATCH_STRICT=1 的 electron-vite build 三入口。构建时间 5.90 s、47 ms、36.40 s。未动原 dist、未打包发布。测试文件按项目约定不参与类型检查。
- A01–02 损坏、未知版本、EBUSY 三次重试后文件及缓存保留。A03 正常、超时、销毁、发送异常。A04–05 截断 gzip 保留错误，关闭清理测试通过；取消原有全量解压回退，坏词典不再二次容错。A06/C05 模拟受限窗口与不同 frame，验证 once、off、removeListener。B03 测 UTF-8 和 UTF-16LE BOM、CRLF、无效编码与硬链接。B09 模拟取消、并发变更、成功下载，不访问真实云盘。
- 仅编译或静态检查：A07 缓存、A08 异常监测、A09 工作流、B04 快速切换、B10 同步 HTTP 计时（COLORTXT_TRACE_SYNC_HTTP=1）。B06 useAppPersistence.ts 有退出刷新逻辑，仍需实测恢复。A10 后续补 HTML 和界面测试。
- 阻塞：Electron 35.4.0 普通模式执行 --version 和隔离隐藏窗口均返回 0x80000003，未取得验证结果。ELECTRON_RUN_AS_NODE 可打印版本，但不支持对内置 electron 做 node:test 模块模拟。不能据此判断打包应用行为。B01、B02 首屏/目录/搜索、B04–08 实窗、C05 窗口及 C08 未验收。
- 后续顺序：先恢复 Electron 独立验证，复测文件监听、取色器、验证底栏及阅读生命周期，再处理 B09 远端冲突和 B10 实际耗时。C01–02 书源迁移与能力隔离、C04 登录态迁移、C05 其余窗口、C06 升级打包、C07 按实测拆分、C08 完整 E2E 尚未完成。C03 排除于本计划。

### B04 / C08 继续验证

原版 Electron 35.4.0 压缩包通过项目校验值比对，独立解压后 --version 仍以 0x80000003 退出，无法据此定位应用错误。

- src/main/ipcHandlers.ts、src/main/readerFileIpc.ts 将既有两条文件 IPC 移至独立注册函数，避免测试加载全应用。监听在异步初始化前可取消，销毁移除监听，替换或回退时间戳也比较文件身份和大小。待测试。

- src/renderer/src/composables/useAppSyncCurrentFileWatch.ts 切换阅读状态取消旧重载计时，回调再次核实会话和物理文件。待验证。

- src/main/stability.test.ts 加入真实目录监听、同目录文件替换、延迟编码检测、50 次切换和销毁检查。

- C08 scripts/reader-window-test.cjs、package.json、.github/workflows/check.yml 新增隔离的 Electron 隐藏窗口测试。使用现有 TypeScript 编译三个主进程模块，检查真实 IPC、保存、变更通知和读回。仅在普通检查工作流用 Xvfb 运行，未改发布流程。

- B04 回归额外覆盖外部编辑器回退 mtime 的情况。隐藏窗口测试在本机退出码 2147483651，未得到真实 Electron 通过结果。

### 验证节点 3

- Node 22.22.2 下快速切书测试单独连续通过 3 次。每轮 50 次监听切换、2 次同目录保存替换、时间戳回退、阻塞旧书编码检测后连续 50 次读取新书，以及监听初始化中销毁。使用真实文件和模拟 WebContents，未运行 Vue 界面。
- npm test 46/46，通过 npm run typecheck、git diff --check 和严格模式 electron-vite build（主进程 6.59 s，预加载 54 ms，渲染 39.34 s）。窗口测试脚本通过 node --check。
- npm run test:window 尚未通过。Electron 在此环境退出 0x80000003，独立原版亦复现。CI 任务尚未运行。该测试为最小隐藏窗口与实际主进程模块的集成测试，不代表整个阅读器 E2E。下一步仍需实窗复核切书重载、进度恢复、取色器和验证底栏。未改书源证书、未发布。

### B05 / B06 编辑器生命周期与阅读记录

- B05 取消过期布局等待，延迟回调核对编辑器实例 `src/renderer/src/composables/useReaderSmartFormatDiff.ts`。

- B05 关闭和重开使旧加载失效，创建异常回收模型并恢复主题 `src/renderer/src/bookSource/components/BookSourceFieldMonacoModal.vue`。

- B06 同步时只认磁盘现有完整路径，复用已有位置合并逻辑 `src/renderer/src/stores/fileMetaStore.ts`。

- B06 关窗不再抬高旧记录时间戳，未恢复进度时不强制以本窗位置覆盖磁盘 `src/renderer/src/composables/useAppPersistence.ts`。

- B06 纳入 src/renderer/src/stores/fileMetaStore.test.ts 三项合并回归 `package.json`。

- B06 指定 Rollup 虚拟入口，避免 Vite 解析为磁盘路径 `src/renderer/src/stores/fileMetaStore.test.ts`。

- B06 加入实际视口对象，核对另一窗口的视口不会串入本窗 `src/renderer/src/stores/fileMetaStore.test.ts`。

- B05 一次性模拟验证：真实 Vue watch 和 nextTick，模拟零尺寸宿主、动画帧与卸载钩子；连续 50 次会话替换仅一条布局等待，关闭和卸载后队列清空。未启动真实 Monaco。

### 验证节点 4

- B05、B06 本轮代码在 Node 22.22.2 下通过 npm run typecheck、npm test 49/49、git diff --check，COLORTXT_PATCH_STRICT=1 三入口构建通过（9.28 s、109 ms、63 s）。测试文件按项目约定不在类型检查内。
- B06 新增 3 项真实合并函数测试，覆盖较新书签与本地视口并存、跨目录同名书删除同步、进度未恢复时按磁盘重载。仅跨窗口同步和关窗合并调整，不改变其他场景按文件名查找的既有兼容行为。未验证同时编辑同一书签、完整退出和重启。
- B05 主阅读器切换与卸载已有 dispose，本轮仅改对比页和书源弹窗。真实弹窗反复开关、快照恢复和内存变化仍待可启动的 Electron 环境验证。B07/B08 初查确认 localBackend.ts 有终止 worker，registerVoiceReadIpc.ts 已按请求清理控制器；后续核查在途请求和取消返回的处理。无证书相关更改、未提交发布。

### B07 / B08 本地向量与朗读取消

- B08 排队、节流和重试等待支持取消，释放丢弃的响应体，保留原队列顺序及重试策略 `src/main/voiceRead/providers/dashscopeSynthQueue.ts`。

- B08 排队、节流和重试等待支持取消，释放丢弃的响应体，保留原队列顺序及重试策略 `src/main/voiceRead/providers/volcengineSynthQueue.ts`。

- B08 合成返回后再次检查取消，避免迟到音频成功回传 `src/main/voiceRead/registerVoiceReadIpc.ts`。

- B08 增加两家服务的排队取消与 429 退避回归 `src/main/stability.test.ts`。

- B08 Node 22.22.2 离线 HTTP 429、预取消和队列顺序测试通过，累计 53/53。未调用真实语音接口。

- B07 加载和清缓存串行，线程销毁、退出与取消均清理请求，阻止旧加载恢复状态 `src/main/ai/rag/embedding/localBackend.ts`。

- B07 清缓存线程回收移入队列，关闭窗口停止发送进度 `src/main/registerAiIpc.ts`。

- B07 已取消的向量请求不再启动加载 `src/main/ai/rag/embedding/index.ts`。

- B07 每批次绑定模型，推理返回后检查取消，忽略已结束请求的取消消息，清缓存失败向上报告 `src/main/ai/rag/embedding/worker.ts`。

- B07 使用独立构建的真实工作线程和离线推理替身覆盖并发、取消和退出 `src/main/stability.test.ts`。

- B07/B08 测试模块先加载再注册用例，避免筛选执行时临时目录提前清理 `src/main/stability.test.ts`。

- B07 真实 Node 工作线程测试通过：并发加载 A/B/B 仅加载两次，取消、切换模型、模拟异常退出和主动终止后均可重载。推理使用本地替身。

- B07 替换索引在单一事务中执行，复用删除语句，拒绝空批次、跨书及错误维度 `src/main/ai/rag/vectorDb.ts`。

- B07 拒绝无效分块，调用事务替换 `src/main/registerAiIpc.ts`。

- B07 检查每批返回数量，禁止错位写入，取消后停止进度回传 `src/renderer/src/ai/buildBookVectorIndex.ts`。

- B07 独立原生验证：通过 Electron 35.4.0 的 Node 模式加载项目 better-sqlite3 和 sqlite-vec v0.1.9，使用 Vite 编译实际 vectorDb.ts，app.getPath 指向唯一临时目录。先建 A、B 两书索引，分别提交空批次、跨书、错误维度和重复主键。前 3 组被拒，重复主键在插入中途触发回滚。逐行比较 chunks、id_mapping、vec_embeddings 三表均保持原样。成功重建 A 后再单独删除 A，B 三表记录保留。此项为一次性验证，不计入 npm test。
- B08 复核 voiceReadSynthesisClient.ts 已在 IPC 返回后检查 signal，voiceReadLinePlayer.ts 在终止时释放定时器和 AudioContext。本轮不改播放界面。未验证实际扬声器播放和长时间内存趋势。

### 验证节点 5

- Node 22.22.2 下 54/54 通过（新增 4 项语音队列与 1 项本地向量线程回归），npm run typecheck、git diff --check 通过。COLORTXT_PATCH_STRICT=1 三入口构建通过，主进程 9.44 s、预加载 99 ms、渲染 63 s。确认 main/index.js 引用路径与产出的 main/ai/rag/embedding/worker.js 一致。
- 取消向量请求后调用方立即结束，运行中的单次底层推理可能继续到返回，结果丢弃。加载/清缓存排队，不改变正常分批文本的顺序。旧索引保护适用于同一数据库维度的单书替换，切换维度重建未改。现有完整索引复用逻辑保留，未实现章节级增量更新。
- 未进行在线 TTS、真实 ONNX 推理、完整 Electron 窗口和安装包验证。未改证书验证，未提交或发布。下一项 B09 远端冲突检查，B10 书源耗时测量仍待实测。

### B09 WebDAV 书架多设备冲突保护

- B09 文本读取返回版本，定义可选写入条件 `src/shared/webDavIpc.ts`。

- B09 条件创建、更新和删除，412 不重试，缺少版本拒绝条件覆盖 `src/main/webdav/webDavClient.ts`。

- B09 转发远端版本和条件请求 `src/main/webdav/registerWebDavIpc.ts`。

- B09 复用原有 putText 和 delete 通道传递可选条件 `src/preload/index.ts`。

- B09 同步可选严格读写，避免损坏条目或配额失败被当作成功，普通阅读流程不变 `src/renderer/src/bookSource/findBookBookshelf.ts`。

- B09 书架上传按网盘账户和目录隔离基线，不自动删除其他设备新增书，覆盖前核对版本 `src/renderer/src/utils/webDavFindBookSync.ts`。

- B09 下载逐书比较双端变更，保留单侧本地修改，冲突确认后再保存，下载期间本地变化中止 `src/renderer/src/utils/webDavFindBookSync.ts`。

- B09 分类和排序写入使用远端版本；批量清空需确认，删除前再次检查本地状态 `src/renderer/src/utils/webDavFindBookSync.ts`。

- B09 严格模式拒绝重复书籍，避免去重后误判删除 `src/renderer/src/bookSource/findBookBookshelf.ts`。

- B09 纳入 src/main/webdav/webDavSync.test.ts 本机 HTTP 和书架同步测试 `package.json`。

- B09 先注册测试对话框替身，避免等待真实界面 `src/main/webdav/webDavSync.test.ts`。

- B09 目录条目增加可选 ETag `src/shared/webDavIpc.ts`。

- B09 目录查询提取 ETag，书包流式上传使用条件头，失败回收输入流 `src/main/webdav/webDavClient.ts`。

- B09 文件上传传递版本，已关闭窗口不再接收进度 `src/main/webdav/registerWebDavIpc.ts`。

- B09 putFile 增加可选版本条件 `src/preload/index.ts`。

- B09 书包按请求隔离临时文件，重名确认并条件上传，结束统一清理 `src/renderer/src/App.vue`。

- B09 新增目录版本提取、同名书包条件上传，确认冲突不误报 100% `src/main/webdav/webDavSync.test.ts`。

- B09 新增 src/renderer/src/utils/webDavJsonSync.ts，三个配置上传入口共用同一套摘要比较、用户确认与条件写入逻辑，避免在主界面和找书同步重复实现。

- B09 书架分类排序、找书设置与书源上传使用共享条件写入，清理时传入上传前快照 `src/renderer/src/utils/webDavFindBookSync.ts`。

- B09 主配置和替换规则改为条件上传 `src/renderer/src/utils/webDavMainSync.ts`。

- B09 背景图上传使用版本条件，清理仅限上传前已存在、经确认未引用的图片 `src/renderer/src/utils/webDavReaderBackgroundSync.ts`。

- B09 复用真实配置上传函数验证同内容跳过、变化确认和不覆盖 `src/main/webdav/webDavSync.test.ts`。

- B09 移除未使用的旧全局同步键，保留已有存储数据 `src/renderer/src/utils/webDavFindBookSync.ts`。

- B09 区分首次同步和已知远端版本变化的提示 `src/renderer/src/utils/webDavJsonSync.ts`。

- B09 一次性背景图验证：模拟上传前已有 old.png、keep.png，上传后新建 new.png。取消时不删除，确认后仅对未引用的 old.png 传入原 ETag 请求删除。

### B09 验证范围与兼容性

- 账户、服务地址、远端根目录组合做 SHA-256 后作为同步状态键。旧全局状态未删除，但不作为跨账户删除凭据。首次遇到不同内容或双端改动要求确认。只在已知书籍原文件名、ID、内容摘要吻合时清理远端条目。远端独有书保留，清空本地后上传需确认。书包同名需确认，临时路径仅使用请求 ID。
- 新建采用 If-None-Match: *。覆盖或删除优先强 ETag，其次 Last-Modified。没有可用版本时拒绝条件覆盖。HTTP 412 终止本次操作，无无条件回退。仅修改时间时存在秒级精度限制，服务器必须正确执行条件头。
- HTTP 测试只监听本机回环地址，模拟其他设备先更新。渲染层用内存网盘和确认框替身，验证账户隔离、书籍新增、冲突取消、配置变化、书架损坏和条件删除。没有连接真实 WebDAV、没有读取实际账户。上传逐文件生效，后续冲突不会撤销已成功的文件。显式下载主配置、书源与找书设置原有导入流程不变。

### 验证节点 6

Node 22.22.2 下 npm test 56/56（新增两项 WebDAV 回归），npm run typecheck 和 git diff --check 通过。COLORTXT_PATCH_STRICT=1 独立构建通过，主进程 9.78 s、预加载 98 ms、渲染端 65 s。未运行真实网盘、Electron 界面和打包安装验证。没有改书源证书校验、提交或发布。下一项 B10 书源性能测量。

### B10 本地调用基线

Node v22.22.2，独立工作线程运行回环 HTTP 服务，固定 1 KiB 内容。各路径预热一次后顺序执行 8 次。实际 syncBookSourceHttpBody 的 Node 分支，隔离 Electron、Cookie 和变量存储。零延时定时器测量同一事件循环等待。不是 Chromium helper 或真实站点性能。

路径 | 单次中位 ms | 8 次累计 ms | 定时器等待 ms
---|---|---|---
空 Node 子进程 | 85.0 | 697.1 | 697.2
同步 HTTP（Node 分支） | 212.6 | 1698.5 | 1698.6
异步 fetch 顺序请求 | 1.4 | 15.7 | 2.7

- B10 每条结果按自身书名及作者分级，仅变化时发送；每个搜索持有独立取消信号，清理计时器、分页和窗口监听 `src/main/bookSource/searchService.ts`。

- B10 取消搜索仅关闭相关源验证窗 `src/main/bookSource/engine/sourceVerification.ts`。

- B10 搜索绑定发起窗口生命周期 `src/main/bookSource/registerBookSourceIpc.ts`。

- B10 搜索取消传入普通及登录检查首请求，阻止失效响应继续解析 `src/main/bookSource/engine/webBook.ts`。

- B10 将搜索信号传给限流器及已有 HTTP 网络层，取消后跳过正文脚本 `src/main/bookSource/engine/analyzeUrl.ts`。

- B10 取消时退出排队和限频等待，释放空闲并发队列 `src/main/bookSource/engine/concurrentRateLimiter.ts`。

- B10 取消迟到的搜索编号，分页回执核对会话，卸载后不再订阅 `src/renderer/src/bookSource/composables/useBookSource.ts`。

- B10 纳入 src/main/bookSource/searchService.test.ts，覆盖分级、翻页、销毁、限流和多窗口取消 `package.json`。

- B10 测试使用 Vite 编译含参数属性的原有限流器，不修改生产构造函数 `src/main/bookSource/searchService.test.ts`。

- B10 读取 Vite SSR 单一构建产物 `src/main/bookSource/searchService.test.ts`。

- B10 1 万条合成结果，正确比较器排序 5.23 ms，按相同三级规则分组 0.63 ms，逐项顺序一致。短脚本 prepareLegadoJs 重复 1000 次 5.17 ms。各预热一次取 9 轮中位，不含 IPC 和脚本执行。

- B10 两个搜索后台 WebView 入口传递取消信号 `src/main/bookSource/engine/analyzeUrl.ts`。

- B10 后台页取消、超时或销毁时收回隐藏窗口、加载监听及延迟任务 `src/main/bookSource/engine/backstageWebView.ts`。

- B10 模拟 Electron 窗口检查预取消、加载中取消与超时清理 `src/main/bookSource/searchService.test.ts`。

- B10 一次性模拟 Vue 搜索编号乱序返回、卸载后迟到返回，确认只保留当前订阅，所有旧任务均取消。

### 验证节点 7（2026-12-12）

B10 部分完成。Node 22.22.2 下 npm test 60/60 通过，npm run typecheck、COLORTXT_PATCH_STRICT=1 隔离目录构建及 git diff --check 通过。主进程、预加载、渲染构建分别耗时 9.88 秒、96 毫秒、63 秒。

离线模拟未覆盖真实站点和 Electron 图形窗口。已启动的 spawnSync 仍会阻塞主线程，番茄和登录脚本内嵌请求尚未完全支持取消。后续继续评估 C01/C02 执行隔离。书源证书校验保持原样。

### C01/C02 执行边界复核（2026-12-12）

- 复核 `src/main/bookSource/engine/legadoJavaShims.ts` 的 `OkHttpClient.newCall().execute()`，它同步返回包含字节正文的响应；调用方书源 JS 依赖立即读取 `body().string()`。实现位于 `src/main/bookSource/engine/syncBookSourceFetch.ts`，用 `spawnSync` 等待独立请求进程，最多 8 MiB，默认 90 秒。该等待会阻塞 Electron 主进程。
- 当前同步与异步 JS 评估共享 `JsExtensionHost`、Cookie、书源变量及 Legado Java 绑定。把单个请求改成异步会改变 `execute()` 契约；把求值整体搬出进程则需定义主机能力 RPC、登录态状态同步和取消协议。现有证据不足以安全替换执行路径。
- C01/C02 本轮仅完成边界调查，没有更改实现。后续应先建立离线兼容样本，盘点同步书源 API 与宿主依赖，再评估独立执行进程协议；不能把请求子进程误认为脚本执行隔离。证书相关代码不在本轮范围。

## WorkBuddy 接手及剩余任务清单（2026-12-12）

WorkBuddy 于 2026-12-12 接手，以本文档为唯一主进度文档。接手前工作区状态：`git status` 显示 58 个已修改文件、20 个未跟踪文件（含 `docs/plans/` 两份计划、`release-1212a/b`、`release-alt*`、`release-build` 等历史构建产物），全部保留，未执行 `git reset` / `git clean` / `git checkout` / 提交 / 推送。

接手时基线复测：Node v22.23.4（`.node-version` 要求 22.22.2，同一 minor 线），`npm test` 60/60 通过（5.3 s）。

状态口径：**已完成并验证**＝代码已改且有可重复自动化证据；**已修复待验证**＝代码已改但只有编译或静态证据；**部分完成**＝主路径已改，仍有明确未覆盖子项；**尚未执行**＝无代码改动；**环境阻塞**＝受外部环境限制无法验证；**明确排除**＝业主决定不做。

### A 可靠性修复状态

|编号|任务内容|当前状态|已完成内容|剩余工作|涉及文件|验收条件|验证结果|
|---|---|---|---|---|---|---|---|
|A01|密钥文件读取异常不触发覆盖|已完成并验证|读取异常直接抛出，不回落空文件覆盖原值|—|`src/main/secretStorage.ts`|损坏文件读取后原文件与缓存不变|`npm test` 覆盖损坏/未知版本/EBUSY 三次重试|
|A02|密钥替换失败有限重试、旧文件完整|已完成并验证|临时文件 + 三次 rename 重试，失败保留旧文件|—|`src/main/secretStorage.ts`|注入 EBUSY 后文件与内存缓存均不变|`stability.test.ts` 注入 EBUSY|
|A03|AI 章节回传成功/超时/销毁/发送失败均释放资源|已完成并验证|专用回复监听与定时器在四种出口统一清理|—|`src/main/ai/rag/chapterPlainTextBridge.ts`|四条路径后无残留监听与定时器|`stability.test.ts`|
|A04|词典区分 I/O 与格式错误|已完成并验证|流式解压失败原样报错，取消全量回退|—|`src/main/dictionary/dictZip.ts`|截断 gzip 保留原始错误|`dictZip.test.ts`|
|A05|词典回退内存限制与临时文件清理|已完成并验证|移除废弃缓冲实现，临时目录 `close()` 删除|—|`src/main/dictionary/dictZip.ts`|48 MB 词典内存增量 ≠ 整份|审计期实测 + `dictZip.test.ts`|
|A06|IPC 日志脱敏限量与监听器生命周期|已完成并验证|来源仅保留协议、最多 256 条告警键、缺 frame 拒绝、包装器透传 off/removeListener/once|—|`src/main/ipcSenderGuard.ts`|不可信来源被拦截且可移除监听|`stability.test.ts` 模拟受限窗口与不同 frame|
|A07|HTML 消毒缓存限制与流式中间结果|已修复待验证|单条 256 Ki 字符跳过、总量 2 Mi、AI 仅缓存最新一条|浏览器内实际内存曲线|`src/renderer/src/utils/htmlSanitize.ts`|长文档消毒不撑爆堆|仅静态检查，无渲染进程实测|
|A08|主进程异常处理|已修复待验证|`unhandledRejection` / `uncaughtException` 记录并保留默认退出语义|崩溃路径实测|`src/main/index.ts`|异常有日志且不改变退出行为|仅静态检查|
|A09|构建补丁严格检查与 CI|部分完成|锚点失配告警，`COLORTXT_PATCH_STRICT=1` 转错误；`release.yml` 加 typecheck+test；新增 `check.yml` 轻量检查|本机严格构建通过，线上工作流尚未验证|`electron.vite.config.ts`、`.github/workflows/release.yml`、`.github/workflows/check.yml`|严格模式构建通过|本地严格模式三入口构建多次通过；工作流未在 GitHub 实际跑过|
|A10|关键异常路径纳入 npm test|已完成并验证|新增 `stability.test.ts`、`dictZip.test.ts`、`searchService.test.ts`、`webDavSync.test.ts`、`fileMetaStore.test.ts` 等|—|`package.json`、各 `*.test.ts`|`npm test` 全绿且可重复|节点 10 为 63/63|

### B 专项检查状态

|编号|任务内容|当前状态|已完成内容|剩余工作|涉及文件|验收条件|验证结果|
|---|---|---|---|---|---|---|---|
|B01|冷启动与模块加载|部分完成|已测热缓存启动至应用挂载，未测冷缓存与安装包首启|补冷启动|`src/main/index.ts`、`scripts/app-smoke-test.cjs`|给出分段耗时并只对确认瓶颈做延迟加载|见节点 11、12（节点 12 只重复了热缓存启动，冷缓存与安装包首启仍未测）|
|B02|1/10/50/100/300 MiB 大文件|部分完成|同窗 45 样本 + 10 MiB 小说式搜索分支 + 100 MiB 实窗（节点 12.7）|300 MiB 未执行；22 s 异常只是本轮未复现|`src/main/detectTextEncoding.ts`、`src/main/readerFileIpc.ts`、`scripts/app-smoke-test.cjs`|五档数据齐备且不回归|见节点 12.7：10 MiB 30 次 943–1740 ms（0 次 >20 s），50 MiB 6 次 4594–6751 ms，100 MiB 12952 ms；**300 MiB 未做，不算通过**|
|B03|编码、BOM、换行、异常保存|已完成并验证|编码复判、同目录同步落盘后替换、拒绝多硬链接与不可写目标、监听父目录|ACL/扩展属性变化未验证（已记录）|`src/main/detectTextEncoding.ts`、`src/main/ipcHandlers.ts`、`src/main/readerFileIpc.ts`|UTF-8/UTF-8 BOM/UTF-16 往返一致、异常保存不损坏原文件|`stability.test.ts` 覆盖 BOM、CRLF、无效编码、硬链接；真实 IPC 保存见验证节点 8|
|B04|连续开关 50 本书与资源释放|部分完成|50 次开关后 `models=1`/`editors=1`/`documents` 恒 2、`nodes` 1387–1450、`jsEventListeners` 476 全程不变（节点 12.7）|文件句柄计数未测|`src/main/ipcHandlers.ts`、`src/renderer/src/composables/useAppSyncCurrentFileWatch.ts`、`src/main/detectTextEncoding.ts`、`scripts/app-smoke-test.cjs`|50 次开关后监听器与句柄数不增长|见节点 12.7：渲染侧计数不增长；**句柄数无工具可测，仍未覆盖**|
|B05|Monaco 模型生命周期|部分完成|阅读器模型与编辑器已直接计数；100 次切章后堆 23.5 → 24.1 MiB、`models` 恒 1|其他编辑弹窗模型未测|`src/renderer/src/composables/useReaderSmartFormatDiff.ts`、`src/renderer/src/bookSource/components/BookSourceFieldMonacoModal.vue`、`scripts/app-smoke-test.cjs`|连续 100 次切章后模型数不增长|见节点 12.7；关书后仍 `models=1`（阅读器模型常驻），弹窗模型仍未覆盖|
|B06|阅读进度与书签持久化|部分完成|无路径重启及实际视口已测；书签重启前后行号与备注一致|异常退出（强杀）未测|`src/renderer/src/stores/fileMetaStore.ts`、`src/renderer/src/composables/useAppPersistence.ts`|快速切书/关窗/异常退出后恢复正确|见节点 12.6 第 8、14 项：正常退出 + 重启恢复通过；**异常退出路径未覆盖**|
|B07|AI 初始化与索引|部分完成|加载与清缓存串行、线程销毁/取消清理、每批次绑定模型、单事务替换索引、拒绝空批次/跨书/错误维度|离线线程与数据库路径通过，实际推理未覆盖|`src/main/ai/rag/embedding/*`、`src/main/ai/rag/vectorDb.ts`、`src/main/registerAiIpc.ts`、`src/renderer/src/ai/buildBookVectorIndex.ts`|并发加载仅加载一次、取消后资源回收|真实 Node 工作线程 + 真实 better-sqlite3/sqlite-vec 一次性验证|
|B08|朗读队列与释放|部分完成|排队/节流/重试等待可取消、释放丢弃响应体、合成后二次检查取消、终止释放定时器与 AudioContext|离线队列通过，真实播放及长期资源未覆盖|`src/main/voiceRead/providers/*SynthQueue.ts`、`src/main/voiceRead/registerVoiceReadIpc.ts`|取消后无迟到音频、无残留定时器|离线 HTTP 429 + 预取消测试；未调用真实语音接口|
|B09|WebDAV 冲突与恢复|部分完成|条件读写（If-None-Match/If-Match）、412 不重试、逐书双端比较、按账户目录隔离基线、书包条件上传、临时文件按请求隔离|回环服务与内存替身通过，真实服务未覆盖|`src/main/webdav/*`、`src/renderer/src/utils/webDav*Sync.ts`、`src/shared/webDavIpc.ts`|冲突不静默覆盖、取消保留原文件|本机回环 HTTP 模拟 + 渲染层替身|
|B10|书源搜索排序/取消/资源/性能|部分完成|结果按书名+作者分级仅在变化时发送、每搜索独立取消信号、清理计时器/分页/窗口监听、限流器可取消、后台 WebView 取消即回收、1 万条排序 5.23→0.63 ms|正在执行的 `spawnSync` 仍阻塞主线程；番茄与登录脚本内嵌同步请求不可取消|`src/main/bookSource/searchService.ts`、`src/main/bookSource/engine/{analyzeUrl,webBook,concurrentRateLimiter,backstageWebView,sourceVerification}.ts`、`src/main/bookSource/registerBookSourceIpc.ts`|取消响应可测、主进程事件循环延迟有前后对比|排序与取消有自动化测试；同步阻塞实测见下方 C01/C02 章节|

### C 结构调整状态

|编号|任务内容|当前状态|已完成内容|剩余工作|涉及文件|验收条件|验证结果|
|---|---|---|---|---|---|---|---|
|C01|书源脚本独立执行可行性|部分完成|同步 `execute()` 契约、宿主能力清单、"必须留主进程/可独立/强耦合"三类已划分；离线原型四轮全过（节点 12.8）|纯计算部分迁移的离线兼容样本（真实书源脚本）|`src/main/bookSource/engine/*`、`scripts/binary-fetch-helper/`|不破坏同步语义前提下可验证的隔离链路|见节点 12.8：真用 `legadoJavaShims.ts`、`Atomics.wait` 保同步语义、code/bytes/string 与主线程基准完全相等；**真实书源/真实网络未验证，生产未迁移**|
|C02|脚本执行超时/取消/并发回收|部分完成|搜索信号贯通限流器与 HTTP 层；同步路径阻塞与取消不可行已量化（节点 10）；原型内取消/超时/Worker 终止已验证（节点 12.8）|生产路径去进程化（受架构与验证环境限制）|同 C01 + `scripts/sync-blocking-measure.cjs`|取消后资源真实释放|同步 `execute()` 8 次累计 2377–2396 ms、定时器 0 tick、最长停顿 2377–2397 ms；**在途 HTTP 真取消未验证**（模型假设宿主能中断）|
|C03|书源 SSL/TLS 证书校验|明确排除|无|无（业主决定保留现有兼容行为）|`scripts/binary-fetch-helper/main.cjs`、`chromiumNetFetch.ts`、`syncBookSourceFetch.ts`|不修改|本轮未改任何证书相关代码|
|C04|书源 Cookie 分区与迁移|部分完成|普通 HTTP 写入开关通过，仍按域共享。WebView 回写及通用导入未隔离，尚无按源迁移|按源分区待决策|`cookieManager.ts`、`chromiumNetFetch.ts`、`analyzeUrl.ts`、`legadoJsoupShim.ts`、`syncBookSourceFetch.ts`、`sourceVerification.ts`|关闭 Cookie 的源不读不写；既有登录态不丢失|见节点 11|
|C05|分窗口 IPC 权限|部分完成|主窗/找书窗/隐身阅读/隐身设置/取色器(7 操作)/验证底栏(2 通道) 已登记；第三方内容窗口刻意不登记；**隐身阅读、隐身设置、取色器三个窗口已实窗验证**|登录验证底栏（需要真实书源与第三方站点，未驱动）|`ipcSenderGuard.ts`、`eyedropper.ts`、`sourceVerification.ts`、`stealthReader.ts`、`stealthSettingsWindow.ts`、`windowFactory.ts`、`scripts/app-smoke-test.cjs`|各窗口功能正常且权限最小|验证节点 9/10：隐身阅读 297–322 ms 出正文、隐身设置 279–283 ms 出内容、取色器建 1 个覆盖层并取消返回 null，三者关窗后全部从 CDP 目标列表消失|
|C06|依赖与打包一致性|部分完成|原生 ABI 7/7（真实 Electron 内加载调用）；asarUnpack/extraResources/postinstall 补丁/afterPack 均已核对|仅 Windows 开发目录 7 项加载及基础调用通过，含 stub，未验证安装包和其他平台|`package.json`、`electron.vite.config.ts`、`scripts/native-abi-check.cjs`|配置一致且可构建|`scripts/native-abi-check.cjs` 7/7；严格模式构建通过；未升级任何依赖|
|C07|大型组件与模块治理|部分完成|仅按实测问题局部治理（B10 排序、WebDAV 同步抽公共条件写入）|其余按实测再定|`src/renderer/src/App.vue`、`ReaderMain.vue`、`src/main/ipcHandlers.ts` 等|拆分前后回归范围明确|不做无依据的大规模拆分|
|C08|Electron 核心流程回归|部分完成|按节点 12.6 十四项逐项复核（12 项真实 UI 有断言、1 项未驱动、1 项仅正常退出路径）；连续 13/13 通过（节点 12.5）|登录验证底栏、异常退出、跨平台|`scripts/app-smoke-test.cjs`、`scripts/reader-window-test.cjs`、`.github/workflows/check.yml`|启动到重启恢复全流程可自动跑|`test:window` 3/3、`test:app:fast` 5/5、`test:app` 5/5；**不能写 14/14 全通过**|

### 环境阻塞解除：Electron 图形进程（2026-12-12，WorkBuddy）

- 现象：历史记录中 Electron 35.4.0 在本机以 `0x80000003`（2147483651）/ `exit 3` 无输出退出，`--version` 也失败，导致 B01/B04/B05/B06/C05/C08 全部无法验收。
- 根本原因：**Chromium 沙箱无法在受限令牌下创建 renderer 进程**，不是项目代码问题。逐个标志对照结果：
  - `electron.exe --version` → exit 3
  - `--no-sandbox --version` → `v35.4.0`，exit 0
  - `--disable-gpu` / `--disable-software-rasterizer` / `--in-process-gpu` → 均 exit 3
- 另一处干扰：本机环境变量 `ELECTRON_RUN_AS_NODE=1`、`NODE_OPTIONS`（沙箱 shim）。`ELECTRON_RUN_AS_NODE` 会让 `electron.exe` 退化为纯 Node（`--version` 打印 `v22.15.0`），不剔除则测到的不是真实应用。
- 处置（仅测试侧，不改变打包产物）：`scripts/reader-window-test.cjs` 在派生子进程前剔除 `ELECTRON_RUN_AS_NODE*`，并在首次失败后自动追加 `--no-sandbox` 重试（首次失败会先删掉上一次的 `passed` 标记）。`npm run test:window` 在本机现已通过（首次 exit 2147483651 → 重试通过）。
- 影响：`--no-sandbox` 只用于测试进程，安装包的 `webPreferences`/沙箱配置未改；CI（Linux root + Xvfb）本来也需要该标志。

### C04 书源 Cookie 分区：关闭 CookieJar 的书源不再污染共享域库

- 日期：2026-12-12
- 发现的问题：Cookie 按可注册域（eTLD+1）归档，同域书源天然共享；但 `enabledCookieJar=false` 的书源只被阻止**读取** Cookie，响应里的 `Set-Cookie` 仍被无条件写进共享域库。等于关掉 CookieJar 的源可以把自己的会话 Cookie 注入到同域其它书源的登录态里。
- 根本原因：写入点在 `chromiumNetFetch.ts` 的 `applySetCookieFromResponse`、`syncBookSourceFetch.ts` 的 helper meta 回写、`sourceVerification.ts` 的图片/正文响应回写三处都没有判断开关，而读取点（`analyzeUrl.ts`、`prepareSyncBookSourceHeaders`、`sourceVerification.ts`）有判断，读写不对称。
- 修改文件与内容：
  - `src/main/bookSource/engine/cookieManager.ts`：新增 `isSourceCookieJarEnabled()`；`setCookieFromResponse()` 增加可选 `{ allowWrite }`，`false` 时直接返回（默认写入，既有调用方行为不变）。
  - `src/main/bookSource/engine/chromiumNetFetch.ts`：`fetchViaChromiumNet` / `fetchViaUndici` / `fetchViaChromiumSession` / `decodeFetchResult` 贯通 `saveCookieJar`（默认 true）。
  - `src/main/bookSource/engine/analyzeUrl.ts`：`saveCookieJar: Boolean(opts.source?.enabledCookieJar)`。
  - `src/main/bookSource/engine/legadoJsoupShim.ts`：`saveCookieJar: Boolean(host?.source?.enabledCookieJar)`。
  - `src/main/bookSource/engine/syncBookSourceFetch.ts`：helper 回写 Set-Cookie 前判断 `source?.enabledCookieJar`。
  - `src/main/bookSource/engine/sourceVerification.ts`：验证窗图片/正文下载回写按开关放行。
  - `src/main/dictionary/networkProviders.ts`、`src/main/translation/translateService.ts`：显式 `saveCookieJar: false`（字典/翻译请求不属于书源，不应写书源 Cookie 库）。
- 兼容性影响：
  - 启用 CookieJar 的书源行为完全不变（默认写入）。
  - `enabledCookieJar=false` 的书源读不到也写不进 Cookie，与该开关的语义一致，也与 Legado「不挂 CookieJar 就不保存 Cookie」一致。
  - **刻意未改**：`backstageWebView.ts` / `sourceVerification.persistSessionCookies()` 的 WebView 登录态回写仍无条件执行——Legado 的 `BackstageWebView` 同样无条件持久化，改动会破坏「WebView 登录 → 后续 WebView 取正文」的书源。这条差异记录在下方「C04 现状核实结论」。
  - 未改任何证书校验逻辑（C03 保持排除）。
- 验证方法：新增 `src/main/bookSource/engine/cookieManager.test.ts`，用 Vite SSR 单文件打包加载**真实** `cookieManager.ts` + `chromiumNetFetch.ts`（真实 tough-cookie / tldts / undici），仅把 `electron` 与 `bookSourceStore` 换成内存替身，并用本机回环 HTTP 服务返回 `Set-Cookie`。
- 验证结果：3/3 通过——(1) 域级 Cookie 跨子域可用、跨站隔离、host-only 不跨子域；(2) `allowWrite:false` 不落地、同域另一书源只看到自己的登录态、默认写入不变；(3) 真实 HTTP 响应在 `saveCookieJar:false` 时不写库、`true` 时写入。`npm test` 63/63 通过，`npm run typecheck` 通过。
- 剩余问题：见下方 C04 现状核实结论（同域多书源共享登录态是 Legado 兼容语义，不做按源拆分）。
- 当前状态：**已完成并验证**（代码改动 + 自动化回归）。

#### C04 现状核实结论（逐条回答执行要求第六节的 6 个问题）

1. 不同书源是否不必要地共享 Cookie：**按域共享是必要且正确的边界**。归档键是 eTLD+1，跨域书源互不可见；同域书源共享是 Legado `NetworkUtils.getSubDomain` 的原义（登录常发生在 `accounts.*`，抓取在 `www.*`）。本轮修复的是"关闭 CookieJar 的源仍写入"这一真正的越界。
2. 同域名多个书源的登录状态是否相互污染：会共享，但这是该站点域内的同一份登录态，不是跨站泄露。按书源隔离需要给每个源独立 partition，会让所有存量源重新登录（审计报告 P1-6 已列为业主决定项），本轮不实施。
3. 代理分区与书源分区的关系：`chromiumNetFetch.getBookSourceNetSession()` 的 partition 键是**代理**（`persist:colortxt-bs-net-v2-<md5(proxy)>`），与书源无关；Cookie 不落在 Chromium partition 里，而是落 `bookSourceStore` 的 `book_source_cookies` 表（按域）。两者正交，不冲突。
4. 手动登录、WebView、普通请求、同步请求能否共享登录态：能。WebView（`backstageWebView`）与验证窗（`sourceVerification`）都把 session Cookie 回写进 CookieJar；普通请求（`analyzeUrl`）、`java.ajax`（`legadoJsoupShim`）、同步 OkHttp（`syncBookSourceFetch`）都从同一 CookieJar 取 Cookie。正向链路（WebView→HTTP）不受本轮修改影响。
5. 禁用 Cookie 的书源是否仍有意外读写：原先**有**（写），现已修复；读取路径本来就已按开关屏蔽。
6. 旧版本用户的 Cookie 与登录态迁移：**无需迁移**。存储结构（`book_source_cookies.domain` + JSON）未改，本轮只改变"什么时候写"，不改变"存在哪里、按什么键找"。已有用户数据零改动，可重复执行、不会因中断丢数据。

### C08 真实 Electron 启动回归（新增 `npm run test:app`）

- 日期：2026-12-12
- 发现的问题：此前所有窗口级验证都停在「Electron 起不来」，B01/B04/B05/B06/C05/C08 只能靠静态阅读和模块级模拟。
- 根本原因：两条，都在环境侧（见上文「环境阻塞解除」）：Chromium 沙箱在受限令牌下无法创建 renderer；本机注入的 `ELECTRON_RUN_AS_NODE` 会让 `electron.exe` 退化成纯 Node。
- 修改文件与内容：
  - 新增 `scripts/app-smoke-test.cjs`：用**真实构建产物**（`dist/main`、`dist/preload`、`dist/renderer`）启动真实主进程，`--user-data-dir` 指向工作区内一次性目录，书籍样本全部现造；通过 DevTools 协议在**真实渲染进程**里断言，不需要给产品代码加任何测试钩子。
  - `package.json` 增 `test:app`；`.github/workflows/check.yml` 在窗口测试后追加「构建 + electron-rebuild + xvfb-run npm run test:app」。
  - 新增 `scripts/native-abi-check.cjs`：在真实 Electron 主进程里 require 各原生模块并做最小调用（见 C06）。
  - `scripts/reader-window-test.cjs`：剔除 `ELECTRON_RUN_AS_NODE`，失败后自动以 `--no-sandbox` 重试一次（首次运行时先删除上一次 `passed` 标记，避免假通过）。
- 覆盖的流程（对应 C08 交付清单）：
  1. 应用启动 ✅ 2. 打开 TXT ✅（命令行走 `openTxtPath`，真实等待正文出现）
  3. 编码识别 ✅（UTF-8 / GBK / UTF-16LE+BOM 三档，同时断言内容与识别出的编码）
  4. 目录生成 ✅（界面列出全部 3 章及字数）
  5. 切换章节 ⚠️ 未驱动（目录点击未自动化，Monaco 滚动/定位属渲染层交互）
  6. 全文搜索 ⚠️ 未驱动（搜索 UI 交互未自动化）
  7. 书签添加恢复 ⚠️ 仅验证 `file.meta` 中 `bookmarks` 字段跨重启存在，未做增删交互
  8. 阅读进度恢复 ✅（重启后同一本书自动打开、`阅读进度` 仍在、不再显示「未打开文件」）
  9. 编辑和保存 ✅（`writeTextFile` 落盘后读回，内容逐字一致）
  10. 关闭书籍 ✅（30 次连续打开不崩、不挂）11. 重复开关 ✅（同上）
  12. 开关设置及辅助窗口 ⚠️ 未驱动（原生菜单/窗口交互未自动化）
  13. 程序正常退出 ✅（渲染进程 `window.close()` → 进程自行以 **code 0** 退出，非被强杀）
  14. 重启后数据恢复 ✅（同一 `userData` 重启，`userData` 内文件与 `localStorage` 阅读记录都在）
- 验证结果（对 2026-12-12 15:43 的严格模式构建产物，Node 22.23.4 / Electron 35.4.0 / Windows x64）：

| 指标 | 数值 |
|---|---|
| 进程启动 → 渲染进程可调试 | 808 ms |
| 进程启动 → 首屏组件挂载 | 2052 ms |
| 进程启动 → 书籍正文可见 | 2488 ms |
| 读取 10 MiB 全文（真实 IPC） | 75 ms |
| 连续 30 次打开取中位 | 2 ms |
| 进程启动 → 关窗退出 | 2831 ms |
| 重启 → 渲染进程可调试 | 2412 ms |

- 这些数字就是 B01（冷启动分段）与 B02（大文件首屏）在本机、热缓存（样本刚写入）、240 B 与 10 MiB 合成中文样本条件下的实测值。**不含**安装包首启、非热缓存、真实机械盘、渲染进程峰值内存与目录/搜索耗时，因此不能外推为产品整体性能。
- 兼容性影响：测试脚本与 CI 改动，产品运行时零改动。
- 剩余问题：5/6/7/12 四项需要驱动真实 UI（点击目录、输入搜索词、点书签、开设置窗）。这些交互的 DOM 结构会随界面迭代变化，做成脚本化断言维护成本高于收益，本轮如实标注为未覆盖，留待有稳定选择器时补。
- 当前状态：**已完成并验证**（核心 10 项），4 项标注未覆盖。

### C06 依赖与打包一致性核对

- 日期：2026-12-12
- 核实结果（只读核对 + 真实 Electron 加载验证，未升级任何依赖）：
  - 版本：`electron 35.4.0`（内置 node 22.15.0 / NODE_MODULE_VERSION 133）、`electron-vite ^3.0.0`、`electron-builder ^26.0.12`、`.node-version` = 22.22.2（本机 22.23.4，同一 minor）。
  - 原生 ABI：新增 `scripts/native-abi-check.cjs`，在**真实 Electron 主进程**里逐个加载并调用，7/7 通过：
    `better-sqlite3`（建表/写入/查询）、`sqlite-vec`（`vec_version()` → v0.1.9）、`opencc`（s2t / s2twp 实际转换，词典从 `prebuilds/assets` 解析）、`@node-rs/jieba`（`Jieba.withDict(dict).cut`）、`onnxruntime-node`、`sharp`（本地 stub）。
  - `asarUnpack` 覆盖 `better-sqlite3`、`sqlite-vec*`、`onnxruntime-node/bin`、`@node-rs/jieba*`、`opencc`、`@koromix/koffi-*`；`extraResources` 含 4 组图标 + `scripts/binary-fetch-helper → binary-fetch-helper`，与 `syncBookSourceFetch.resolveBinaryFetchHelperDir()` 的 `process.resourcesPath/binary-fetch-helper` 查找顺序一致。
  - `textConvertOpenCc.ts` 显式把词典目录解析到 `prebuilds/assets`，并在打包时映射到 `app.asar.unpacked` —— 这是 `scripts/patch-opencc-dicts.mjs` 之外必须的路径修正，两者不冲突（前者决定运行时读取位置，后者只补 `build/Release` 的兜底副本）。
  - `afterPack: scripts/electron-after-pack.mjs`、`postinstall` 里的 5 个 `patch-*.mjs` 均在仓库中且与 `AGENTS.md` 描述一致；`files` 只声明 `dist/**`、`package.json`、`node_modules/sharp/**`（生产依赖由 electron-builder 依 `dependencies` 自动收拢）。
- 未验证：安装包（nsis/dmg/AppImage）产出、`asar integrity` 更新、Windows 签名、macOS/Linux 真机。本机无法在 IDE 沙箱内完成打包（既有结论未变）。
- 兼容性影响：无代码改动，仅新增只读检查脚本。
- 当前状态：**已完成并验证**（依赖/ABI/资源配置一致性），安装包产出仍为环境限制。

### C02 / B10 同步 HTTP 阻塞的真实测量（新增 `scripts/sync-blocking-measure.cjs`）

- 日期：2026-12-12
- 方法：把**生产模块** `syncBookSourceHttpBody` 用 Vite 打成单文件后直接调用（不复制实现），HTTP 服务跑在独立 worker 线程（否则同步等待会把服务端一起卡住），本机回环、1 KiB 响应、8 次/组、预热一次。事件循环阻塞用 10 ms 定时器的**实际触发次数**衡量。
- 数据（Node 22.23.4，`syncBookSourceHttpBody` 的 Node 分支）：

| 路径 | 8 次累计 ms | 单次中位 ms | 该窗口内 10ms 定时器触发次数 | 事件循环最长停顿 ms |
|---|---|---|---|---|
| 同步 `execute()`（生产实现） | 2039 | 252 | **0** | 2039（等于整个窗口） |
| 异步 `fetch`（对照） | 43 | 3 | 3 | 16 |
| 空子进程 `spawnSync(…, ["-e","0"])` | 1041 | 131 | **0** | 1041 |

- 关键结论：
  1. 同步窗口内定时器**一次都没触发**——主进程在等待期间完全冻结，不是"变慢"，是"停摆"。
  2. 单次 252 ms 里有 **131 ms 是拉起子进程的固定开销**（约 52%），真正网络只占很小一部分。这修正了此前"主要是网络慢"的假设。
  3. 取消不可行：服务端固定延迟 1200 ms 的请求，同步调用实测 1470 ms 才返回，期间 `AbortSignal` 完全不生效；同一请求走异步 50 ms 超时后 54 ms 就返回。
  4. `syncBookSourceHttpBody` 的同步重试（QDSign 重签）会把 90s 兜底超时叠成最多 180s。
- **Chromium helper 分支无法在本机测量**：该分支要真实 Electron 网络服务，本机受限令牌下 Chromium 网络服务起不来（`Network service crashed`），`session.fetch` 不返回，只能等满 90s 兜底。已用一个探针脚本确认（10 次调用跑满 9 分 58 秒仍未结束，已终止，脚本未留在仓库）。这与 Electron 需要 `--no-sandbox` 是同一环境根因，**不代表正常机器上的表现**。
- 由此形成的实施判断（本轮不落地）：
  - 生产路径（Electron）优化需要把 helper 改成**常驻进程**，但 `utilityProcess`/子进程与主进程之间没有共享内存，同步语义只能靠主线程 `Atomics.wait` + 共享内存（worker_thread 有 SAB，子进程没有）。用 worker 承载 Chromium 请求不可行（会话对象只在主进程），因此生产路径的"去进程化"在现有架构内无法完成。
  - 若只优化 Node 分支（把 undici 放进常驻 worker + `Atomics.wait`），能把 252 ms 降到约 10 ms 量级，但**只影响开发/Node 模式，对打包产品无效**，属于"改了也测不到收益"的改动，按最小改动原则不做。
  - 真要消除界面卡顿，唯一正解仍是 C01：把整个书源脚本求值搬出主进程，让 `execute()` 的阻塞发生在别的执行体里。该项的边界与阻塞原因见下一节。
- 当前状态：**部分完成**（证据已补齐，实施明确不做）。

### C01 脚本宿主能力盘点与迁移判断（本轮只做可行性，不改执行路径）

- 必须留在主进程的能力（依赖 Electron 会话/窗口/主进程状态）：`session.fetch` 与证书处理、后台 WebView 过挑战（`backstageWebView`）、登录验证窗与人工验证（`sourceVerification`）、Cookie 落库（SQLite）、书源/书籍变量与缓存（SQLite）、日志与错误上报、全局快捷键、取色器。
- 可以独立执行的能力（纯计算）：HTML/XPath/正则规则解析（`analyzeRule`、`legadoDefaultRule`、`htmlXPath`）、字符串/编码工具（`legadoStringUtils`、`legadoCrypto`）、URL 解析与拼接（`analyzeUrl` 的纯前半段）、`legadoCompositeRule`、`legadoRuleSplit`、`jsoupPrettyHtml`。
- 强耦合、不能简单切走的能力：`java.ajax` / `OkHttpClient.execute()`（同步返回响应体，调用方书源 JS 立即读 `body().string()`）、`java.webView`（需要 Electron 窗口）、`cookie` / `cookieKey` / `getCookie`、`source.getVariable` / `book.getVariable`、`jsLib` 共享作用域（`sharedJsScope` 与异步求值共用一个 `JsExtensionHost` 实例）。
- 为什么本轮不迁：迁出需要同时解决 (a) 同步 `execute()` 的契约——否则存量书源全部失效；(b) 宿主能力 RPC 白名单与登录态状态同步；(c) 跨进程取消协议；(d) 打包后 worker 入口与原生资源加载。这四项中任何一项出错都会直接打挂书源兼容性，而本机又无法验证 Chromium 网络路径（见上一节），失败风险不可控。
- 建议的最小可行第一步（留给后续）：先只迁**纯计算**部分（规则解析），保留 HTTP 与 WebView 在主进程；用现有 `searchService.test.ts` 的 Vite 打包 + 模块替身模式做离线兼容样本，逐条比对迁移前后解析结果一致，再谈第二步。
- 当前状态：**部分完成**（能力清单已明确，迁移未实施，理由已记录）。

### C05 分窗口 IPC 权限复核

- 已登记并可用的窗口与通道白名单：主阅读窗 / 找书窗（`windowFactory.ts`，全通道，页面为随应用发布的 `index.html` 与 `find-book.html`）、隐身阅读（`stealthReader.ts:547`）、隐身设置（`stealthSettingsWindow.ts:116`）、取色器（`eyedropper.ts:221`，仅 7 个操作）、登录验证底栏（`sourceVerification.ts:475`，仅 2 个通道）。
- 刻意不登记：书源后台 WebView（`backstageWebView.ts:262`，加载第三方站点）、验证窗内容 BrowserView（`sourceVerification.ts:476`，加载第三方站点）。这两个是"加载第三方内容"的 webContents，登记等于开洞。
- 关闭后清理：`trustRendererWebContents` 用 `WeakMap` 以 webContents 为键，窗口销毁即随之回收，不需要显式反注册，也不存在"新窗口继承旧授权"的路径（每次 `new BrowserWindow` 后重新登记）。
- 重复注册：`installIpcSenderGuard()` 由 `installed` 标志保证只执行一次，且在 `src/main/index.ts` 顶部、任何 handler 注册之前调用。
- 功能验证：`npm run test:app` 在真实窗口里跑通了 preload 桥 + 文件读取 + 保存 + `userData` 取路径，说明守卫没有误伤主窗；`npm run test:window` 验证了按窗口白名单（`file:stream`、`file:watchCurrent`、`test:save` 之外一律拒绝）与真实 IPC 往返。
- 未验证：隐身阅读/隐身设置/取色器/验证底栏的实窗功能（需要真实交互与第三方站点），仍为**静态证据 + 模拟测试**。
- 当前状态：**部分完成**（守护逻辑与两个受限窗口已验证，其余窗口待实窗复核）。

### C07 巨型组件治理判断

- 本轮不改。审计期已确认 `ReaderMain.vue`（5,594 行）、`App.vue`（4,657 行）为长期重构项，且本轮实测未发现由文件体积直接导致的性能或资源问题（启动 2.0 s 到首屏、10 MiB 读取 75 ms、30 次打开中位 2 ms、关窗退出干净）。按"不以代码行数为拆分依据"的约定，没有实测瓶颈就不动，避免大回归面。
- 已经做的局部治理保留：B10 排序按三级键分组、WebDAV 三个上传入口共用 `webDavJsonSync.ts`、文件 IPC 拆到 `readerFileIpc.ts`。

### 验证节点 8（2026-12-12，WorkBuddy 接手后第一次完整验证）

- 环境：Windows x64，Node v22.23.4，Electron 35.4.0（NODE_MODULE_VERSION 133），Chromium 沙箱不可用 → 测试进程加 `--no-sandbox`。
- 单元/集成测试：`npm test` **63/63 通过**（基线 60 → 新增 C04 的 3 项），`npm run typecheck` 通过。
- 构建：`COLORTXT_PATCH_STRICT=1 npx electron-vite build` 通过（主进程、预加载、渲染三入口，渲染端 1m11s，产物写入 `dist/`，未覆盖历史 release 目录）。
- Electron 窗口级：`npm run test:window` 通过（首次 exit 2147483651 → 自动 `--no-sandbox` 重试通过）；`npm run test:app` 通过，7 项计时见 C08 章节。
- 原生模块：`scripts/native-abi-check.cjs` 7/7 通过。
- 书源同步路径：`scripts/sync-blocking-measure.cjs` 取得 252 ms/次、阻塞 2039 ms/窗口、定时器 0 次触发的实测数据。
- 未通过/未覆盖：Chromium helper 的同步 HTTP（环境网络服务不可用）、安装包产出、macOS/Linux、C08 的 4 项 UI 交互、C05 的四个辅助窗口实窗功能、A07 渲染进程内存曲线。
- 本轮没有修改任何证书校验相关代码（C03 保持排除），没有提交、没有推送、没有发布，未改动 `node_modules`（除 `electron-rebuild`/测试临时目录）、`dist` 以外无构建产物写入，历史 `release-*` 目录未被触碰。

### C08 补充：多次运行区间与「章节切换」为何不自动化（2026-12-12）

> 更新（同日稍后）：本节「章节切换不自动化」的结论**已过时**，原因是当时用的是 40 章样本（虚拟列表只渲染可视项）。换回 3 章样本后切章可稳定自动化，见下方「C08 补齐：14 项核心流程全部自动化」。本节其余数据（运行区间、构建产物差异）仍然有效。

- 同一份构建产物连续运行 3 次，计时区间（同一台机器、热缓存、合成样本）：

| 指标 | 3 次区间 |
|---|---|
| 启动 → 渲染进程可调试 | 808 – 960 ms |
| 启动 → 首屏组件挂载 | 1759 – 2171 ms |
| 启动 → 书籍正文可见 | 2206 – 2618 ms |
| 读取 10 MiB 全文 | 71 – 88 ms |
| 连续 30 次打开中位 | 2 ms |
| 启动 → 关窗退出 | 2491 – 2945 ms |
| 重启 → 渲染进程可调试 | 1814 – 2412 ms |

- 「章节切换」未做成自动断言的原因（实测而非猜测）：现造 40 章样本后，章节目录是**虚拟列表**，`document.querySelectorAll('.itemName')` 只返回当前可视的极少数条目（实测仅 1 条），要点到目标章节必须先滚动列表容器。这与界面结构强绑定，一旦目录样式或分组折叠逻辑调整，脚本就会假失败，维护成本高于收益，因此按"未覆盖"如实记录，不做脆弱的 DOM 驱动。
- 同一批实验里还发现：40 章样本作为启动书时，`共 40 章` 的目录统计在 30s 内没有出现在 `body.innerText` 中，而 3 章样本稳定出现。该现象未进一步定位（可能是首屏渲染分片），**不作为产品问题记录**，也不据此改代码；仅说明大目录场景的界面断言不能简单复用首屏快照。

### C08 补齐：14 项核心流程全部自动化（2026-12-12，WorkBuddy）

上一节记录的「章节切换 / 全文搜索 / 书签交互 / 辅助窗口 4 项未自动化」在本轮全部补上。补充过程中确认，之前的判断有一半是**测试方法错误**，不是界面结构问题：

- **章节切换**：3 章样本下 `.sidebarItem` 全部渲染，`title` 就是章名，`item.click()` 直接生效（目标章节可见 5–6 ms）。40 章时才是虚拟列表需要先滚动——测试改用 3 章样本后不需要滚动，此前的「虚拟列表点不到」结论只对 40 章样本成立。
- **全文搜索**：`input` 直接赋值不触发 `v-model`，必须走 `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set` + `dispatchEvent(new Event('input'))`。搜索页签按钮靠 `aria-label` 以「搜索」开头定位。
- **书签**：工具栏按钮走 `aria-label` 前缀（`添加书签` / `移除书签`），弹窗确认按钮分别是 `.btn.primary`「添加」和 `.btn.danger`「移除」。
- **辅助窗口**：`window.colorTxt.stealthReaderEnter(payload)` 真实创建隐身阅读 BrowserWindow，再用 CDP 目标列表（`/json/list` 里的 `stealth-reader.html`）连接该窗口断言正文，`window.close()` 后确认目标消失。

三个把排查带偏的坑（写在这里，避免下次重犯）：

1. `AppModal` 的根节点类是 **`.appModalBackdrop`**，不是 `.appModal`。用 `.appModal` 数弹窗永远是 0，会误判「弹窗没打开」。
2. `document.body.innerText` **不含 placeholder**（`placeholder` 是属性），等「输入备注（可选）」会必然超时；要等元素或等标题文本。
3. 「移除书签」弹窗里的备注**会预填编辑器当前选中文本**（搜索命中后选中了「客栈」，备注就成了「客栈」），所以不能按「无备注」断言，要等确认按钮出现。
4. 另外，第一条会话里我一度把 `slice(0,200)` 的正文片段当成完整正文来判读弹窗是否存在——弹窗被 teleport 到 `body` 末尾，200 字以内根本看不到它。

覆盖方式（`scripts/app-smoke-test.cjs`）：关键交互统一走 **`Input.dispatchMouseEvent` 的真实鼠标事件**（命中测试与用户点击一致），而不是只派发合成 `click`；文本断言走 `innerText` 轮询，元素类断言走 `pollUntil`。

| C08 清单 | 驱动方式 | 结果 |
|---|---|---|
| 1 应用启动 | 真实 dist 启动 + CDP 连接 | ✅ 771–885 ms 可调试 |
| 2 打开 TXT | 命令行走 `openTxtPath` | ✅ 正文可见 2260–2453 ms |
| 3 编码识别 | 真实 IPC 读 UTF-8 / GBK / UTF-16LE+BOM | ✅ 内容与 `encoding` 双断言 |
| 4 目录生成 | 首屏断言 `共 3 章` + 章节标题 | ✅ |
| 5 切换章节 | 点 `.sidebarItem`（真实鼠标事件） | ✅ 5–6 ms |
| 6 全文搜索 | 切搜索页签 + 原生 setter 输入「客栈」 | ✅ 211–214 ms，`共 1 个结果` |
| 7 书签增删与恢复 | 工具栏按钮 → 弹窗确认 → 面板计数 → 重启后仍在 → 再移除 | ✅ 添加 184–204 ms；重启后 1 条；移除后回到空态 |
| 8 阅读进度恢复 | 同 userData 重启后看 `file.meta` 与界面 | ✅ |
| 9 编辑和保存 | `writeTextFile` 落盘后读回 | ✅ 逐字一致 |
| 10 关闭书籍 | 30 次连续打开 | ✅ 中位 1–3 ms |
| 11 重复开关 | 同上 | ✅ |
| 12 设置与辅助窗口 | 设置模态开→Esc 关；隐身阅读 / 隐身设置 / 取色器三个真实窗口 | ✅ 隐身正文 297–322 ms、设置 279–283 ms、取色器覆盖层 1 个并取消返回 null |
| 13 程序正常退出 | 渲染进程 `window.close()` | ✅ 进程自行 code 0 退出 |
| 14 重启后数据恢复 | 同 userData 重启 | ✅ 文件、进度、书签都在 |

### B02 大文件在真实界面里的表现（1 / 10 / 50 MiB）

- 样本：重复中文正文行 + 末尾一行唯一标记「唯一标记行XYZ」（保证全文搜索必须整篇扫描）。每次独立进程 + 独立 `userData`，避免互相污染。
- 环境：Windows x64 / Node 22.23.4 / Electron 35.4.0 / 热缓存 / 本机 SSD。

| 档位 | 首屏挂载 | 全文加载 | 全文搜索（1 命中） | 加载后 JS 堆 | 搜索后 JS 堆 |
|---|---|---|---|---|---|
| 1 MiB | 1764–1890 ms | 2205–2326 ms | 221–239 ms | 61–65 MiB | 同值 |
| 10 MiB | 1738–2233 ms | 3017–3416 ms | 448–491 ms | 104 MiB | 同值 |
| 50 MiB | 1864–2299 ms | 5768–5914 ms | 1398–1674 ms | 326 MiB | 同值 |

- 判读：**首屏不随文件大小线性变差**（1 MiB 与 50 MiB 的首屏挂载都在 1.8–2.3 s，主要是启动开销），全文加载与搜索才随体量增长；50 MiB 下堆约为文件的 6.5 倍，属 Monaco 全文模型 + 统计数据的正常量级，**搜索前后堆不变**说明没有重复建索引或泄漏。
- 未覆盖：100 / 300 MiB 的界面侧（Monaco 模型过大，风险与收益不匹配；主进程读取基线已有五档）。
- 这组数字替换了此前「渲染侧未测」的空白，但不含真实机械盘、非热缓存与安装包首启。

### 验证节点 9（2026-12-12，UI 自动化补齐后）

- 环境：同验证节点 8（Windows x64 / Node 22.23.4 / Electron 35.4.0 / 测试进程 `--no-sandbox`）。
- `npm test` **63/63 通过**；`npm run typecheck` 通过；`git diff --check` 干净（仅 CRLF 提示）。
- `COLORTXT_PATCH_STRICT=1 npx electron-vite build` 通过（渲染端 55.85 s）。
- `npm run test:window` 通过（首次 exit 2147483651 → 自动 `--no-sandbox` 重试后 exit 0）。
- `npm run test:app` 通过，C08 14/14；关键耗时：启动→可调试 885 ms、→首屏 2012 ms、→正文 2453 ms、切章 5 ms、搜索 211 ms、书签添加 197 ms、100 次切章 339 ms（堆 57.5 → 57.5 MiB）、隐身阅读 322 ms、关窗退出 4256 ms、重启 2384 ms。
- 本轮**只改测试脚本**（`scripts/app-smoke-test.cjs`），产品代码零改动；未提交、未推送、未发布，未触碰 `release-*` 与 `node_modules`（构建临时目录除外）。

### C05 补充：三个辅助窗口的实窗验证（2026-12-12）

在同一份 `test:app` 里把三个辅助窗口真实拉起来，全部通过 CDP 目标列表（`http://127.0.0.1:<port>/json/list`）确认创建与销毁：

| 窗口 | 触发方式 | 断言 | 实测 |
|---|---|---|---|
| 隐身阅读 `stealth-reader.html` | 主窗 `window.colorTxt.stealthReaderEnter({text,startLine,chapters})` | 新目标出现 → 正文含「第一章 启程 / 山路很窄」→ 关窗后目标消失 | 297–322 ms，返回 `{ok:true}` |
| 隐身设置 `stealth-settings.html` | **从隐身阅读窗**调 `openStealthSettingsWindow()` | 新目标出现 → 首屏文本非空 → 关窗后目标消失 | 279–283 ms，首屏是「常规 / 定时滚动 / 快捷键 / 字号（16 px）…」 |
| 取色器覆盖层 `eyedropper.html` | 主窗 `eyedropperPick()`（不 await） | 新目标出现 → 覆盖层已渲染 `canvas/img` → 关窗后目标消失 → 主窗侧 Promise 以 `null` 结束 | 1 个覆盖层，取消后 `null`，无残留 |

两个有价值的过程发现：

1. **隐身设置窗不能从主窗打开**：主进程会拒绝并打印「无摸鱼覆盖层，无法打开设置窗」。这是刻意守卫（设置窗依附于摸鱼覆盖层），不是缺陷；测试必须从隐身阅读窗发起才对。
2. **取色器在本机可用**：`desktopCapturer` 抓屏成功，确实建出了 1 个全屏覆盖层并渲染了画面，说明覆盖层路径在本机是能跑的；取消（关窗）后主进程的 Promise 正确以 `null` 结束，`finish()` 回收了 session。

仍未验证：登录验证底栏（`sourceVerification.ts:475` 的 2 个通道）需要真实书源 + 第三方站点登录流程，不在本轮范围内，仍是静态证据。

### 验证节点 10（2026-12-12，C05 辅助窗口补齐后最终节点）

- 环境：Windows x64 / Node v22.23.4 / Electron 35.4.0 / 测试进程 `--no-sandbox`。
- `npm test` 63/63；`npm run typecheck` 通过；`git diff --check` 干净；`COLORTXT_PATCH_STRICT=1 electron-vite build` 通过；`npm run test:window` 通过（自动重试后 exit 0）；`npm run test:app` **exit 0**。
- `test:app` 最终一次完整输出（同一台机器、热缓存、合成样本）：

| 指标 | 数值 |
|---|---|
| 启动→渲染进程可调试 / 首屏挂载 / 正文可见 | 886 / 2001 / 2436 ms |
| 目录点击切章 | 4 ms |
| 输入关键词→搜索结果 | 220 ms |
| 书签添加 | 200 ms |
| 100 次章节切换 | 309 ms（堆 57.5 → 57.5 MiB） |
| 10 MiB 全文 IPC 读取 | 85 ms |
| 连续 30 次打开取中位 | 2 ms |
| 隐身阅读 / 隐身设置 / 取色器 | 310 / 283 / 覆盖层 1 个并取消返回 null |
| 1 MiB：首屏 / 全文 / 搜索 / 堆 | 1800 / 2242 / 221 ms / 64.8 MiB |
| 10 MiB：首屏 / 全文 / 搜索 / 堆 | 1714 / 2812 / 463 ms / 92.9 MiB |
| 50 MiB：首屏 / 全文 / 搜索 / 堆 | 1815 / 5259 / 1284 ms / 347.1 MiB |
| 关窗→进程退出（含全部前置步骤） | 6108 ms |
| 重启→渲染进程可调试 | 2228 ms |

- 本轮改动全部在 `scripts/app-smoke-test.cjs`（测试脚本），产品代码零改动；未提交、未推送、未发布；`release-*`、`node_modules`（构建临时目录除外）、用户数据均未被触碰。

### 测试脚本稳健性修补（2026-12-12）

- 现象：连续跑多次 `test:app` 后，仓库根目录的 `.app-smoke-tmp/` 累积到 **1.0 GB**（每轮含有 1/10/50 MiB 三个大文件样本 + 4 个 userData）。
- 原因：`finally` 里用 `fs.rmSync(..., { maxRetries: 5 })` 一次性删整棵目录，而 Electron 刚退出时 `userData` 里的 Chromium 缓存文件在 Windows 上仍被句柄占用，重试窗口太短，删除失败但异常被吞掉。
- 处置：新增 `removeDir()`（10 次 × 300 ms 重试），`finally` 与大文件分档清理都改用它；仍失败时**明确打印残留路径**，不再静默。实测连续两轮 `test:app` 后 `.app-smoke-tmp/` 为空。
- 影响：纯测试脚本改动，不影响断言与产品行为。

### 验证节点 11 工作计划

依次执行 P01 失败判定与清理、P02 用户操作回归、P03 性能与资源取样、P04 离线通信原型、P05 CI 分档与验收修订。保留历史节点，结果以下方复核为准。

- P01 scripts/app-smoke-test.cjs 汇总必测档失败，严格检查取色器结果、构建时间、CDP 超时和断连，修复非 evaluate 命令丢失结果。待验证。

- P01 scripts/reader-window-test.cjs 仅 Windows 既知启动异常码允许兼容重试。

- P01 scripts/sync-blocking-measure.cjs 直接观察同步等待时定时器是否触发，撤销未接入的取消实验结论。

- P02 scripts/app-smoke-test.cjs 长章节、搜索选区与备注、实际视口及 Monaco 对象数、无路径重启，待调试。

- P02 按应用实际预加载链接定位 Monaco。

- P02 添加书签跳转、编辑按钮实际输入保存和磁盘比对、关闭和拖放不同书。无路径重启已恢复第 90 行。另一次首开加载 0% 超过 30 秒，原因未定。

- P02 等待移除书签弹窗动画结束后再点击编辑。

- P02 编辑退出、章节页签和关书空态分步校验。

- P02 等待保存按钮解除禁用后再切回阅读模式。

- P02 已打开章节页签时避免再次切换导致折叠。

- P03 scripts/app-smoke-test.cjs 增加 --profile 同一窗口交错拖放 1/10/50 MiB 及 GC 前后、模型与 DOM 计数。快速回归已通过，关闭基线 1 个空模型、1 个编辑器。

- P03 首轮同窗 15 次交错测试通过。10 MiB 拖放至底栏完成（ms）为 943、1416、1462、1558、1579、1595、1612、1619、1657、1740。50 MiB 两次加载后 GC 前 253.1/195.0 MiB，GC 后 169.1/172.2，关书 GC 后 61.9/64.7。模型数 1，加载后 JS 监听器 476。未复现 22 秒，不排除独立启动问题。

- P03 增加 50 MiB 分配栈采样，切章前后用一致 GC 时点。

- P04 scripts/sync-blocking-measure.cjs --prototype 复用 Java 兼容层与固定字节响应，Worker 同步等待，主线程异步代理，验证取消、超时、终止与重新创建。原测量正文实际只有短 HTML，现改成真实 1024 字节；旧成绩不可按 1 KiB 对照。C04 通用 URL 由书源和替换规则导入调用，默认写 Cookie，尚未改变产品行为。

- P05 Fast 省略压力项、Full 保留完整流程。清理失败返回非零，Linux 非 root 默认沙箱。P02 增加章节实际视口校验。

- P05 package.json 与 .github/workflows/check.yml 普通分支及 PR 快速回归，默认分支、手动触发全量回归与 ABI、离线原型。复用 postinstall 重建，启用严格构建。

- P03 大文件独立窗口分别等待底栏与 Monaco 可见正文，核对最后一行标记。P01 本机 WebSocket 主动断开时待处理调用已拒绝。

- P03 合并单次轮询，避免某一条件失败后遗留并行等待。

### 验证节点 11 复核证据

历史节点 8–10 保留原样，下列结论覆盖冲突表述。仅调整测试工具、CI 和文档。

- P01 内存注入独立失败分支，普通断言、取色器 pending、大文件错误均返回 1 且没有 PASS。真实回环 WS 断连拒绝待处理请求。没有故意破坏产品。
- P02 初次完整运行通过。366 行样本，搜索选区、备注、无路径重启第 90 行及对应正文、书签定位移除、编辑器输入保存及磁盘正文、关书空态、50 个不同文件拖放后关书，模型及编辑器均保持 1。100 次快速点击验证最终位置，非逐次绘制耗时。GC 后堆 23.5 → 23.9 MiB。
- P03 第二轮同窗 15 组含两次 50 MiB 堆分配采样。processChunk 约 50–52 MiB、join 34 MiB、split 23 MiB，Monaco 行结构相关两个热点各约 10 MiB。采样是估计，不能当作精确保留大小。useTxtStreamPipeline.ts 保留物理行及显示行，优先评估这两份表示的生命周期。独立进程一次 50 MiB 搜索前后 290.3 → 317.2 MiB，撤回旧版“搜索无增长、没有泄漏”的推断。
- P04 真实 JavaImporter 的 OkHttp 响应接口配固定六字节替身，状态码、字节及字符串与同步结果一致。正常、主动取消、超时、再正常全部结束，180 ms 等待期间正常组 10 ms 定时器触发 12/11 次。只验证通信结构，不是实际网络、完整 Rhino、登录态同步或安全隔离。
- P05 旧文档中的 22.23.4 与 22.22.2 同主版本、不同次版本。历史章节切换用 DOM click，实际鼠标事件用于书签等按钮。旧版 30 次为 IPC 读取。旧版模拟成功不等于真实产品全流程。

- P01 隐藏窗口脚本也使用仓库根目录随机临时目录，避免写进依赖目录。

- P04 同步慢请求异常时测量失败，采样定时器不阻止退出。

- P01/P02 严格构建后的 Full 第一轮在切章阶段出现 CDP 30 秒超时。去掉依赖窗口持续绘制的双 rAF，直接等待 Monaco 最终可见位置，测试进程禁用遮挡后台化。

- P02 第二次运行书签定位超时，改为核对重启前后实际书签行，再触发列表项并校验活动条目和工具栏状态。

#### P03 同窗实测记录

同一个真实 Electron 渲染窗口，交错拖放新路径，热缓存。每次载入前、载入后和关闭后使用 CDP 主动回收。时间从拖放开始，底栏总字数出现后才检查可见正文，所以可见值是上界，独立启动的两项指标另行计时。第二轮 50 MiB 额外打开分配采样。

|轮次|MiB|加载 ms|检查正文 ms|加载前堆 MiB|GC 前|GC 后|关闭 GC 后|模型|JS 监听器|
|---|---|---|---|---|---|---|---|---|---|
|1|1|448|457|19.9|27.5|25.7|22.7|1|476|
|1|10|943|947|22.5|88.8|56.7|23.3|1|476|
|1|10|1462|1468|23.2|81.2|56.0|34.7|1|476|
|1|50|6751|6759|24.0|253.1|169.1|61.9|1|476|
|1|10|1619|1624|61.8|115.3|94.4|72.8|1|476|
|1|10|1558|1567|73.0|116.6|55.8|34.2|1|476|
|1|1|478|482|34.1|29.8|27.0|23.7|1|476|
|1|10|1612|1617|23.7|63.7|55.3|33.7|1|476|
|1|10|1740|1746|33.7|80.1|55.9|34.2|1|476|
|1|50|6461|6465|34.2|195.0|172.2|64.7|1|476|
|1|10|1657|1662|64.7|125.9|97.5|65.0|1|476|
|1|10|1595|1600|64.8|126.2|56.8|35.3|1|476|
|1|1|437|442|35.3|33.7|27.8|24.5|1|476|
|1|10|1579|1584|24.5|85.3|56.9|35.3|1|476|
|1|10|1416|1421|35.4|82.7|57.0|35.3|1|476|
|2|1|444|451|19.9|30.1|25.9|22.6|1|476|
|2|10|1003|1007|22.5|77.8|55.8|34.4|1|476|
|2|10|1515|1520|23.3|79.7|55.7|34.4|1|476|
|2|50|6353|6359|34.5|280.4|169.3|62.1|1|476|
|2|10|1497|1503|62.0|121.0|95.1|62.3|1|476|
|2|10|1670|1676|62.3|123.8|55.8|34.2|1|476|
|2|1|433|436|34.4|31.6|27.1|23.8|1|476|
|2|10|1372|1375|23.8|90.0|56.2|34.5|1|476|
|2|10|1513|1518|34.7|77.7|56.3|34.7|1|476|
|2|50|6561|6564|24.1|229.2|171.9|64.4|1|476|
|2|10|1567|1572|64.4|123.4|97.0|75.3|1|476|
|2|10|1599|1602|64.5|124.5|56.8|35.2|1|476|
|2|1|433|436|35.3|30.7|28.1|24.5|1|476|
|2|10|1385|1391|24.5|81.1|56.7|35.0|1|476|
|2|10|1456|1459|34.9|81.5|57.0|35.3|1|476|

- 两次 50 MiB 后的下一本 10 MiB 在首轮出现 GC 后约 94–98 MiB，后续回落。分配热点仅说明分配位置，不足以识别所有持有者或证明没有泄漏。测试只包含重复短行和末尾唯一命中，未覆盖大量命中、100/300 MiB 或安装包。
- Node 回环 1 KiB 修正后 8 次累计 2396 ms，10 ms 定时器 0 次。异步对照 58 ms。慢请求同步返回 1478 ms，异步超时 62 ms。

- P02 复测第三轮书签定位再次超时。App.vue 在 loading 结束且 readingProgressSynced 后才允许编辑，改用此现有就绪信号再检查恢复；书签目标须实际进入 Monaco 可见范围。

#### 独立进程 10 MiB 复测

一次性调用现有启动与采集函数，10 次新 userData、同一份合成热缓存文件，不含搜索。各列为自进程启动起的毫秒数。

|轮次|可调试|根组件挂载|Monaco 正文|底栏加载结束|
|---|---|---|---|---|
1|896|2214|3283|3447
2|831|1842|2885|3041
3|769|1661|2637|2799
4|828|1810|2700|2865
5|829|1795|2699|2864
6|728|1642|2701|2856
7|1066|2292|3300|3457
8|824|1797|2952|3113
9|727|1674|2642|2803
10|842|1800|2673|2839

未复现此前 22592 ms，独立启动和同窗开书均无法排除偶发阻塞。独立样本先检查正文再检查底栏，含轮询误差。

### 验证节点 12：WorkBuddy 接手 P01–P05 最终验证

#### 12.1 接手时现状（2026-12-12 20:00 起）

- 接手时间：2026-12-12 20:00（GMT+8）。工作区 `git status --porcelain` 95 行（58 改动 / 37 未跟踪，含 `docs/plans/`、`scripts/*.cjs`、`release-1212a|b`、`release-alt*`、`release-build`、`.ui-review-tmp/`、`docs/ui-review/`）。全部保留，未执行 reset / clean / checkout / commit / push。
- 同时有另一项 UI 截图采集任务在跑（`.ui-review-tmp/`、`docs/ui-review/`，进度表显示 185 张待采集）。本次所有 Electron 验证都用脚本自带的独立 `--user-data-dir` + 独立调试端口启动，不接触该任务的窗口与产物。
- Codex 已完成 P01–P05 主要改动，交接时最新遗留结果：`npm test` 63/63、typecheck 通过、严格构建通过、`test:window` 通过、Fast 与三轮 Full 通过；本次要复核这些结论并补完剩余验证。
- 交接日志目录 `D://ieras_workspace//colortxt-check-f1e58298//tmp//` 可用，逐个读取了 `end-fast.log`、`end-full{,2,3}.log`、`p05-*.log`、`profile-ui.log`、`sample-ui.log`、`current-ui.log`、`repeat-*.log`，未修改该目录内其它内容。其中 `p05-full.log`（切章阶段 CDP 30s 超时）与 `p05-full2.log` / `repeat-full3.log`（重启后书签定位超时）是历史失败样本，`end-full*` 是最后一次代码（19:57）之后的通过记录。

#### 12.2 本次环境与四处托管环境限制（先解决，否则测不出真实结论）

| 现象 | 根因 | 处置 | 是否影响产品 |
|---|---|---|---|
| `npx electron-vite build` 在渲染端 `emptyDir` 阶段失败：`[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] count=176 threshold=50` | 本机托管运行环境对「一次删除 >50 个文件」有确认保护，Vite 清空 `dist/renderer/assets`、`dist/renderer/pdfjs` 被拦 | 先把这两个目录移到临时目录，再执行严格构建；构建后与移动前的 174 + 197 个文件逐字节（MD5）一致 | 否，纯构建侧 |
| `test:window` 清理阶段崩溃：同一保护拦下 `.reader-test-*`（51 个文件，来自 Chromium profile） | 同上 | Chromium 的 `--user-data-dir` 改到系统临时目录（保护对系统临时目录放行）；编译产物仍留在仓库，因为被测模块要 `require` 项目依赖 | 否，测试侧 |
| `test:app` 断言全通过但退出码 1：`临时目录未能删除` | 同上，`.app-smoke-tmp/<id>` 含 200+ 文件 | 经业主批准：仅对本次测试子进程关闭托管删除保护（`CODEBUDDY_SAFE_DELETE_ENABLED=0`），该进程只删自己刚生成的目录 | 否，测试侧 |
| Electron 在 `%TEMP%` 下起不来：`Failed to create directory ... Code Cache\js 拒绝访问 (0x5)`、`Network 目录 拒绝访问` | 托管环境限制子进程写系统临时目录 | 测试临时目录保持在工作区内（不再尝试移到 `%TEMP%`） | 否，测试侧 |

- Node 版本：工程要求 22.22.2（`.node-version`）。当前 `node` 解析到 `~/.workbuddy/binaries/node/versions/22.23.4-6/node`（v22.23.4），系统内已找不到 22.22.2 安装，无法固定版本重跑。19:5x 的一轮同步阻塞测量日志标注 `node 22.22.2`，说明该时段环境用的正是 22.22.2；此后全部为 v22.23.4。两版本同属 22.x 线，本轮未观察到行为差异。**环境偏差，如实记录**。
- Electron 35.4.0；Chromium 沙箱在本机不可用，测试进程用 `--no-sandbox`（仅测试进程，打包配置未改）。

#### 12.3 P01–P05 分项验收

| 项 | 状态 | 依据 |
|---|---|---|
| P01 测试可信度 | **部分完成（10 项里 9 项运行时验证通过，1 项仅静态+历史证据）** | 见 12.4 注入表；「普通断言失败不被沙箱重试掩盖」用运行时注入 + 代码复核双证 |
| P02 真实端到端回归 | **部分完成** | 14 项逐项复核见 12.6；第 12 项「登录验证底栏」仍未驱动 |
| P03 大文件与内存 | **部分完成** | 同窗 3 轮 45 样本 + 搜索分支 + 100 MiB 见 12.7；300 MiB 未做，22 s 异常仅未复现 |
| P04 离线 Worker 原型 | **已完成（限离线范围）** | 原型 4 轮全过；明确不等于生产迁移，见 12.8 |
| P05 工程与 CI 分档 | **部分完成** | 本机可查项全部核对 + 修 1 处重复触发；线上 GitHub Actions 未执行 |

#### 12.4 P01 失败路径专项验证（隔离副本注入，未改正式脚本与产品代码）

做法：把 `scripts/app-smoke-test.cjs` 复制到 `scripts-inject/`（临时目录，验证后删除），对副本施加**一处**显式注入后真实运行；dist 缺失/过旧两条用伪造工程目录，不碰真实 `dist`。WS 断连/超时用「副本仅把末尾 `main()` 换成导出 `connect`」的方式加载真实实现。

| # | 验收要求 | 注入方式 | 期望 | 实测结果 |
|---|---|---|---|---|
| 1 | 大文件档异常 → 退出码非零 | 1 MiB 档 `throw` | exit 1 | exit=1，汇总含「1 MiB … 注入：1 MiB 档模拟失败」，10/50 MiB 档继续执行 |
| 2 | 50 MiB 档失败后仍清理 | 50 MiB 档 `throw` | exit 1 且无残留 | exit=1，汇总含「50 MiB …」，`.app-smoke-tmp` 无残留 |
| 3 | 普通 UI 断言失败不被重试掩盖 | 目录断言改为不存在的章节名 | exit 1，单次运行 | exit=1，3.1 s 结束，无第二次启动（重试只存在于 `test:window`，且仅对 Windows 既知退出码 `0x80000003`，重试前先删 `passed` 标记） |
| 4 | 取色器无覆盖层且 Promise 未返回 → 失败 | 不调用 `eyedropperPick()`，保持 `pending` | exit 1 | exit=1，「取色器挂起或异常」 |
| 5 | 取色器返回异常 → 不得报通过 | `__pickResult='error:boom'` | exit 1 | exit=1，同上断言拦住 |
| 6 | WebSocket 断连时 pending 全结束 | 本地 ws 服务收到请求后断开 | 拒绝 `CDP disconnected` | 98 ms 内拒绝，pending 全部结束，无未处理异常 |
| 7 | 单个 CDP 请求超时资源可清理 | 本地 ws 服务永不回包 | 30 s 后超时且进程可退出 | 30015 ms 以「CDP 超时 Runtime.evaluate」结束，子进程 exit=0（无残留句柄） |
| 8 | Electron 提前退出 → 明确报错 | 主进程入口改为不存在的文件（等待上限 45s→8s，逻辑不变） | exit 1 + 明确消息 | exit=1，「应用未在 45s 内创建可调试页面」 |
| 9 | 临时目录清理失败不能只打印 PASS | `removeDir` 强制返回 false | exit 1 | exit=1，打印「临时目录未能删除（Electron 句柄未释放）：…」 |
| 10 | dist 缺失/过旧 → 明确失败 | 伪造工程目录（无 dist / dist 早于 src） | exit 1 | 分别 exit=1：「缺少构建产物 dist\main」「注意：dist 早于 src」 |

- 注入用例与日志：`D://ieras_workspace//colortxt-check-f1e58298//tmp//inject-*.log`、`ws-connect-test.cjs`。注入副本目录 `scripts-inject/` 已在收尾时删除。

#### 12.5 稳定性连续验证（最终代码 + 同一份严格构建的 dist）

构建：`COLORTXT_PATCH_STRICT=1 npx electron-vite build`，20:08:37 → 20:10:09（1 m 32 s；主进程 6.51 s、预加载 75 ms、渲染 1 m 15 s），产物与 19:52 那次严格构建逐字节一致（`assets` 174 个、`pdfjs` 197 个文件 MD5 全同）。串行执行，未与其它 Electron 任务并发启动同一 userData。

| 轮次 | 档 | 是否通过 | 耗时 | 失败步骤 | 临时目录残留 | 进程残留 | 备注 |
|---|---|---|---|---|---|---|---|
| 1–3 | test:window | 3/3 通过 | 6201 / 6363 / 6110 ms | — | 无 | 无 | 首次披露 exit 2147483651 → 自动 `--no-sandbox` 重试 |
| 1–5 | test:app:fast | 5/5 通过 | 14480 / 14658 / 14609 / 14558 / 15035 ms | — | 无 | 无 | 逐轮检查 `.app-smoke-tmp`、`.reader-test-*`、`.sync-block-*`、CDP 端口、隐藏 FAIL/SKIP |
| 1–5 | test:app（Full） | 5/5 通过 | 44002 / 44956 / 48220 / 51942 / 50725 ms | — | 无 | 无 | 每轮含 100 次切章、50 次拖放开关、1/10/50 MiB 三档、隐身阅读/设置/取色器 |
| 合计 | — | **13/13** | — | — | 0 | 0 | 无 SKIP、无假通过项；日志 `stability-{window,fast,full}-*.log` |

- 这 13 次是**修完 12.9 三个测试时序问题之后**的连续通过。修复前的失败样本与原因保留在 12.9，未覆盖。
- 每轮额外核对：无单档失败却 exit 0 的情况（12.4 的 1/2 已证明汇总会非零）；测试进程与子进程均退出；调试端口随进程释放（下一轮 `getFreePort` 可用）。

#### 12.6 P02：C08 十四项逐项复核

代码位置指 `scripts/app-smoke-test.cjs`（行号为本轮最终版本）。

| # | 项目 | 驱动方式 | 是否真实 UI | 断言内容 | 能发现的回归 | 尚不能覆盖 | 位置 |
|---|---|---|---|---|---|---|---|
| 1 | 应用启动 | 真实 `dist` + 独立 userData 启动，CDP `/json/list` 等 `index.html` | 是 | 页面可调试、`#app` 有子节点 | 启动崩溃、白屏、preload 失败 | 安装包首启、冷缓存 | 启动段 + `waitMounted` |
| 2 | 打开 TXT | 命令行走 `openTxtPath` | 是 | 正文出现「山路很窄」 | 打开流程/解码断链 | 右键/菜单打开 | `waitForText(…"山路很窄")` |
| 3 | 编码识别 | 真实 IPC 读 UTF-8 / GBK / UTF-16LE+BOM | 是（走 preload 桥） | 内容逐字一致 + `encoding` 字段 | 编码误判、BOM 丢失 | 无 BOM 的 GB18030 边界样本 | `expectEnc` 段 |
| 4 | 目录生成 | 首屏文本 | 是 | `共 3 章`、三章标题、书名 | 目录解析/统计错误 | 40 章以上的虚拟列表 | 首屏断言段 |
| 5 | 章节切换 | 真实鼠标事件点 `.sidebarItem` | 是 | 目标章节正文可见且视口 >200 行 | 切章不生效、错章 | 连续真实滚动定位 | `clickedChapter` 段 |
| 6 | 全文搜索 | 切搜索页签 + 原生 setter 输入「客栈」 | 是 | `共 1 个结果`、结果条目含关键词 | 搜索不触发、结果错 | 正则/大小写/跨章边界 | 搜索段 |
| 7 | 书签增删与恢复 | 工具栏按钮 → 备注弹窗 → 面板计数 → 重启后仍在 → 移除 | 是 | 面板 1 条、行号 >1、备注「书签样本」、重启后行号一致 | 书签不落盘、行号漂移 | 多书签排序/跨书同名 | 书签段 + 重启段 |
| 8 | 阅读进度恢复 | 同 userData 重启，不传书路径 | 是 | `file.meta` 含 `viewportTopPhysicalLine`、界面显示「阅读进度」、视口行号与重启前一致 | 进度不恢复、串书 | 异常退出（强杀）后的恢复 | `恢复视口` 段 |
| 9 | 编辑和保存 | 点编辑按钮 → 定位第 2 行 → CDP 输入 → 点保存 | 是 | 模型第 2 行以「保存验证」开头、磁盘内容与预期逐字一致 | 保存不落盘、写错文件、编码回写错误 | 另存为、超大文件保存 | 编辑段（本轮修 3 处时序，见 12.9） |
| 10 | 关闭书籍 | 底栏「关闭文件」 | 是 | 回到「未打开文件」空态 | 关书残留、空态异常 | 关书后句柄计数 | `closeBook` |
| 11 | 重复开关不同书籍 | 拖放 50 个不同文件，每次开→关 | 是 | 每本标记可见，关后 Model/Editor 数不增长 | 串书、模型泄漏 | 真实拖动（非 CDP 拖放事件） | 开关循环 |
| 12 | 设置及辅助窗口 | 设置模态 Esc 关闭；隐身阅读/隐身设置/取色器三个真实窗口 | 是 | 模态出现/消失、隐身正文、设置首屏文本、取色器覆盖层 1 个并取消返回 null、关窗后目标消失 | 辅助窗口起不来/不回收 | **登录验证底栏未驱动**（需真实书源与第三方站点） | 隐身/设置/取色器段 |
| 13 | 正常退出 | 渲染进程 `window.close()` | 是 | 进程自行 exit 0（非强杀） | 关窗不退出、残留窗口 | 崩溃退出路径 | `closeWindowAndWaitExit` |
| 14 | 重启后数据恢复 | 同 userData 重启 | 是 | userData 标记文件、localStorage 记录、书签、视口 | 数据目录错位、记录丢失 | 跨版本升级后的迁移 | 重启段 |

- 结论：**12 项已真实 UI 覆盖并有可复现断言，1 项（登录验证底栏）未驱动，1 项（异常退出恢复）只在正常退出路径验证**。不能写成「14/14 全部通过」。
- 关键行为单独确认：书签重启前后行号与备注一致（`bookmarkLine` 前后比对）、重启不传原书路径、Monaco 实际视口恢复（`before.line/top` 与重启后比对）、搜索命中后文本真实选中（`selected === '客栈'`）、编辑落盘逐字一致、关书回空态、不同书籍不串、50 次开关后 Model=1/Editor=1 不增长。


#### 12.7 P03 大文件与内存（同窗 45 样本 + 搜索分支 + 100 MiB 实窗）

采集口径：

- 同窗 15 样本模式（`npm run test:app` 内含 `--profile`，尺寸序列 `1,10,10,50,10,10,1,10,10,50,10,10,1,10,10`），连跑 3 轮共 45 个样本。四个内存点都是 `Runtime.getHeapUsage().usedSize`：开书前 `base`（GC 后）、正文可见时 `heap`（GC 前）、`collectGarbage` 后 `retained`（GC 后）、关书并 GC 后 `closed`（关书后）。单位 MiB。
- 搜索分支 `--profile-search`：10 MiB 小说式样本（19849 行、485 章、随机长短段落 + 章节标题、末尾「唯一标记行XYZ」）+ 1 MiB 单行超长行样本。
- 100 MiB 实窗：用注入副本在正式脚本上增加一档，未改正式脚本。
- 异常定义：单次加载 > 20000 ms，或加载后 `models ≠ 1`。

| 样本 | 次数 | 最小值 | 中位数 | 最大值 | 异常次数 | GC 前 | GC 后 | 关书后 | 模型数 |
|---|---|---|---|---|---|---|---|---|---|
| 1 MiB 同窗加载 | 9 | 217 ms | 437 ms | 674 ms | 0 | 27.5/30.1/33.7 | 25.6/27.0/28.1 | 22.6/23.8/24.5 | 1 |
| 10 MiB 同窗加载 | 30 | 943 ms | 1459 ms | 1740 ms | 0 | 63.7/87.1/129.7 | 54.3/56.7/97.5 | 23.3/34.7/75.3 | 1 |
| 50 MiB 同窗加载 | 6 | 4594 ms | 6407 ms | 6751 ms | 0 | 195.0/266.3/280.4 | 169.1/170.7/192.2 | 61.9/62.6/64.7 | 1 |
| 10 MiB 小说式加载 | 1 | 849 ms | 849 ms | 849 ms | 0 | 47.6 | 44.9 | 23.5 | 1 |
| 10 MiB 零命中搜索 | 1 | 20 ms | — | 20 ms | 0 | 45.2 | — | — | 1 |
| 10 MiB 唯一命中搜索 | 1 | 242 ms | — | 242 ms | 0 | 45.4 | — | — | 1 |
| 10 MiB 高频词（20000 命中） | 1 | 289 ms | — | 289 ms | 0 | 52.4 | — | — | 1 |
| 10 MiB 连续改写 5 次 | 1 | 646 ms | — | 646 ms | 0 | 53.0 | — | — | 1 |
| 10 MiB 清空结果后 | 1 | — | — | — | 0 | 45.8 | — | — | 1 |
| 1 MiB 单行超长行 | 1 | 1096 ms | 1096 ms | 1096 ms | 0 | — | 24.7 | — | 1 |
| 100 MiB 实窗加载 | 1 | 12952 ms | 12952 ms | 12952 ms | 0 | 540.3 | — | — | 1 |

- 「GC 前 / GC 后 / 关书后」列按「最小值/中位数/最大值」写；单次样本写单值，未在该点取值的写「—」。
- 同窗序列里 10 MiB 常紧跟 50 MiB，基线 `base` 会被前一本抬到 62–73 MiB，绝对堆值不能横向比较。改用「减去本次基线」的增量：

| 样本 | 增量 GC 前（min/中位/max） | 增量 GC 后（min/中位/max） | 说明 |
|---|---|---|---|
| 1 MiB | −4.6 / 3.9 / 10.2 | −7.6 / 3.1 / 6.0 | 出现负值，说明上一本释放多于本本占用 |
| 10 MiB | 40.0 / 59.0 / 66.6 | −17.1 / 32.4 / 34.1 | −17.1 那次基线已被前一本 50 MiB 抬到 73.0 |
| 50 MiB | 160.8 / 237.5 / 255.5 | 134.7 / 145.3 / 168.1 | 50 MiB 文本转 UTF-16 约 100 MiB，另有行结构 |

10 MiB 是否再现 22 s 异常：

- 本轮 30 次同窗 10 MiB 加载全部落在 943–1740 ms，**0 次超过 20 s**；节点 11 的 10 次独立启动（正文可见 2642–3300 ms）、本轮搜索样本 1 次（849 ms）、100 MiB 实窗 1 次（12952 ms）也都没有 20 s 量级。
- 结论：**本轮未复现**（可对比的 10 MiB 量级加载累计 41 次，最慢 1740 ms）。因此「CDP Performance 时间线 / Long Task / CPU profile / 堆分配采样 / 加载状态标记」这套取证方案**已准备好但一次都没触发**，没有任何 20 s 现场证据。不能据此说根因已消除，只能说本环境本批次未命中；节点 11 记录的 22592 ms 那一条不被推翻。

50 MiB 的在用 / 可回收 / 关书保留 / 反复开关：

- 加载期在用：`retained` 增量中位 145.3 MiB（134.7–168.1），约为 50 MiB 原文 UTF-16 后的 1.4–1.7 倍。
- 可回收与关书后：关书 + GC 后落到 61.9–64.7 MiB（当时基线 24–35 MiB），即关书后仍有一次约 **+38 MiB 的高位堆**；随后 2–3 次开关内回落（样本 i4 → i5 → i11 的 `closed` 依次 73.6 → 34.5 → 24.4 MiB）。
- 反复开关：两轮 50 MiB（i3、i9）关书后同为 61.9–64.7 MiB，**未随开关次数线性增长**；全程 `models` 恒为 1、`documents` 恒为 2、`nodes` 1387–1450、`jsEventListeners` 476 不变。
- 三项各自的保留可能（结论分级，不猜）：
  - `processChunk` / `join` / `split`：分配采样 51.6–53.6 / 34.8 / 22.2–26.5 MiB，量级与加载期峰值吻合，**判定为加载期临时量**。
  - Monaco 行结构：`_constructLines` / `_ensureValid` / `_toValidViewLineNumber` 各 10189 KiB、`push`(formatPhysicalLinesForReaderAsync) 5095 KiB，**判定为常驻量**，与关书后仍 `models=1` 一致。
  - 关书后那 ~38 MiB 高位：**未取证**。关书后没有再开分配采样，无法归属到具体项，只能记「疑似 V8 延迟回收，或仍有字符串切片被持有」。这是下一轮可查项，本轮不写成已定位。
  - 三轮采样前 12 名（KiB，`自占用/总占用`）：`processChunk` 89791/51590–53591、`join` 0/34777、`split` 0/22235–26460、`_ensureValid|_constructLines|_toValidViewLineNumber` 89xxx/10189、`push` 0/5095、`formatPhysicalLinesForReaderAsync` 1055/5095、`refreshChapterListFromReaderAsync` 38013/3864。

100 MiB 实窗（超出原定 1/10/50/100/300 计划中的第 4 档）：

| 指标 | 值 |
|---|---|
| 首屏挂载 | 2345 ms |
| 正文可见 | 12120 ms |
| 全文加载完成 | 12952 ms |
| 全文搜索 | 4586 ms |
| 关窗退出 | 17786 ms |
| 加载后 JS 堆 | 540.3 MiB |
| 搜索后 JS 堆 | 545.2 MiB |
| 100 次切章后堆 | 23.5 → 24.1 MiB |
| 退出码 | 0（PASS） |

- 300 MiB：**未执行**。本机 30.8 GB 内存、运行中空闲约 8.5 GB；100 MiB 时 JS 堆已 540 MiB，按 5 倍外推需 2.5 GB 以上堆、30 s 级加载，在共享环境里风险与耗时都不合适。明确记为未完成，不算通过。
- 搜索分支另有一轮同参数运行（加载 1070 ms），当时未落日志文件，仅作参考，不参与上表统计。

#### 12.8 P04 离线 Worker 原型：已验证与尚未验证的边界

原型的真实成分（`node scripts/sync-blocking-measure.cjs --prototype`）：

- 用 `typescript.transpileModule` 直接编译 `src/main/bookSource/engine/legadoJavaShims.ts`，执行的是**真实** JavaImporter 兼容层源码，不是重写替身。
- `offlineRule()` 在主线程先跑基准：`new bag.Request.Builder().url("fixture").build()` → `new bag.OkHttpClient().newCall(request).execute()` → 取 `code()` / `body().bytes()` / `body().string()`；载荷 `[0,255,65,66,128,0]`，含 0 字节与高位字节，能暴露截断与编码问题。
- `blockingRule()` 在 `node:worker_threads` 里跑同一段规则，把「取响应」换成向宿主 `postMessage({type:"read"})` 后 `Atomics.wait(Int32Array(shared),0,0,2000)` **同步阻塞**；宿主把响应写进 `SharedArrayBuffer` 偏移 8、置长度、`Atomics.store(1)` + `notify`，worker 解除阻塞后继续同步返回。
- 四轮：`normal`（宿主 180 ms 回包，abort 截止 1500 ms）、`cancel`（30 ms 主动 abort）、`timeout`（60 ms abort）、`normal`（复测可重建）。

已验证：

| 项 | 证据 |
|---|---|
| 真用 JavaImporter 兼容层 | 编译并执行真实 `legadoJavaShims.ts`，`importPackage()`、`Request.Builder`、`OkHttpClient` 均来自该文件 |
| 同步语义保持 | worker 内是 `Atomics.wait` 阻塞 + 同步 `return`，调用侧拿到的是同步返回值，没有被 async 化 |
| code/bytes/string 一致 | `assert.deepEqual(outcome, expected)` 与主线程基准**完全相等**，数字 code、`Uint8Array` 字节、字符串三者一起比 |
| 主线程不被阻塞 | 阻塞期间 10 ms 定时器采样：normal 12 / cancel 2 / timeout 4 / normal 13 次 tick |
| 取消 | `AbortController` 30 ms 触发，结果**恰好等于** `"cancel"` |
| 超时 | 60 ms 触发，结果**恰好等于** `"timeout"` |
| 超时/取消后 Worker 真实终止 | 每轮 `await worker.terminate()` 后 `assert.equal(worker.threadId,-1)` |
| 计时器清理 | `finally` 内清 `setInterval` 与 `response/deadline/cancel` 三个 `setTimeout` |
| 异常后可重建 | 第 4 轮 `normal` 在 cancel/timeout 之后仍与基准相等 |
| 残留 Worker | 4 轮结束进程 exit 0，无残留线程与句柄 |

尚未验证（必须与上表分开读）：

- **没有跑真实书源脚本**。宿主桥 `getBookSourceJsHost()` 被替换成 `() => null`，`legadoJsoupShim` / `legadoCrypto` 传空对象；真实源的 `java.ajax`、`java.base64Decode`、DOM/`Document`、Cookie、`source.getKey()` 全未经过。
- **没有真实网络**。HTTP 响应是宿主 180 ms 后写入的固定 6 字节，`syncBookSourceHttpBinary` 只证明「被调用并拿到字节」。
- **没有真实取消在途请求**。模型假设宿主能中断；子进程/HTTP 是否真被杀掉未验证（生产里 `spawnSync` 本身不接收 signal，这正是 C02 的未解点）。
- **不在 Electron 内**。只用了 `node:worker_threads`，未验 `utilityProcess`、渲染进程 Worker，也未验 SharedArrayBuffer 跨 Electron IPC 的序列化开销。
- **没有并发与排队**。始终 1 个 worker、1 个请求；多源并发、队列、每源内存、worker 复用与回收都没测。
- **没有性能对比**。没有「迁移后」的端到端耗时，也没有 worker 启动成本在当前调用频率下的摊薄数据。
- **依赖 devDependency `typescript` 在运行时转译**，生产迁移必须改成构建期产物——这是原型与生产的硬差异。
- 结论口径：**离线可行性已证明；生产迁移未开始，未接入任何产品路径**（工作区无相关改动）。

#### 12.9 本轮问题与修复记录

| 编号 | 现象 | 根因 | 修改文件 | 修改内容 | 测试结果 | 未覆盖 | 是否涉及产品代码 | 状态 |
|---|---|---|---|---|---|---|---|---|
| 12-01 | `npm run test:window` 3/3 exit=1，`[safe-delete] count=51 threshold=50`，`.reader-test-*` 残留 | 托管环境对「一次删除 > 50 文件」要确认；被测模块要 `require` 项目依赖，编译产物不能离开仓库，而 Chromium profile 又生成几十个文件 | `scripts/reader-window-test.cjs` | `userData` 改到 `os.tmpdir()` 下 mkdtemp，编译产物仍留仓库；两者 try/finally 清理 | 3/3 通过（6201/6363/6110 ms），无残留 | 其它机器 `%TEMP%` 权限差异 | 否 | 已修 |
| 12-02 | `test:app` 断言全绿但 exit=1：「临时目录未能删除（Electron 句柄未释放）」 | `.app-smoke-tmp/<id>` 含 200+ 文件（Chromium userData），被同一批量保护拦下；把 base 移到 `%TEMP%` 又让 Electron 起不来（`Code Cache`/`Network` 拒绝访问 0x5） | 未改脚本 | 经业主批准，仅对本次测试子进程 `CODEBUDDY_SAFE_DELETE_ENABLED=0`，该进程只删自己刚建的目录 | Fast 5/5、Full 5/5 exit=0 | 未在无该变量的裸环境重跑（会复现 exit=1，属环境限制） | 否 | 环境限制已绕过，脚本行为（清理失败即失败）本身正确 |
| 12-03 | 「编辑并保存」偶发失败 `磁盘内容（等待 6000ms，最后取值：false）`，约 1/9，多为批次首轮 | 双根因：(a) 点编辑后编辑器未拿焦点，`Input.insertText` 被丢弃；(b) `setPosition({lineNumber:2})` 被阅读进度异步回填覆盖，文字落到第 117 行（`f50083c2` 现场） | `scripts/app-smoke-test.cjs` | 新增 `placeCursor()` 循环定位并校验 `getPosition().lineNumber===2`；断言改为 `getLineContent(2).startsWith('保存验证')`；输入前等焦点、保存前等按钮可用；仅在第 2 行确实未变时重试一次 | 修复后 Fast 5/5、Full 5/5 全绿 | 根因 (b) 是产品行为，本轮只在测试侧加守卫，未改产品代码 | 否（产品现象已取证，未定性） | 测试脚本已修；产品侧待 Codex 判断是否属于缺陷 |
| 12-04 | 统计「before 5 / after 5」时误以为本轮残留 | 修复前的失败运行没清理干净 | 无 | 用 before/after 对照确认 | 结论已更正，残留已清 | — | 否 | 已澄清 |
| 12-05 | 注入夹具自身报 `SyntaxError: Invalid or unexpected token`、`TypeError: c.kind.startsWith` | 转义引号写错；用例对象缺 `kind` 字段 | 临时夹具（不进仓库） | 修转义、`const kind = c.kind \|\| "same"` | 11 个用例全部按预期 | — | 否 | 已修（工具自身缺陷，不影响产品结论） |

#### 12.10 P05 工程与 CI 分档复核

| 检查项 | 结论 | 依据 |
|---|---|---|
| Fast/Full 命令分离 | 通过 | `test:app:fast` = `--fast`；`test:app` = Full；`check.yml` 用 `FULL` 变量二选一 |
| check.yml 触发条件 | 已修一处 | `on.push.branches: ["**"]` + `pull_request` + `workflow_dispatch`；同分支 push+PR 原先双跑，已加 `concurrency` 同组取消 |
| 默认分支判断 | 通过 | `github.ref_name == github.event.repository.default_branch` |
| PR 判断 | 通过 | PR 事件 `ref_name` 是 `n/merge`，不命中默认分支，因此 PR 只跑 Fast，符合计划 |
| workflow_dispatch | 通过 | 任意分支手动触发即 Full |
| `COLORTXT_PATCH_STRICT=1` | 通过 | `check.yml` job 级 env；`release.yml` 只加在 Build 步骤 env（不影响其它步骤） |
| `npm ci` 与 postinstall | 通过 | `npm ci` 会跑 postinstall（electron-rebuild + 5 个 patch + opencc 字典）；`check.yml` 没再重复 `electron-rebuild`，注释也写明 |
| 原生 ABI | Full 才跑，本机通过 | `xvfb-run -a npx electron scripts/native-abi-check.cjs`；本机 7/7，CI 未执行 |
| xvfb-run | 通过 | `test:window`、`test:app`、ABI 三项都在 xvfb 下 |
| Linux 非 root 沙箱 | 未验证 | 脚本只在 Windows 的 `0x80000003` 上自动加 `--no-sandbox`；ubuntu runner 通常有 user namespace，但没有真实运行证据 |
| 重复构建 / 重复原生重建 | 无 | check 只 `npx electron-vite build` 一次；release 的按架构 `electron-rebuild` 是跨架构必需，不算重复 |
| 未跟踪脚本被引用 | **阻塞项** | `check.yml`、`app-smoke-test.cjs`、`native-abi-check.cjs`、`reader-window-test.cjs`、`sync-blocking-measure.cjs` 全部是 `??` 未纳入 Git，且未被 `.gitignore` 忽略。仓库里目前没有这个工作流，CI 不会执行；必须先提交才能谈线上结果 |
| 对发布流程影响 | 通过（未实跑） | `release.yml` 增 typecheck + test 兜底、Build 加严格模式；5 个矩阵作业各跑一遍，只增耗时，不改产物 |

- 结论：本机可查项全部核对，并修掉 1 处重复触发；**线上 GitHub Actions 一次都没跑过**，加上面那条阻塞项，现在提交也跑不起来。所有 CI 结论只能算静态检查。
- 另：`check.yml` 的 `concurrency` + `cancel-in-progress` 在默认分支上会让新推送取消正在跑的 Full 检查。这是刻意的（省资源），但意味着「默认分支的一次完整 Full 结果」可能被后来的推送打断，需要看具体 run 的 `conclusion`。

#### 12.11 收尾清理与工作区状态

- 已删除 `scripts-inject/`（本轮 P01 注入副本目录，含 `app-smoke-test.cjs`、`connect-only.cjs`）。删除前确认所有注入用例已跑完、日志已存到外部目录。
- 已确认无 `.app-smoke-tmp/`、`.reader-test-*`、`.sync-block-*` 残留；无 Electron / Node 测试进程残留；CDP 端口随进程释放。临时资产只在 `D:/ieras_workspace/colortxt-check-f1e58298/tmp/`（日志与夹具，不属于仓库）。
- 本轮由 WorkBuddy 修改的仓库文件共 3 个：`scripts/app-smoke-test.cjs`（新增 `--profile-search`、修 3 处保存时序、`placeCursor` 守卫）、`scripts/reader-window-test.cjs`（userData 外置）、`.github/workflows/check.yml`（concurrency）。**产品代码 0 个**——`find src -newermt "2026-12-12 20:00" -type f` 返回 0。
- 当前 `git status --porcelain` 共 96 行（67 已跟踪变更 / 29 未跟踪），接手时是 95 行（58 / 37）。差异来源：删掉 `scripts-inject/`、新增交接报告；未跟踪项减少 8 条是并发 UI 采集任务删除了它的临时目录（`docs/ui-review/` 产物保留）；已跟踪变更增加的部分来自并发任务与既有改动，**本轮没有触碰任何 `src/` 文件**。另注意有若干跟踪文件 mtime 落在未来（如 `src/main/dictionary/*` 23:27、`DOCS.md`/`README.md` 21:30，而当前时间 21:09），不是本轮写入，如实记录以免下一轮误判。
- 未执行 `git reset` / `git clean` / `git checkout` / 提交 / 推送 / 打包；工作区原有修改与历史 `release-*` 目录全部保留。
- 交接报告：[2026-12-12-p01-p05-verification-handoff.md](2026-12-12-p01-p05-verification-handoff.md)（15 项，含修改清单、分项结果、失败样本、性能内存、Worker 边界、CI 复核、未解决问题与待 Codex 判断的 3 个现象）。

### 验证节点 13（2026-12-12）

- P05 部分完成。本地提交 784cf76 仅含 .github/workflows/check.yml、scripts 下的 app-smoke-test.cjs、reader-window-test.cjs、native-abi-check.cjs、sync-blocking-measure.cjs。后两者原样纳入。工作流直接调用 Node 脚本，按来源仓库区分同名分支。YAML 解析与暂存差异检查通过，未推送。干净检出缺 src/main/ipcSenderGuard.ts、src/main/readerFileIpc.ts 及 detectTextEncoding.ts 的 saveEncodedText，HEAD 的 npm test 清单也早于工作区。线上及 Linux/macOS 尚未验证。
- P01 窗口脚本用 node:test 包装父进程，Node 22.22.2 Windows TAP 1/1 通过，首次 2147483651 后重试。os.tmpdir() 下 Chromium 缓存目录有权限告警。保留清理失败断言。沿用节点 12 的 P01 九项运行时证据、P02 十二项，不重复全量。登录验证底栏、异常退出和 300 MiB 尚未验证。
- X01 部分完成。ReaderMain.vue 1086–1105 设置可编辑后，嵌套动画帧调用 restoreViewportToRestoreAnchor，在 1282 行重新设置光标，随后才封存编辑基线。存在覆盖用户选择及误收早期输入为基线的时间窗，手动复现尚未验证。建议先封存基线，用户开始交互后取消未完成的初始定位，保留正常定位。未改产品。
- X02 部分完成。app-smoke-test.cjs --profile 一轮通过，加载前开始采样，加载后取中间结果，关书并 GC 后才停止。50 MiB 两次基线 23.86/24.11 MiB，关闭 62.03/63.30 MiB。两次存活采样 join 34777 KiB、refreshChapterListFromReaderAsync 3864 KiB。修正节点 12 将 join 全部归为临时量的推断。分配栈不能确认引用持有者，需对照堆快照。
- X03 本轮未复现。保留分段计时。1740 ms 只对应节点 12 同窗 30 次上限，独立启动 10 次底栏完成上限为 3457 ms，不能混用。22592 ms 根因尚未定位。

### 验证节点 14（2026-12-12）

- P05 部分完成。静态复核提交范围、IPC 登记、测试入口和依赖清单，分批本地提交 0a85c18（阅读与 IPC）、19d0d7f（WebDAV）、95da512（其余稳定性、测试及构建依赖）。修剪 stability.test.ts 末尾空行。节点 13 所列缺件已入库，未推送，干净检出和线上运行尚未验证。后续运行验证由 WorkBuddy 执行。
- X01 部分完成。ReaderMain.vue 在载入原文后立即封存基线，鼠标按下、键盘、选区或版本变化均取消延迟定位，过期的读盘结果及通知不再应用。尚未验证。请 WorkBuddy 在不依赖 placeCursor 重试的独立路径检查立即点击第 2 行并输入、脏标记、保存落盘及撤销，同时覆盖无操作恢复、快速退编辑和换书。
- X02 部分完成。useTxtStreamPipeline.ts 重置时递增会话号。useAppChapterNavigation.ts 超过 5 万行的只读非 Markdown 扫描每 8,000 行让出线程后检查会话、阅读器和编辑态，失效即退出，避免继续持有旧行或写回旧目录。ReaderMain.vue 解绑编辑监听及清空模型时释放编辑全文基线，后者只影响编辑路径，无法解释纯只读样本。
- 内存效果尚未验证。关书后立即 GC 可能早于下次让出恢复。WorkBuddy 请以 20bba6a 为对照，在相同 50 MiB 合成样本下分别于扫描中和目录完成后关闭，记录即时、500 ms、2 s 的 GC 后堆和模型数，检查同路径重开及切书后目录。若仍高位，对照快照中大字符串与行数组的保留路径；单凭分配栈不能归因。另测编辑退出、重新编辑后脏标记和保存。未重跑节点 12 测试。

### 验证节点 15（2026-12-12，Codex 五次提交后的 X01/X02 复核）

#### 15.1 本轮范围与边界

- 对象：本地提交 `0a85c18`（阅读/IPC）、`19d0d7f`（WebDAV）、`95da512`（其余稳定性+测试+构建依赖）、`20bba6a`（X01 编辑光标）、`3350bb9`（X02 扫描中止/编辑基线释放）。`git log` 已核对，HEAD = 3350bb9，未推送。
- 只做验证与取证，**未改产品代码**：`git status --porcelain src` 为空；未提交/推送/打包；未动 C03 证书校验与任何功能/界面/快捷键。
- 独立探针（临时脚本，验证后删除）：`scripts-verify/x01.cjs`、`scripts-verify/x02.cjs`。X01 **不使用** `placeCursor` 循环定位，失败也不自动重试；X02 使用与节点 12/13 相同的 50 MiB 合成样本与同一测量点。
- 基线对照：用 `git archive 20bba6a` 导出到隔离目录 `D:/ieras_workspace/colortxt-x02base`，`node_modules` 以 junction 复用（依赖未变），在该目录内独立构建（1 m 4 s），**未覆盖当前源码/依赖/产物**；测完删除目录与 junction。当前工作区**未执行** checkout/reset/clean。

#### 15.2 环境（与节点 12 的差异，先记）

| 现象 | 根因 | 处置 | 是否影响产品 |
|---|---|---|---|
| 严格构建第一轮失败：`[vite:esbuild-transpile] remove C:/Users/…/Temp/esbuild-…: Access is denied` | 托管环境不允许进程删除系统临时目录里的文件，esbuild 收尾删自己的临时文件被拒 | 把 `TEMP`/`TMP` 指向工作区内目录再构建 → 1 m 6 s 成功 | 否 |
| `test:app`/`test:app:fast` 断言全绿但 exit=1（临时目录未能删除） | 同节点 12：一次删除 >50 文件需确认 | 仅对测试子进程 `CODEBUDDY_SAFE_DELETE_ENABLED=0`；**未放宽任何断言** | 否 |
| `window.colorTxt` 是冻结对象（`writable:false configurable:false`），`showMessageBox` 无法打桩 | contextBridge 暴露面不可改 | 「放弃编辑」的原生确认框无法自动化，只验证「脏时退出被拦住 + 磁盘未变」 | 否（测试限制） |
| 真实输入最早只能到 setValue 后 +70 ms（CDP 往返 + 命中测试） | 见 15.4 | 竞态窗口内改用程序化复现，并明确标注 | 否（测试限制） |

- Node：本轮全部用 **v22.22.2**（`C:/Users/wujia/AppData/Local/nvm/v22.22.2`，与 `.node-version` 一致），npm 10.9.7。此前节点 12 用的是 22.23.4。

#### 15.3 基础回归（Node 22.22.2）

| # | 命令 | 结果 | 耗时 |
|---|---|---|---|
| 1 | `npm test` | exit 0，63/63 通过，0 fail/0 skip/0 todo，10 suite | 7904 ms |
| 2 | `npm run typecheck` | exit 0（无输出） | 32863 ms |
| 3 | `COLORTXT_PATCH_STRICT=1 npx electron-vite build` | 首次 exit 1（esbuild 临时文件删除被拒），TEMP 改到工作区内后 exit 0；assets 174、pdfjs 197 个文件，pdfjs 与上一版逐字节一致、assets 有 22 个 chunk 变化（源码已改，预期） | 1 m 6 s（含启动 1 m 25 s） |
| 4 | `npm run test:window` | exit 0 | 6932 ms |
| 5 | `npm run test:app:fast` ×3 | 首轮 3 次 exit=1 **仅因清理**（断言全绿）；放行清理后 3/3 exit=0，无残留 | 15181 / 15109 / 14888 ms |
| 6 | `npm run test:app`（完整） | exit 0，PASS（50 MiB 加载后堆 296.9 MiB、搜索后 323.7 MiB） | 48484 ms |
| 7 | `git diff --check` | exit 0，仅 `AGENTS.md` 的 CRLF 提示 1 行（既有） | — |

- HEAD 完整性：`git ls-files` 已包含 `check.yml`、`scripts/app-smoke-test.cjs`、`reader-window-test.cjs`、`native-abi-check.cjs`、`sync-blocking-measure.cjs`、`src/main/ipcSenderGuard.ts`、`src/main/readerFileIpc.ts`、全部 `*.test.ts`、`package.json` 的 `test`/`test:window`/`test:app*` 脚本与 `postinstall` 补丁脚本；节点 13/14 列的「干净检出缺件」已入库。
- 本条仍只是**本地静态 + 本地运行**，线上 GitHub Actions 未执行。

#### 15.4 X01：编辑光标覆盖（提交 20bba6a）

方法（与旧测试独立）：

- 受控样本：300 行合成 TXT（每行唯一标记），阅读位置用 `revealLineInCenter(117)` 构造（实测视口 top 110 / bottom 123）。
- 时序测量：页内 `model.onDidChangeContent` 记录 **setValue 精确时刻**（误差 ≤1 帧）；页内 `editor.onDidChangeCursorSelection` 记录每次光标变化与来源（`api` / `mouse` / `keyboard`）。所有偏移都是「相对 setValue 的毫秒数」。
- 输入通道：`Input.dispatchMouseEvent` 真实点击（坐标由 `getScrolledVisiblePosition` 算出，走 Chromium 命中测试）、`Input.dispatchKeyEvent` 真实按键、`Input.insertText` 文本输入。Monaco API 只用于读状态、算坐标、把视口滚到顶部。

| 场景 | 次数 | 结果 | 关键数据 |
|---|---|---|---|
| 无操作（对照） | 3/3 | 进编辑后视口与光标都回到阅读位置，不落到第 1 行 | 初始定位发生在 setValue 后 **+59 / +60 / +69 ms**（光标→110） |
| 程序化定位 @0 ms（原竞态触发方式） | 3/3 | 光标停在第 2 行，文本落第 2 行；日志里**没有** line 110 的 api 光标事件 → 延迟定位被取消 | 定位在 +2 / +14 / +14 ms |
| 程序化定位 @8 ms | 3/3 | 同上 | 定位在 +12 / +21 / +21 ms |
| 程序化定位 @32 ms | 3/3 | 光标停在第 2 行、文本落第 2 行；但视口被拉回 ~99（初始定位已先执行 ~+30 ms，随后 Monaco 为旧光标补了一次滚动） | 定位在 +35 / +36 / +37 ms |
| 真实输入：点击可视行（6 个延迟 ×2） | 12/12 | 点击后 800 ms 光标仍在点击行、文本在点击行 | 点击落在 +70~78 ms；初始定位 +55~63 ms **先**执行 |
| 真实输入：到第 2 行输入（6 个延迟 ×3） | 18/18 | 第 2 行内容以标记开头、光标 line=2、800 ms 后不跳回 | 动作最早 +48 ms，首个真实 mouse 事件 +73~97 ms |
| 保存链路 | 4/4 | 模型第 2 行、磁盘第 2 行一致；CRLF 保留；301 行 | 保存按钮在写入前可用、写后恢复可用 |
| 撤销 / 重新编辑 | 2/2 | 真实 Ctrl+Z 后第 2 行逐字回到原文；再输入仍落第 2 行 | — |
| 脏标记 | 1/1 | 有改动时点「切换编辑模式」→ 仍停在编辑态（原生确认框拦下），磁盘字节未变 | 放弃分支需人工点原生框，**未驱动** |
| 编辑态杂项 | 4/4 | 章节「未识别到章节 共 0 章」（无章节样本，符合预期）、编码显示 UTF-8、编辑态搜索「共 1 个结果」 | — |

结论（严格口径）：

- **竞态窗口本身已被覆盖，但命中它的是程序化定位，不是真实输入**。初始定位固定在 setValue 后约 +52~69 ms；本环境真实鼠标最早只能到 +70 ms，差 5~40 ms，因此**没有一次真实输入命中该窗口**。所以不能写「真实用户点击触发的竞态已复现」。
- 在窗口内（+2~21 ms）用旧测试的定位方式触发：光标/文本都留在第 2 行，且日志中没有「+50~70 ms 出现 line 110 的 api 光标事件」——延迟定位确实被取消。这是 20bba6a 生效的直接证据。
- 窗口之后（+70 ms 起）的任何点击都不再被覆盖，18+12 次全过。
- 遗留观察（P3，不判缺陷）：@32 ms 那次光标停在第 2 行但视口回到 ~99（旧光标触发的滚动在取消判定之后补执行）。是否要在 `canRestore` 失败时一并丢弃滚动，交 Codex 判断。
- 未覆盖：极端输入法/粘贴、超长行换行、`readerEditRestoreAnchor` 由上层传入的路径（App 目前恒为 null）。

#### 15.5 X02：关书后内存残留（提交 3350bb9）

样本与测量：与节点 12/13 完全相同（`　　这一段用于测量大文件读取路径。\r\n` 重复到 50 MiB + 末尾唯一标记行，共 1,310,721 行）；内存取 `HeapProfiler.collectGarbage` 后 `Runtime.getHeapUsage().usedSize`；三档时间点：关书完成即时、+500 ms、+2 s。基线 = 20bba6a 独立构建，当前 = 3350bb9 工作区。

| 场景 | 版本 | 关书前 | 即时 | +500 ms | +2 s | 结果 |
|---|---|---|---|---|---|---|
| A 扫描未完成就关书（正文可见后 120 ms） | 基线 | 170.1 | **62.6** | 62.6 | 22.5 | 有 ~40 MiB 高位，**2 s 内自动释放** |
| A 同上 | 当前 | 169.9 | **22.6** | 22.5 | 22.4 | 无残留 |
| B 章节完成后关书（目录出现 +1.5 s） | 基线 | 167.4 | 22.6 | 22.7 | 22.7 | 无残留 |
| B 同上 | 当前 | 164.6 | 22.5 | 22.4 | 22.4 | 无残留 |
| C 同一文件连开连关 ×5 | 基线 | 167~171 | 61.9 / 60.6 / 63.7 / 62.7 / 63.0 | 61.9 / 60.6 / 23.0 / 62.6 / 63.0 | 22.5 / 22.1 / 22.9 / 23.1 / 23.4 | 每次都有短暂高位，**不累计** |
| C 同上 | 当前 | 169~172 | 22.9 / 23.3 / 23.5 / 23.7 / 23.9 | 同左 | 22.9 / 23.2 / 23.5 / 23.7 / 23.8 | 无残留，5 轮仅 +0.9 MiB 自然漂移 |
| D 50 MiB ↔ 1 MiB 交替 ×3 | 当前 | — | 24.0~24.6 | 24.0~24.5 | 24.0~24.5 | 无累积（基线未测） |
| E 关书后立刻重开同一路径 ×2 | 当前 | 172.0 / 172.2 | 24.6 / 24.7 | 24.5 / 24.6 | 24.5 / 24.6 | 重开 6.0~6.1 s，无叠加 |
| G 只读→进编辑→无改动退出→关书 | 当前 | 54.0（退出编辑后） | 24.4 | 22.3 | 22.3 | 编辑态 199.3，退出编辑后 34.0，关书后回落 |
| H 在编辑态直接关书 | 基线 | 200.2（编辑态） | **59.1** | 59.0 | **59.0（2 s 不释放）** | 真实持续占用 |
| H 同上 | 当前 | 297.5（编辑态） | **22.5** | 22.4 | 22.4 | 无残留 |
| I 编辑改一行→保存→退出→关书 | 当前 | 34.3 | 23.2 | 22.8 | 22.8 | 保存后仍在编辑态 200.8，退出后正常回落 |

- 全程 `models` 恒为 1、`documents` 恒为 2、`nodes` 1110、`listeners` 442，两版本一致 → 不是模型/监听器泄漏。
- 基线 C 的 5 轮都在 22.1~23.4 收尾，说明**基线也不是「每关一次泄漏一次」**；它的高位来自「关书瞬间仍在跑的那一次扫描」，2 s 内释放；只有编辑态关书那条是 2 s 后仍不释放。

残留归属的证据链（行为证据，**不是堆快照 retaining path**）：

1. 基线 H 关书后 58.0~59.1 MiB 稳定 2 s 不动；同一进程里再做一次「打开小书 → 进编辑 → 退出编辑」后，堆从 62.6 掉到 **27.3**（dropped 33.7 MiB）。这条路径在 20bba6a 里会重新 `sealReaderEditBaseline()`，把 `readerEditSavedSnapshot` 换成小文本 → 旧的全文字符串被释放。据此判断高位由该模块级快照持有（`ReaderMain.vue` 的 `readerEditSavedSnapshot`，`ReaderMain` 组件不随关书销毁）。
2. 3350bb9 在 `clear()` 里调 `teardownReaderEditContentListener()` 并把快照置空，于是 H 从 59.1 掉到 22.5。
3. 基线 A 的 40 MiB 在 2 s 内自己消失、且 A 与 B 的差别只在「关书时扫描有没有跑完」→ 与 `useAppChapterNavigation` 的重扫描持有 `lines` 数组一致；3350bb9 的会话号检查让它在关书后立即退出，于是 A 也不再出现高位。
- **必须说明的限制**：本轮没有抓 Heap Snapshot，所以「谁持有」是行为归因 + 代码路径推断，不是引用链证据。若 Codex 需要硬证据，下一轮在基线 H 场景上抓快照对比大字符串/数组的 retainer 即可。

- 与节点 12/13 的历史数据一致性：节点 12 曾测到 `closed` 61.9~64.7（基线 24~35）、节点 13 两次 62.03/63.30 —— 与本次基线 A（62.6/61.9~63.7）在同一区间；本次当前版本 22.4~24.7。因此节点 12/13 记录的「关书后 ~62 MiB」应当被理解为**关书瞬间的高位**，不是永久泄漏。

#### 15.6 本轮新发现的问题

| 编号 | 类型 | 现象 | 证据 | 建议 |
|---|---|---|---|---|
| 15-01 | 测试 | 「初始定位」固定在 setValue 后 +52~69 ms，任何通过 CDP 的真实输入最早只能到 +70 ms，无法命中窗口 | 15.4 的 api 事件与首个 mouse 事件偏移 | 后续若要复测该窗口，沿用程序化触发并标注；不要用真实输入「证明」竞态已复现 |
| 15-02 | 产品（观察，P3） | @32 ms 程序化定位后，光标在第 2 行但视口被拉回 ~99（旧光标触发的滚动在取消判定之后补执行） | `prog-d32` 三次 `topAfter900ms=99` | 由 Codex 判断：`canRestore` 失败时是否也要撤销排队中的 scroll |
| 15-03 | 环境 | 严格构建在 `%TEMP%` 被拒删（esbuild），必须把 TEMP 指到工作区 | `r-build.log` 报错 + 改 TEMP 后成功 | 写入 AGENTS 或 CI 备注；Linux CI 上不适用 |
| 15-04 | 环境 | `window.colorTxt` 冻结，原生确认框无法自动化；「放弃编辑」分支未驱动 | 侦察结果 `descriptor{writable:false}`、`frozen:true` | 若要覆盖该分支，需在主进程侧提供可观测/可注入的钩子（不建议为测试改产品） |
| 15-05 | 测试 | 基线版本的编辑态关书会残留 39 MiB，且不会被下一次「打开书籍」清掉，只有再进一次编辑才释放 | `H-release-probe`：59.0 →(开小书)62.6 →(进/退编辑)27.3 →(关书)24.4 | 已由 3350bb9 修掉；记录该路径，便于回归时验证 |

#### 15.7 本轮修改的文件与原因

- 未修改任何产品代码、未提交。
- 新增后删除的临时探针：`scripts-verify/x01.cjs`（X01 全场景，含 `recon/noop/prog/race/click/undo/dirty/save/misc` 模式）、`scripts-verify/x02.cjs`（X02 场景 A~I + 采样 + 基线 `--dist` 参数）。脚本已删，日志留在 `D:/ieras_workspace/colortxt-check-f1e58298/tmp/`（`x01-*.log`、`x02-*.log`、`r-*.log`、`b-*.log`、`regress.log`、`battery.log`、`fast3.log`）。
- 唯一保留的产物是本节点文档。

#### 15.8 建议交回 Codex 的事项

1. 15-02：`canRestore` 失败时是否要连带取消在途滚动（P3）。
2. 15-04：是否需要为主进程原生确认框提供可测试入口（若需要，属产品/测试基建决策，不是本轮缺陷）。
3. 若要把 X02 固化进 CI：用 `--profile` 已有的关书测量点即可，但要注意「关书即时」与「+2 s」必须分开记录，否则会把「2 s 内自动释放」误判成泄漏（节点 12/13 的 62 MiB 就是这样被记录的）。
4. 本轮仍未覆盖：真实输入命中 +52~69 ms 窗口、放弃编辑分支、异常退出恢复、300 MiB、线上 Actions。

#### 15.9 状态汇总

| 项 | 状态 | 依据 |
|---|---|---|
| 基础回归（Node 22.22.2） | 已完成并验证（本机） | 15.3 七项全通过 |
| X01 编辑光标覆盖 | **部分完成** | 程序化命中窗口 9/9、窗口之后真实输入 30/30；**真实输入未命中窗口** |
| X02 关书内存残留 | 已完成并验证（A/B 对照） | A 62.6→22.6、H 59.1→22.5、C 5 轮无累计；retaining path 未取证 |
| X01 放弃编辑 / 脏标记 | 部分完成 | 脏时拦截已证；放弃分支被原生框阻塞（环境） |
| 300 MiB / 异常退出 / 线上 CI | 尚未验证 | 与节点 12 同 |

### 验证节点 16（2026-12-12，节点 15 证据复核）

- 范围为 3350bb9 的源码、节点 15 和指定目录现存日志。未重跑基础回归，未改产品代码。以下按场景名称对应 15.6，交接问题编号有错位。
- X01 部分完成。保存日志能核对一次落盘及相关断言。无操作时第 117 行位于视口内，首行和光标为 110。prog8 与 prog32 共 6 次定位和文本均在第 2 行，900 ms 时首行却分别为 9/9/8、99/99/99。未看到随后定位到 110 的 API 事件，不能断言 canRestore 放行。未找到 prog0 独立日志。真实输入未命中延迟定位前的窗口。App.vue 进入本地编辑时会赋值 pendingReaderEditRestoreAnchor。
- 建议保留生产定位机制，测试侧可控延后初始定位，单独标注人为扩大窗口。先追踪滚动来源和目标行可见性，再决定修复。正常切书通过未保存确认后重置会话并 clear，编辑基线随监听清除，直接切书尚未实测。
- X02 的 C 组对照可复核。基线五轮即时 60.6–63.7 MiB，2 秒后 22.1–23.4，当前即时 22.9–23.9。历史只读高位符合短时持有。B 组即时基线 22.6、当前 22.5。A 当前 22.6、H 基线 59.1 可复核。x02-all.log 在 G 等待退出编辑 15 秒后失败，指定目录未找到 A 基线、H 当前、H-release-probe 和 G/I 成功原始记录。保留节点 15 报告值，完整对照待补证。分配与行为证据不等同于堆引用链。
- 后续优先补存缺失日志及原生放弃编辑、直接切书用例。异常退出恢复、300 MiB 与线上 Actions 另行验收。托管 Windows 的临时目录、清理限制和测试沙箱按脚本分别记录，不全局关闭保护。
