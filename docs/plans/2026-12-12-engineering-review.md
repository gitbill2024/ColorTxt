# ColorTxt 工程复核（2026-12-12）

复核范围为 9fd1ed6 到 85c8c24 的七次提交及 CI 修复 7632936。按关键路径静态抽查，运行证据来自下列 Linux 工作流。WorkBuddy 的专项测试与节点 17 独立维护。

## CI 已完成并验证

[首次运行](https://github.com/gitbill2024/ColorTxt/actions/runs/48983822640) 在窗口测试启动时报 SUID sandbox helper 配置错误，Electron 异常退出后父进程取得 null。构建与应用冒烟均被跳过。

[修复提交](https://github.com/gitbill2024/ColorTxt/commit/7632936) 仅在 Check 的 Xvfb 命令前设置 ELECTRON_DISABLE_SANDBOX。该变量在 [Electron 35.4.0 源码](https://github.com/electron/electron/blob/v35.4.0/shell/app/electron_main_delegate.cc) 中按是否存在判定。其他进程要恢复默认行为应移除该变量。测试窗口运行时没有 Chromium 沙箱，不能用这次结果证明产品沙箱启动正常。

[修复后运行](https://github.com/gitbill2024/ColorTxt/actions/runs/48984917891) 在 main 上成功。npm ci、类型检查、单测 63/63、窗口 1/1、严格构建、离线原型四轮（ticks 18/3/6/18）、ABI 7/7（包含 sharp 占位模块）及完整应用冒烟通过。取色器创建一层并取消返回 null。单次 50 MiB 正文可见 4187 ms、全文完成 4367 ms、搜索 1003 ms。该组计时不作为跨机性能阈值。未单独运行 PR 快速档、macOS 或发布打包。

## 七次提交的关键检查

| 提交 | 核对结果 | 后续观察 |
| --- | --- | --- |
| 784cf76 | 窗口脚本和应用脚本继承进程环境。此前缺件已随下列提交进入仓库 | 线上通过的是默认分支完整档 |
| 0a85c18 | main/index.ts 在注册主业务处理器前安装发送方守卫。saveEncodedText 写同目录临时文件并复查目标元数据后替换 | 最后一次检查与 rename 间仍有时间差，不能承诺任意并发写入都可检测 |
| 19d0d7f | WebDAV 新建用 If-None-Match，覆盖优先强 ETag，缺少时用修改时间，缺少有效条件则拒绝 | 服务端是否兑现条件写入取决于实现。未访问真实云端 |
| 95da512 | npm ci、测试清单、补丁和原生模块在 Linux 检查中可用 | electron-after-pack.mjs 固定查找 appOutDir/resources，未覆盖 macOS 的 .app/Contents/Resources 目录。先分平台核对包内词典，再决定是否调整 |
| 20bba6a | 编辑基线已提前，初始定位带取消判断 | 取消前已排队的滚动需单独取证 |
| 3350bb9 | 流重置会话号和清除编辑基线均已接入 | 章节扫描在让出后检查失效。节点 16 所列 A/H 原始证据仍待补齐 |
| 85c8c24 | 文档提交，保留历史及证据缺口 | 线上结果更新见本页 |

## X01 静态分析，根因尚未验证

1. App.vue 2648 在进入编辑前保存视口锚点。ReaderMain.vue 1058 加载原文，1108 判断会话、交互和模型版本。外层两帧加恢复函数内两帧后，1283 才决定是否继续。若返回 false，这次恢复的 setScrollTop、setPosition 及后续归一化都不会执行。
2. 锚点恢复调用 monacoScrollType(false)，对应即时滚动。另一路模式监听在 1686 附近更新编辑器选项并于 nextTick 重新布局。4281 的归一化会重新布局并在边缘调整滚动位置，不能凭视口首行 99 就推定这个函数直接跳到了 99。
3. constants/appUi.ts 默认启用平滑滚动。当前安装的 Monaco 中 codeEditorWidget.js 的 revealLineNearTop 和 revealLineInCenter 默认请求平滑滚动。viewLines.js 的 onRevealRangeRequest 使用目标视口计算位置，小于等于一行的距离会改为即时。scrollable.js 的 setScrollPositionNow 会取消旧动画。取消产品定位本身不等于执行一次即时滚动。
4. useAppWindowBindings.ts 461、501 在流结束路径也可能恢复视图或锚点。useTxtStreamPipeline.ts 375 和 useFullscreenViewportPreserve.ts 124 分别涉及展示重建与全屏切换。只有时间线确认对应条件命中后才能归因。

最小区分实验为固定相同样本与目标行，分别将前置第 117 行定位、后续第 2 行定位设为默认或即时滚动，形成四组。每组记录 setValue 前是否已停滚、实际交互时间、最后一次滚动调用栈和目标行可见性。增加用户仅滚轮移动的对照，因为现有 interrupt 只监听鼠标按下、键盘与选区。若仅默认滚动组异常，先排除探针自身遗留动画。不要通过末尾重新定位掩盖现象。

## 工作区及维护建议

- 已有三份书源文档为原内容迁移，README、DOCS 与迁移应成组交付。保留暂存状态。两份审计和交接报告建议保留作历史参考，正式纳入前检查本机路径与当时的验证口径。
- .workbuddy 包含本地记录和临时目录，历史 release-* 为打包输出。保留本地，不批量清理或添加宽泛忽略规则。备用打包脚本会生成时间戳目录并另行编排构建命令，与主脚本存在重复维护风险。若需要长期保留，优先复用主脚本的输出目录参数。
- ReaderMain.vue 同时承担模式切换和多处异步定位。优先在既有恢复函数统一检查会话和用户意图，保留滚动来源信息，等复现后再改。App.vue 已分别委托文件会话、章节与窗口绑定，后续改动留在各自职责位置。
- 发布前单独核对跨平台 OpenCC 词典路径与打包脚本差异。常规冒烟从 dist 运行，不能验证安装包内资源。
