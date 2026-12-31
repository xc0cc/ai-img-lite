# ai-img-lite

纯前端 AI 图片创作与批处理 Web 工具：支持图生图 / 文生图、多服务商兼容 API、局部涂抹重绘、审片对比与多工作区本地缓存。

> `CLAUDE.md` 是指向本文件的软链，**不要单独编辑它**。

## 技术栈

- **前端**：Vue 3 (Composition API) + Vite 8
- **静态服务**：Express 4（可选，仅托管 dist + 安全头）
- **测试**：Playwright（e2e）+ 单元测试
- **依赖**：JSZip（批量打包下载）

## 常用命令

```bash
npm run dev           # Vite 开发服务器
npm run dev:server    # Express 后端
npm run build         # 生产构建
npm run build:single  # 单文件 HTML 打包（dist-single/index.html，可直接双击打开）
npm start             # 生产启动
npm test              # 单元测试
npm run test:e2e      # Playwright 端到端
```

完整脚本见 `package.json`。

## 架构约束

- **纯前端零后端**：上传、处理、审片、导出都在浏览器本地完成；不内置登录、服务端代理或云端存储，仅提供可选的 IndexedDB 多工作区 Blob 缓存
- **双 API 模式与多服务商**：支持 Images API（`/v1/images/edits`、`/v1/images/generations`）与 Chat Completions API，支持模型级接口绑定与一键测速探测（`src/utils/api.js` / `src/utils/apiCatalog.js`）
- **并发与重试**：统一可配置并发 worker（默认 9），独立 `AbortController` 支持中途取消，支持按状态码/超时/无图分类自动重试
- **媒体流转**：图片底层优先以 Blob + ObjectURL 管理，请求阶段按需转 FormData / base64，SVG/GIF 支持原样保留

## 文档地图

| 文件 | 管什么 |
|---|---|
| `README.md` | 使用说明与项目结构 |
| `DEPLOY.md` | 部署指南（含 Cloudflare Workers Static Assets） |
| `CHANGELOG.md` | 版本更新日志 |

## 本项目专属注意

- **API Key 存在 localStorage**（`useApiSettings.js`）：不要写进任何提交、日志或截图
- **本地缓存升级红线**（`localCache.js` / `App.vue`）：严禁在页面加载/恢复缓存时自动删除 Blob；清理孤儿 Blob 必须先读取全库快照并经 `collectAllEntriesReferencedBlobKeys` 保护；默认工作区读写必须保持新旧键（`ws:default:*` 与无前缀）双向兼容
- **不要在仓库里提交** `*.zip`、`*.tar.gz`、`*.log`（已在 .gitignore）
