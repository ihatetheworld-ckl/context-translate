# ContextTranslate 语境网页翻译

一款基于 Chrome Manifest V3 的实时网页翻译扩展：兼顾语境理解、排版无损与流畅体验。

## 核心特性

- **双引擎可插拔**：
  - **LLM 语境翻译（主力）**：支持 OpenAI 兼容协议（内置 DeepSeek / OpenAI / Gemini / Ollama 本地模型 / 自定义端点预设），结合页面标题、域名、摘要与自定义术语表进行批量流式翻译，告别生硬机翻。
  - **Chrome 内置本地翻译**：自动检测并使用 Chrome 138+ 桌面端原生 `Translator` / `LanguageDetector` API，未配置 API Key 时可零配置兜底。
- **无损网页结构**：
  - 默认 **双语对照模式**，保留原文节点与事件，仅注入样式隔离的 `<ct-trans>` 译文节点，自适应明暗主题与 Flex/Grid 紧凑布局。
  - 支持一键实时切换 **译文替换模式**（仅原地更新 `TextNode`）与毫秒级 **恢复原文**。
  - **行内标签保护**：自动保护段落中的超链接 `<a>`、加粗 `<strong>`、行内代码 `<code>` 等元素，翻译后链接与代码结构完整保留。
  - 支持穿透 **Open Shadow DOM**，自动跳过代码块、输入框及 `translate="no"` / `.notranslate` 区域。
- **视口优先与智能询问**：
  - 基于 `IntersectionObserver` + 防抖 `MutationObserver`，只翻译当前视口及即将滚动到的区域，适配 SPA 与无限滚动。
  - **无悬浮球、无划词打扰**：仅当检测到页面大部分正文需要翻译时，在右上角弹出轻量 Shadow DOM 询问卡片。

## 本地构建与安装指南

### 1. 安装依赖并构建

```bash
npm install
npm run check
```

`npm run check` 会依次执行 TypeScript 类型检查、Vitest 单元测试与生产构建，生成可直接加载的 `dist/` 目录。

### 2. 在 Chrome 中加载扩展

1. 打开 Chrome 地址栏输入 `chrome://extensions` 并回车。
2. 打开右上角的 **开发者模式（Developer mode）**。
3. 点击左上角 **加载已解压的扩展程序（Load unpacked）**。
4. 选择本项目的 `dist/` 目录即可完成安装。

### 3. 配置翻译 API

1. 点击浏览器工具栏中的 **ContextTranslate** 图标，点击右上角 **设置** 打开设置页。
2. 选择预设接口（如 DeepSeek、OpenAI、Gemini 或本地 Ollama），填入 API Key（本地 Ollama 无需 Key）后点击 **测试连通性**。
3. 若暂不配置 API Key 且使用 Chrome 138+ 桌面版，扩展会自动尝试使用 Chrome 内置本地翻译引擎。

## 快捷键

- `Alt + T`：开启翻译 / 恢复原文
- `Alt + Shift + T`：在“双语对照”与“译文替换”模式间实时切换
