# ColorTxt 代码审计与加固报告

> 审计周期：2026-12-09 ~ 2026-12-12
> 基线版本：`colortxt@3.8.14`（Electron 35.4.0）
> 审计方式：只读代码走查 + 类型检查 + 单元测试 + 构建实测
> 修复原则：**不改变现有功能与用户体验**；会改变行为的项一律单列，由项目所有者决定

---

## 一、项目概况

| 项目 | 数据 |
|---|---|
| 源码文件 | 682 个（`.ts` / `.vue`） |
| 代码行数 | 219,466 行 |
| 技术栈 | Electron 35.4.0 + Vue 3 + Monaco Editor + TypeScript |
| 构建 | `electron-vite`（main / preload / renderer 三入口）→ `electron-rebuild` → `prune-pack-deps.mjs` → `electron-builder` |
| 数据库 | better-sqlite3 + sqlite-vec |
| 本地能力 | opencc（简繁）、@node-rs/jieba（分词）、onnxruntime-node + @huggingface/transformers（向量检索） |

### 模块分布

| 模块 | 文件数 | 职责 |
|---|---|---|
| `src/main/bookSource/` | 51 | 书源引擎（Legado 兼容）：规则解析、JS 运行时、WebView 过挑战、同步 HTTP helper |
| `src/main/ai/` | 40 | AI 对话、RAG、嵌入、向量检索 |
| `src/main/dictionary/` | 13 | 词典（StarDict / Dict / Slob / Bgl / MDict），DictZip 分块解压 |
| `src/main/voiceRead/` | 12 | 语音朗读（Edge TTS、Win SAPI） |
| `src/renderer/src/components/` | 112 | 主界面组件（阅读器、文件列表、AI 面板等） |
| `src/renderer/src/bookSource/` | 60 | 书源编辑与找书 UI |
| `src/renderer/src/utils/` · `composables/` · `services/` | 54 · 52 · 31 | 渲染层工具、组合式逻辑、服务层 |

### 巨型文件（可维护性风险）

| 行数 | 文件 |
|---|---|
| 5,594 | `src/renderer/src/components/ReaderMain.vue` |
| 4,657 | `src/renderer/src/App.vue` |
| 3,036 | `src/renderer/src/bookSource/components/FindBookReaderPanel.vue` |
| 3,004 | `src/main/bookSource/engine/analyzeRule.ts` |
| 2,854 | `src/renderer/src/bookSource/components/FindBookPanel.vue` |

---

## 二、缺陷总览

| 级别 | 数量 | 主题 | 当前状态 |
|---|---|---|---|
| **P0** | 3 | 书源 JS 沙箱、TLS 校验、IPC 无鉴权 | IPC 已修；TLS 与 JS 迁出**未修（业主决定）** |
| **P1** | 6 | 验证窗底栏 `nodeIntegration`（当前不可利用）、密钥静默丢失、依赖漏洞、幽灵依赖、HTML 注入、Cookie 共用 | 3 项已修，3 项未修 |
| **P2** | 6 | 主进程阻塞、巨型组件、全局错误处理、CI 缺失、补丁静默失配、文档过时 | 4 项已修，2 项未修 |

统计口径：IPC 注册点为 2026-12-12 实测（235 处 `ipcMain` 注册，字面量去重 105 个 channel，其余为循环内动态注册）；`npm audit` 与依赖公告为 2026-12-09 快照。

---

## 三、缺陷明细

### P0-1 书源 JS 在主进程执行，沙箱可逃逸

- **现象**：第三方书源 JS 通过 `node:vm` 在主进程执行。`rhinoRuntime.ts:119-121`、`sharedJsScope.ts:243/481/512` 直接 `vm.createContext` + `vm.runInContext`；沙箱内传入的是**宿主活对象**（`javaBindings`、`cookieBindings`、`cacheBindings`、`sourceWrapper`、`log` 等函数与闭包）。
- **影响**：`node:vm` 不是安全边界。恶意书源可通过宿主函数拿回主进程作用域，读取文件、写磁盘、发任意网络请求；一旦卡死或 OOM 直接拖垮整个应用（无渲染进程隔离）。
- **位置**：`src/main/bookSource/engine/rhinoRuntime.ts`、`sharedJsScope.ts`、`jsExtensions.ts`（27KB 宿主扩展）
- **建议**：迁至 `utilityProcess`，宿主能力改为 RPC 白名单。**本项目暂不实施**，原因见 §5。

### P0-2 同步 HTTP helper 关闭 TLS 校验

