# 番茄核心 M0～M2 Windows 验证记录

日期：2026-11-04。范围：Windows x64；M3 和账号书架同步不在本次范围。源码与产物尚未提交或发布。

## M0：独立核心和真实接口 — PASS

- `D:\mywork\fqapp\rust\src\bin\colortxt-fanqie-core.rs` 新增独立入口，复用现有 `fqapi_core`，通过 stdin 传入运行目录和设备池密钥，以回环临时端口启动；stdin 关闭时退出。
- `cargo build --manifest-path rust/Cargo.toml --locked --release --bin colortxt-fanqie-core` 成功。`cargo test --manifest-path rust/Cargo.toml --locked --test static_and_loopback --test loopback_guard`：33/33 通过。
- 临时目录中启动核心，`/health`、搜索「十日终焉」、详情、1496 章目录及正文均成功，正文长度 3478；进程退出码 0。

## M1：ColorTxt 开发链路 — 部分通过

- 使用 Node 22.22.2，`npm run typecheck` 与 `npx electron-vite build` 通过。`better-sqlite3`、`opencc` 原生模块重建成功。重建需要本机真实 Python 路径；WindowsApps 的 `python.exe` 别名会导致 MSB8066 / 9009。
- 用预编译核心、隔离用户目录和 Electron API 替身运行主进程的番茄适配层：三个并发请求共用同一地址；`/health`、搜索和停止后重启成功。经 ColorTxt `service.ts` 的真实上游调用，第一页搜索返回 20 本，第二页经跨页去重后返回 16 本且无重复，详情为「十日终焉」，目录 1496 章，正文转换后 2417 字符。上游动态排序确实会在相邻两页返回重复 bookId，因此保留游标并在同一搜索会话去重。
- 源码保留 `fanqie://novel`、`fanqie://book/<bookId>`、`fanqie://chapter/<itemId>`，缓存仍先读本地章节文件，未改动书架数据库结构。此项是静态兼容性检查，尚未用已有用户数据手动回归。
- **待桌面验收：** 当前命令执行环境中，Electron 35.4.0 的 `electron.exe --version` 直接以 `0x80000003` 退出，因此无法在此环境打开 UI 验证找书、阅读、离线缓存和设置面板。替身验证不能代替 Electron 的 `safeStorage` 实测。

## M2：Windows 打包 — 产物通过，安装运行待验收

- `npx electron-builder --win nsis portable --publish never` 成功，生成 `release/colortxt-3.8.14-Setup.exe` 和 `release/colortxt-3.8.14-Portable.exe`。`release/win-unpacked/resources/fanqie-core/win32-x64/` 内有核心、协议清单和 fqapp 许可证；核心 SHA-256 与源产物、清单一致。
- `beforePack` 在裁剪依赖前验证核心和 Windows x64 架构。正式构建只复制预编译产物，不要求日常开发安装 Rust；只有生成或修改核心时需 Cargo/Rust。
- **待桌面验收：** 从 `release/win-unpacked` 运行的核心在本命令环境里无法写入新建的临时运行目录，返回 Windows `os error 5`；同一 SHA-256 的预备目录核心可正常启动和搜索。这是路径相关的执行环境限制，需要在普通 Windows 桌面会话中复核安装版、便携版、含空格/中文路径、退出清理和旧缓存。
- 发布流水线尚无可获取的预编译核心产物；目前构建清单记录 `sourceDirty: true`，对应 fqapp 新入口尚未提交。Windows 本地包可供验收，但不能据此宣称 CI 可复现或对外发布就绪。发布前需固定 fqapp 源码版本、分发核心产物与许可证材料，并在 CI 中准备该产物。

## 本次改动和后续边界

ColorTxt 复用 `src/main/fanqie/` 原有 backend/service/IPC，新增 `runtime.ts` 负责进程和安全存储，新增 `scripts/fanqie-core.mjs` 负责产物准备；preload、设置面板、书源查找、共享类型、入口和打包配置做局部调整。fqapp 仅新增独立入口；既有 `rust/src/server.rs` 用户改动保留。两个仓库均未提交、推送或发布。

下一步在普通 Windows 桌面会话完成上述手动场景，再确定 M2 是否 PASS；M3 按用户要求忽略。
