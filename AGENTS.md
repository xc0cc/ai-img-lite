# ai-img-lite

基于 GPT Image 2 的 AI 图片处理 Web 工具：批量上传图片 → 调用 OpenAI 兼容 API 编辑/增强 → 下载。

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

- **纯前端工作流**：上传、处理、下载都在当前浏览器会话内完成。**不内置登录、后端代理或图片历史存储**
- **双 API 模式**：Images API（`/v1/images/edits`）与 Chat Completions API，切换逻辑在 `src/utils/api.js`
- **并发 worker**：并发数可配置（默认 9），支持 `AbortController` 中途取消，429 / 网络错误自动递增重试
- **图片走 base64**：前端 fileReader 转 base64 后发给 API

## 文档地图

| 文件 | 管什么 |
|---|---|
| `README.md` | 使用说明 |
| `DEPLOY.md` | 部署 |
| `MEMORY.md` | 功能详解与目录结构 |

## 本项目专属注意

- **API Key 存在 localStorage**（`useApiSettings.js`）：不要写进任何提交、日志或截图
- **本地缓存升级红线**（`localCache.js` / `App.vue`）：严禁在页面加载/恢复缓存时自动删除 Blob；清理孤儿 Blob 必须先读取全库快照并经 `collectAllEntriesReferencedBlobKeys` 保护；默认工作区读写必须保持新旧键（`ws:default:*` 与无前缀）双向兼容
- **不要在仓库里提交** `image-2.zip`、`deploy.tar.gz`、`*.log`（已在 .gitignore）