- **现象**：`syncBookSourceFetch.ts` 通过 `spawnSync` 调用 `scripts/binary-fetch-helper`，以满足 Legado 的同步 `java.ajax` 语义。该 helper 在 `main.cjs:42-44` 调用 `session.setCertificateVerifyProc((_request, callback) => callback(0))`，**无条件接受任何证书**。
- **影响**：中间人可篡改书源正文；影响面覆盖所有依赖同步 HTTP 的书源。注意 helper 使用 `persist:colortxt-binary-fetch` 独立 partition，该放宽仅作用于 helper 的 session，不影响主窗口。
- **位置**：`scripts/binary-fetch-helper/main.cjs:42-44`、`src/main/bookSource/engine/syncBookSourceFetch.ts`
- **建议**：恢复校验并提供「危险书源」显式开关。**未修（业主决定）**。

### P0-3 IPC 通道无发送方校验 ✅ 已修

- **现象**：全项目 235 处 `ipcMain` 注册，无一校验 `event.senderFrame`。
- **影响**：书源后台 WebView、登录验证窗等**加载第三方内容**的 webContents 可任意调用主进程能力，包括 `shell:openExternal`、`shell:openPath`、文件读写。
- **修复**：见 §4.1。

### P1-1 登录验证窗底栏 `nodeIntegration: true`（当前不可直接利用，属纵深防御缺口）

- **现象**：验证窗主页面与内容页均为 `contextIsolation: true`，但底栏 BrowserView 为 `nodeIntegration: true` + `contextIsolation: false` + `sandbox: false`（`sourceVerification.ts:467-473`），且被 `trustRendererWebContents()` 登记为可信 IPC 来源。
- **当前风险**：经复核，底栏加载的是 `data:text/html` 内联静态页面（`verificationToolbarHtml()`，`sourceVerification.ts:140`），**模板内无任何外部字符串插值**，并自带 `CSP default-src 'none'; script-src 'unsafe-inline'`。因此当前**不存在可注入点**，这一项的实际可利用性低于初次审计的判断。
- **真实缺口**：这是结构性的。一旦日后给底栏加任何动态内容（显示书源名、来源 URL、错误信息），立即构成 XSS → 主进程 RCE；且它同时具备「可信 IPC 来源」身份，放大后果。
- **建议**：改为 `contextIsolation: true` + preload 白名单，**在底栏做任何动态化之前必须完成**。**未修（业主决定）**。

### P1-2 密钥 backend 切换静默丢密钥 ✅ 已修

- **现象**：`secretStorage` 在主 backend（如 DPAPI）解密失败时直接返回空，不回退另一 backend。
- **影响**：系统更新或用户漫游后，API Key、WebDAV 密码**静默丢失**，用户只看到「需要重新登录」。
- **修复**：见 §4.1。

### P1-3 依赖已知漏洞

| 包 | 版本 | 说明 |
|---|---|---|
| `electron` | 35.4.0 | 已发布 35.7.5 修复多个高危公告 |
| `pdfjs-dist` | 5.6.205 | 命中高危公告，修复在 6.x |
| `@xmldom/xmldom` | 0.9.10 | 命中公告 |
| `ws` | — | 命中高危公告 |

- `npm audit` 全量：54 项（2 critical / 32 high / 15 moderate / 5 low）。注意需 `--registry=https://registry.npmjs.org`，默认 npmmirror 不支持 audit。
- **未修（业主决定）**，因 Electron 大版本升级会牵动原生模块 ABI 与全部打包验证。

### P1-4 幽灵依赖 ✅ 已修

- `undici`、`domhandler` 被直接 `import` 但未在 `package.json` 声明，仅因传递依赖恰好存在才能构建。任一层级依赖升级即崩。
- **修复**：显式声明 `undici`(dependencies) / `domhandler`(devDependencies)。

### P1-5 HTML 无消毒直接注入 ✅ 已修

- **现象**：AI 回答（marked 渲染）与词典释义 HTML 均 `v-html` 直出，仅做了手写正则过滤。
- **影响**：AI 返回内容或词库内容可含 `<img onerror>`、`javascript:` 等，渲染进程具备 preload 暴露的 IPC 能力，可放大为提权链。
- **修复**：见 §4.2。

### P1-6 各书源共用 Cookie 罐

- 单一 session 承载全部书源 Cookie，A 书源可读到 B 书源登录态。
- **未修（业主决定）**：按书源隔离 partition 会改变登录体验（需重新登录所有源）。

### P2-1 书源同步 JS 阻塞主进程

