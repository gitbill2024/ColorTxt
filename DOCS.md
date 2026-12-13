# 开发文档

使用 Node.js 22.22.2。首次安装运行 `npm ci`，本地开发运行 `npm run dev`。Windows 番茄核心的准备步骤见 [README](./README.md#Windows-番茄小说开发准备)。

## 验证与构建

- 日常检查运行 `npm run typecheck` 和 `npm test`。窗口验证单独运行 `npm run test:window`。
- 应用冒烟测试读取已有 dist。源码变更后先设置 `COLORTXT_PATCH_STRICT=1` 并运行 `npx electron-vite build`，再运行 `npm run test:app:fast` 或完整的 `npm run test:app`。
- `npm run build` 会裁剪本地依赖并生成安装产物。仅验证应用时使用上面的构建命令即可。
- [稳定性计划与验证记录](./docs/plans/2026-12-12-stability-plan.md) 记录各轮样本、运行环境、覆盖范围与遗留问题。

## 功能与实现

| 文档 | 内容 |
| ---- | ---- |
| [开发构建](./docs/开发构建.md) | 安装依赖、本地开发、构建打包、发布、仓库目录结构 |
| [基础功能](./docs/基础功能.md) | 阅读器、侧栏、电子书、书签、快捷键、词典查词、数据存储等 |
| [语音朗读](./docs/语音朗读.md) | TTS 引擎、朗读方案、多音色、AI 说话人识别 |
| [AI功能](./docs/AI功能.md) | 对话、RAG、向量索引、角色卡、文生图、技能、Agent、智能排版 |
| [书源找书](./docs/书源找书.md) | Legado 书源引擎、找书面板、在线阅读与 IPC |
| [书源快速创建指南](./docs/书源快速创建指南.md) | 创建与调试书源的流程、字段速查、常见问题和实战示例 |
| [书源规则参考手册](./docs/书源规则参考手册.md) | 选择器、请求参数、变量系统、规则字段与 JavaScript API |
| [Legado 扩展机制与 API 参考](./docs/Legado扩展机制与API参考.md) | 订阅源、扩展机制、接口与数据对象参考 |
