<div align="center">

<img src="src/assets/logo.png" alt="ai-img-lite logo" width="84" />

<h1>ai-img-lite</h1>

<p>纯前端、零后端的 AI 图片创作与批处理 Web 工具<br />支持图生图 / 文生图、多服务商兼容 API、局部涂抹重绘、审片对比与单文件离线打开</p>

<p>
  <a href="https://image.876642.xyz"><strong>在线体验</strong></a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="DEPLOY.md">部署指南</a> ·
  <a href="CHANGELOG.md">更新日志</a>
</p>

<p>
  <img src="https://img.shields.io/badge/version-v2.3.0-3b82f6?style=flat-square" alt="Version v2.3.0" />
  <img src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/Vue-3-42b883?style=flat-square" alt="Vue 3" />
  <img src="https://img.shields.io/badge/Vite-8-646cff?style=flat-square" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Zero_Backend-100%25_Local-f59e0b?style=flat-square" alt="Zero Backend" />
</p>

</div>

> [!NOTE]
> 所有图片处理、本地缓存与导出均在当前浏览器本地完成，API Key 只保存在当前浏览器并直接发送给所配置的 API 服务，不会上传到本项目自带的服务器。公开部署或多人共用时，建议改用由后端安全保存密钥的代理服务。

## 核心功能

- **图生图 / 文生图双模式**：顶部一键切换；图生图支持**单图编辑**、**多图参考编辑**与**局部涂抹重绘（Mask 编辑器）**，还支持为单张图片单独设置提示词；图生图与文生图均支持单次批量生成 1–20 张。
- **图片参数快捷栏**：内置 `无 / OpenAI / Google` 参数预设，按模型自动记住上次选择，直接调整画质、尺寸/比例与生成数量，无需手动拼参数。
- **多服务商、测速探测与动态模型目录**：统一左右分栏管理弹窗，支持添加多个自定义 Base URL（各自独立保存 API Key 与模型列表）、按模型绑定 Images API（`/v1/images/edits`、`/v1/images/generations`）或 Chat Completions API、一键**模型接口测速探测**、一键拉取 `/v1/models` 搜索勾选、一键「测试连接」并诊断鉴权/路径/限流/超时/CORS 问题，支持 JSON 导入与导出。
- **更稳的并发与异常处理**：统一可配置并发数（1–20）、异常自动重试（覆盖 429 限流、502–504 网关错误、网络错误及超时，支持按状态码/无图分类开关与 `Retry-After` 抖动退避），单次请求超时（15–600s）收进「异常自动重试」旁的齿轮弹出层，不占主面板空间；支持随时中途取消且不影响已完成结果。
- **顺手的上传与提示词管理**：支持拖拽、多选、全局 `Ctrl/Cmd+V` 剪贴板粘贴图片（PNG/JPG/WebP/GIF）与上传前自动缩边；提示词支持多预设管理（另存为、重命名、锁定防误改、导入/导出，兼容 `[System]` / `[User]` 旧格式）以及**提示词使用历史**回溯。
- **审片对比、参数复现与灵活导出**：横向滚动相册（支持滚轮横向浏览）、全部/成功/失败筛选与错误原因汇总诊断；大图弹窗支持双击/滚轮缩放（1×～4×）与拖动、`← / →` 切换、**拖动分割线对比原图与成图**、按住按钮或空格键查看原图、查看成图参数详情并**一键复现**、快捷键勾选（`S`）与快捷清废图（含 5.5 秒撤销）；成图可一键「继续改」送回待处理区；失败项支持单张或一键批量重试；下载支持自定义输出格式（PNG/JPG/WebP，SVG/GIF 原样保留）、压缩质量、尺寸/双文件夹 ZIP 与命名前缀。
- **多工作区 Blob 本地缓存、归档与整机迁移**：基于 IndexedDB 在当前浏览器本地按工作区隔离并按需读取原图、成图、请求记录与提示词历史，刷新页面不丢进度；支持一键导出完整归档 ZIP（含 CSV 记录）或「导出并清空」，以及 API/提示词/偏好的**整机配置导入/导出迁移**；关闭缓存开关不会删除已有缓存。
- **前端体验与单文件打包**：浅色/暗色主题切换、页内 Toast 通知与确认/输入弹窗（告别原生 `alert/confirm/prompt`）、细腻过渡动效与 `ObjectURL` 内存回收；支持 `npm run build:single` 构建单文件 HTML。

## 快速开始

### macOS 双击启动

在 Finder 中双击 `Image Processor 控制台.command`，然后选择：

1. 启动
2. 重启
3. 退出（同时停止服务）

首次启动会自动安装依赖，之后会构建最新页面、启动服务并打开浏览器。

### 命令行启动

```bash
# 1. 环境检查 & 安装依赖 & 构建
bash setup.sh

# 2. 启动服务
npm start

# 3. 浏览器访问
# http://localhost:3001

# 可选：构建可双击打开的单文件 HTML（输出 dist-single/index.html）
npm run build:single
```

## 技术栈

| 层 | 技术 |
|---|------|
| 前端框架 | Vue 3 (Composition API) |
| 构建工具 | Vite 8 |
| 静态服务 | Express 4（可选，仅用于托管 dist 和设置安全头） |
| 打包库 | JSZip |
| 运行环境 | Node.js 20.19+ 或 22.12+ |

## 项目结构