- 同步 HTTP 最长阻塞主进程 30s（现默认 90s，可用 `COLORTXT_SYNC_HTTP_TIMEOUT_MS` 覆盖）。阻塞期间窗口无响应。
- **部分缓解**：超时可配置、缺 helper 时立即抛明确错误（原行为是拉起一个「找不到应用」的 Electron 进程）。根本解法依赖 P0-1 迁出。

### P2-2 巨型组件

`ReaderMain.vue` 5,594 行、`App.vue` 4,657 行。单文件承载状态、渲染、事件、业务规则，改动回归面不可控。**未修**（属长期重构）。

### P2-3 无全局错误处理 ✅ 已修

- 主进程未捕获的 Promise rejection 静默消失，线上问题无法定位。
- **修复**：`src/main/index.ts` 增加 `unhandledRejection` / `uncaughtException` 日志。

### P2-4 CI 不跑类型检查与测试 ✅ 已修

- `release.yml` 直接构建，类型错误与测试回归可被打进安装包。
- **修复**：构建前插入 `npm run typecheck` + `npm test`。

### P2-5 补丁脚本失配静默跳过 ✅ 已修

- `electron.vite.config.ts` 中 Monaco 源码补丁按精确字符串锚点匹配，Monaco 升级后锚点失配只静默跳过，产物行为悄悄变化。
- **修复**：未命中时打印告警；`COLORTXT_PATCH_STRICT=1` 转为构建错误。

### P2-6 项目文档与实现不符 ✅ 已修

- `AGENTS.md` 描述「无测试」，实际已有 `node:test` 套件且 CI 会执行。
- **修复**：更正测试说明与构建链路描述。

---

## 四、已实施修复

### 4.1 批次 A：安全加固（不改变任何现有行为）

| # | 改动 | 位置 |
|---|---|---|
| A1 | 新增 IPC 发送方守卫：统一包装 `ipcMain.handle/handleOnce/on/once/addListener`，只有经 `trustRendererWebContents()` 登记过的 webContents **主 frame** 可通信；拦截时打 `[ipc-guard]` 告警（同 channel+source 只报一次） | `src/main/ipcSenderGuard.ts`（新增） |
| A2 | `installIpcSenderGuard()` 必须先于一切 IPC 注册执行 | `src/main/index.ts` |
| A3 | 登记所有自有窗口：主窗 / 找书窗、隐身阅读、隐身设置、取色覆盖层、登录验证窗底栏。**书源后台 WebView 与验证窗第三方页面不登记** | `windowFactory.ts`、`stealthReader.ts`、`stealthSettingsWindow.ts`、`eyedropper.ts`、`sourceVerification.ts` |
| A4 | `shell:openExternal` 仅直开 http/https/mailto，其他协议先弹确认；删除无调用方的 `fs:emptyDir` | `src/main/ipcHandlers.ts`、`src/preload/index.ts` |
| A5 | 密钥解密失败自动回退另一 backend；**空串视为失败**（回归测试抓到的边界：短载荷不抛错而返回空串） | `src/main/secretStorage.ts` |
| A6 | 路径包含判断改用 `path.relative`；WebDAV 相对路径拒绝 `..` | `scriptImport.ts`、`registerWebDavIpc.ts` |
| A7 | 显式声明幽灵依赖；补丁失配告警；CI 加 typecheck + test | `package.json`、`electron.vite.config.ts`、`release.yml` |

**验证**：`typecheck` 通过；`npm test` 全绿；IPC 守卫桩测试 6/6；`secretStorage` 回归通过。

> 注意：真实 Electron GUI 无法在 IDE 集成终端启动（`exit=3`，`NODE_OPTIONS` 注入了 IDE 沙箱 shim），相关实测需在系统终端执行。

### 4.2 批次 B：性能与注入防护三项

#### B1 词典不再整份入内存

- **根因**：`dictZip.inflateChunkStreaming` 用 `pako.push(chunk, false)` 后读 `infl.result`，而 pako 只在 `Z_STREAM_END` 才产出结果 → 分块探测**从未成功**，所有 `.dict.dz` 都退化为「整份读入 + `gunzipSync`」。
- **改动**：
  - 分块解压改用 `node:zlib` 的 `inflateRawSync(..., { finishFlush: Z_SYNC_FLUSH })`
  - 未压缩 `.dict` 改 `FileDictBody`：句柄按需读
  - 整份 gzip 改 `TempFileDictBody`：流式解压到 `os.tmpdir()/colortxt-dict-*`，`close()` 时删目录 + 进程退出兜底清理
  - 解压失败才回退旧的整份内存路径
  - 探测改为首/中/末三块抽样
- **实测内存增量（48 MB 词典）**：

| 格式 | 修复前 | 修复后 |
|---|---|---|
| `.dict` | +48.2 MB | **+0.1 MB** |
| `.dict.gz` | +49.3 MB | **+3.1 MB** |
| `.dict.dz` | +49.3 MB | **+0.5 MB** |

#### B2 顺带修掉句柄泄漏

`DictZipChunkedDict` / StarDict / Dict / Slob / Bgl 增加 `dispose()`；`dictionaryService.closeDictionaryCaches()` 先摘缓存再关句柄；`dict:remove` 改为「先关句柄再 `rm`」。

> Windows 实测：句柄未关时 `rm` 失败，关闭后成功 —— 即「移除词典」功能在 Windows 上原本会留下删不掉的残留目录。

#### B3 同步 HTTP helper 进包 + 明确失败

- `scripts/binary-fetch-helper` 加入 `build.extraResources` → `resources/binary-fetch-helper`
- 目录查找顺序增加 `process.resourcesPath`
- 缺目录时立即抛明确错误（原行为会拉起一个「找不到应用」的 Electron 进程）
- 超时可用 `COLORTXT_SYNC_HTTP_TIMEOUT_MS` 覆盖

#### B4 HTML 消毒

- 新增 `src/renderer/src/utils/htmlSanitize.ts`（DOMPurify 3.2.7）
  - `sanitizeAiHtml`：html + svg + mathMl 白名单，禁 `style` / `form` / `iframe`
  - `sanitizeDictionaryHtml`：另放宽 `style` / `font` / `center` / `big` / `small`；`data:` 仅放行 `audio`/`image`（`afterSanitizeAttributes` 钩子）
  - `FORCE_BODY: true` 是必需的，否则 `<style>` 被解析进 head 而整段丢失
  - 按输入串 24 条 LRU 缓存，避免模板内重复消毒
- 接入点：`AiMarkdown.vue`（消毒在 `injectChapterRefButtons` **之前**）、`ReaderDictionaryPopup.vue`（手写正则整体替换）

**验证**：jsdom 用例 24 + 9 条全过（jsdom 临时装在 `%TEMP%/ct-sanitize`，未进仓库）。

### 4.3 批次 C：测试补齐

- 新增 `src/main/dictionary/dictZip.test.ts`（5 例：raw / gzip / dictzip 读取一致性、临时文件清理、越界返回空）
- `npm test` 从 30 例增至 **35 例**，全绿
- 踩坑记录：`--experimental-strip-types` 不支持 TS 参数属性，`dictZip.ts` 构造函数改为显式字段赋值

---

## 五、未实施项（业主决定）

| 项 | 不做的原因 | 若日后要做的前置条件 |
|---|---|---|
| 书源 JS 迁出主进程（P0-1） | `host` 全是主进程活对象，`java.ajax` 是 Legado **同步**语义，迁出需全部改 RPC 或接受异步传染，会动到 `analyzeRule`(110KB)/`legadoAsyncJs`(77KB)/`sharedJsScope` 整个调用面 | 建议分两步：先迁纯计算（代码改写、正则分析），HTTP 与 WebView 留主进程 |
| 书源 TLS 校验（P0-2） | 部分书源站点证书配置不规范，恢复校验会直接打挂存量书源 | 提供「此源不安全仍要继续」显式确认 |
| Electron 35.4.0 → 35.7.5、PDF.js 6.x（P1-3） | 大版本升级牵动原生模块 ABI 与全部打包回归 | 单开分支，全套打包 + 真机验证 |
| 验证窗底栏 `nodeIntegration`（P1-1） | 经复核当前无可注入点（底栏为内联静态 HTML + `default-src 'none'`），改造收益低于改动登录流程的风险 | 底栏一旦要显示动态内容（书源名 / URL / 错误），**必须先**改 preload 白名单 |
| 按书源隔离 session（P1-6） | 会导致所有书源需重新登录 | 提供「迁移 Cookie」引导 |
| 巨型组件拆分（P2-2） | 纯重构，回归面大，无功能收益 | 按阅读器 / AI 面板 / 书源面板分阶段拆 |

---

## 六、打包验证（2026-12-11）

### 通过的环节