```
ai-img-lite/
├── LICENSE                    # MIT 开源协议
├── wrangler.jsonc             # Cloudflare Workers Static Assets 部署配置
├── public/
│   └── _headers               # 静态托管安全响应头（CSP / X-Frame-Options 等）
├── server.js                  # Express 静态服务 + 安全头（可选）
├── vite.config.js             # Vite 配置（含 single 单文件打包模式）
├── setup.sh                   # 一键环境配置
├── index.html                 # 入口 HTML
├── package.json
└── src/
    ├── main.js                # Vue 入口
    ├── App.vue                # 根组件（全局样式 + 布局与核心流程编排）
    ├── utils/
    │   ├── api.js             # API 客户端（双模式 + 重试 + 超时 + 连接测试 + 测速探测）
    │   ├── apiCatalog.js      # 服务商 / 模型目录默认值、校验与旧配置迁移
    │   ├── archiveExport.js   # 本地缓存归档 ZIP 与 CSV 导出
    │   ├── clipboard.js       # 剪贴板复制工具
    │   ├── dataMigration.js   # 整机配置导入/导出迁移
    │   ├── errorDiagnosis.js  # 错误分类与失败汇总诊断
    │   ├── horizontalWheel.js # 横向滚轮滚动转换
    │   ├── image.js           # 图片处理工具（Base64/Blob/缩边/命名）
    │   ├── imageExport.js     # 图片格式转换与压缩导出
    │   ├── localCache.js      # IndexedDB 多工作区 Blob 本地缓存
    │   ├── mask.js            # 局部涂抹重绘遮罩处理
    │   └── promptPresets.js   # 提示词模板导入/导出解析
    ├── composables/
    │   ├── useApiSettings.js       # API 配置（localStorage 持久化）
    │   ├── useDownload.js          # 下载（单张 + 勾选/全部 ZIP 打包）
    │   ├── useFeedback.js          # 全局 Toast / 确认 / 输入弹窗状态
    │   ├── useHorizontalGallery.js # 横向滚动相册交互
    │   ├── useImageProcessing.js   # 核心：并发处理 + 取消 + 重试
    │   └── useLightboxZoom.js      # 大图双击/滚轮缩放与拖动交互
    └── components/
        ├── ApiSettings.vue        # API 设置面板（含超时齿轮弹出层与管理弹窗）
        ├── BatchProgress.vue      # 处理进度条 + 取消
        ├── FeedbackHost.vue       # 全局 Toast 与页内弹窗宿主
        ├── ImageGallery.vue       # 已上传图片预览与单图提示词
        ├── ImageParamBar.vue      # 图片参数快捷栏
        ├── ImageUploader.vue      # 图片拖拽/粘贴上传与缩边区
        ├── LocalCacheControl.vue  # 本地缓存开关、归档与迁移弹窗
        ├── MaskEditorModal.vue    # 局部涂抹重绘（Mask）编辑器弹窗
        ├── PromptSettings.vue     # 提示词预设与使用历史面板
        ├── RequestLog.vue         # 请求日志表格
        ├── ResultViewer.vue       # 结果筛选、审片对比、参数复现、批量重试与输出设置
        └── WorkspaceSwitcher.vue  # 多工作区切换与管理
```

## 配置说明

所有配置在浏览器中完成，自动保存到 localStorage：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| 服务商 Base URL | `https://api.openai.com` | API 服务地址（OpenAI 兼容），可维护多个 |
| API Key | — | 按服务商独立保存 |
| 模型 | `gpt-image-2` | 可从 `/v1/models` 获取或手动维护 |
| API 模式 | Images API | 按模型独立绑定 Images / Chat Completions |
| 图片参数预设 | `无` | `无 / OpenAI / Google`，按模型记忆 |
| 并发数 | 9 | 1–20，图生图与文生图统一配置 |
| 异常自动重试 | 开启 | 覆盖 429 / 502–504 / 网络错误 / 超时 |
| 重试次数 | 10 | 1–30 |
| 单次请求超时 | 120 秒 | 15–600 秒（收进「异常自动重试」旁的齿轮弹出层） |

Base URL 和模型均可在「管理」弹窗中维护：

- Base URL 支持自定义显示名称、地址、独立 API Key、添加、编辑和删除；添加其他服务后，默认的 OpenAI 也可以删除。
- 每个 Base URL 拥有独立的模型列表和 API Key，并支持 JSON 导出与合并导入。
- “获取模型列表”会请求当前服务的 `/v1/models`，支持搜索并按需勾选添加到下拉框。
- 模型支持手动添加、自定义显示名称、删除，并可为每个模型单独绑定 Images / Chat 接口模式。

## 静态托管与 CSP

本项目的主流程是纯前端：浏览器读取本地图片或文生图提示词，直接请求配置的 AI API，完成后在页面预览并下载结果。
`server.js` 只用于生产环境托管 `dist/` 和设置安全头，不提供登录、代理或图片历史存储。

| 配置 | 默认值 | 说明 |
|------|--------|------|
| `CSP_CONNECT_SRC` | `'self' https:` | 生产安全头中的 `connect-src` |

如果生产环境需要连接 HTTP 内网 API，可设置例如 `CSP_CONNECT_SRC="'self' https: http://127.0.0.1:11434"`。

项目已内置 Cloudflare Workers Static Assets 部署配置（`wrangler.jsonc` + `public/_headers`），关联 GitHub 后即可自动构建并附带安全响应头，详见 [DEPLOY.md](DEPLOY.md)。

## 测试

```bash
npm test          # Node 单元测试
npm run test:e2e # Playwright 浏览器烟测
npm run test:all # 单元测试 + 浏览器烟测
```

## 免责声明

本项目仅为纯前端客户端工具，不提供、不代理、也不内置任何 AI 模型或 API 服务。使用者需自行准备并妥善保管 API Key，遵守所配置服务商的使用条款，并对生成内容的合规性自行负责。

## License

[MIT](LICENSE)