| 环节 | 结果 |
|---|---|
| `npm run typecheck` | 0 错误 |
| `npm test` | 35/35 |
| `electron-vite build` — main | 5,482 KB，789 模块，16.6s |
| `electron-vite build` — preload | 44.86 KB，130ms |
| `electron-vite build` — renderer | 2,943 模块，1m18s |
| `electron-rebuild` | Rebuild Complete（electron 35.4.0 / x64） |
| `prune-pack-deps` | node_modules 1376.5 MB → 890.7 MB |
| `electron-builder` | `app.asar` 115 MB 已生成、`彩读.exe` 已产出、asar integrity 已更新 |

### 阻断点：IDE 沙箱的批量删除保护

打包**未在 IDE 内完成**，失败点均与代码无关：

1. vite 清空 `dist/renderer/assets`（174 文件）→ `[SAFE_DELETE_BULK_CONFIRM_REQUIRED]`
2. 旧 `release/win-unpacked/chrome_100_percent.pak` → `Access is denied`，无进程占用，`genie-trash` 亦失败
3. 换 `release-build` 输出后 → electron-builder 删除冗余 locale `.pak` 恰好 **50 个**，撞上 `threshold: 50` 硬拦

根因：`NODE_OPTIONS` 注入 `node-language-shim.cjs`，接管全部 Node 文件删除路径；Bash / PowerShell 均经过它。

**结论：打包必须在 IDE 之外的独立终端执行**（项目根 `一键打包.cmd`，或 `npm run build`）。构建链路本身完好。

### prune 的副作用（已完成核查）

`prune-pack-deps` 只裁跨平台二进制，**不影响开发环境**：vite / typescript / vue-tsc / electron / electron-vite / electron-builder / better-sqlite3 / opencc 全部在位，`electron.exe` 在位，prune 之后 `typecheck` 仍 exit 0。

> `AGENTS.md` 原文写「After pruning, restore with `npm ci`」—— 仅更换打包平台或出现原生模块异常时才需要。

### 构建告警中已确认无害的项

| 告警 | 判定 |
|---|---|
| `missing: koffi@^3.3.2` | `prune-pack-deps.mjs` 对非 darwin 平台整棵删除。`koffi` 仅 macOS 摸鱼窗设系统光标用（`src/main/macNsCursor.ts`），Windows 包无影响 |
| `extraneous: jsdom@31 / @napi-rs/canvas / parse5 …` | 消毒测试期临时依赖残留，electron-builder 仅告警 |

---

## 七、遗留风险

1. **书源 JS 仍在主进程**：恶意书源可执行任意主进程代码，且可阻塞 UI。这是当前最大的结构性风险，只在用户可信书源的前提下可接受。
2. **TLS 校验关闭**：所有走同步 helper 的书源内容可被中间人篡改。
3. **各书源共用 Cookie**：跨源登录态泄露。
4. **依赖漏洞未升级**：Electron / PDF.js / ws 的高危公告仍在。
5. **无 E2E 与组件测试**：测试覆盖仅限少数纯逻辑模块，UI 与书源引擎全凭手工验证。
6. **安装包需在独立终端产出**：CI 走 GitHub Actions 不受影响，但本机 IDE 内无法一键出包。

---

## 八、附录：本次改动文件清单

**新增**

```
src/main/ipcSenderGuard.ts
src/renderer/src/utils/htmlSanitize.ts
src/main/dictionary/dictZip.test.ts
```

**主进程修改**

```
src/main/index.ts                        src/main/ipcHandlers.ts
src/main/secretStorage.ts                src/main/windowFactory.ts
src/main/stealthReader.ts                src/main/stealthSettingsWindow.ts
src/main/eyedropper.ts                   src/preload/index.ts
src/main/bookSource/engine/scriptImport.ts
src/main/bookSource/engine/sourceVerification.ts
src/main/bookSource/engine/syncBookSourceFetch.ts
src/main/webdav/registerWebDavIpc.ts
src/main/dictionary/dictZip.ts           src/main/dictionary/dictReader.ts
src/main/dictionary/stardictReader.ts    src/main/dictionary/slobReader.ts
src/main/dictionary/bglReader.ts         src/main/dictionary/dictionaryService.ts
src/main/dictionary/registerDictionaryIpc.ts
```

**渲染进程修改**

```
src/renderer/src/components/AiMarkdown.vue
src/renderer/src/components/ReaderDictionaryPopup.vue
```

**配置 / CI**

```
package.json            package-lock.json（仅 3 行新增，无版本漂移）
electron.vite.config.ts .github/workflows/release.yml
AGENTS.md
```

> `README.md`、`DOCS.md` 的改动与 `docs/` 目录重命名不属于本次工作范围。
