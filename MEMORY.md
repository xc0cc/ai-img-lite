# Image Processor v2.0.0

基于 GPT Image 2 模型的 AI 图片处理 Web 工具，支持批量上传图片并通过 OpenAI 兼容 API 进行 AI 编辑/增强。

## 技术栈

- **前端**: Vue 3 (Composition API) + Vite 8
- **静态服务**: Express 4（可选，仅托管 dist + 安全头）
- **依赖**: JSZip（批量打包下载）

## 目录结构

```
src/
├── main.js                          # 入口
├── App.vue                          # 根组件（布局 + 核心流程编排）
├── components/
│   ├── ApiSettings.vue              # API配置面板
│   ├── PromptSettings.vue           # 提示词预设管理
│   ├── ImageUploader.vue            # 图片上传（拖拽/点击）
│   ├── ImageGallery.vue             # 已上传图片预览
│   ├── BatchProgress.vue            # 处理进度条 + 取消
│   ├── ResultViewer.vue             # 处理结果（筛选/勾选打包/批量重试失败/大图切换与原图对比/送回编辑）
│   ├── RequestLog.vue               # 请求日志表格
│   └── FeedbackHost.vue             # 全局轻量 Toast 通知与页内确认/输入弹窗
├── composables/
│   ├── useApiSettings.js            # API设置 localStorage 持久化
│   ├── useFeedback.js               # 全局 Toast / 确认 / 输入弹窗状态
│   ├── useImageProcessing.js        # 并发处理核心逻辑（含批量重试失败）
│   └── useDownload.js               # 下载（单张/ZIP/去重/容错）
└── utils/
    ├── api.js                       # API客户端（Images/Chat双模式 + 重试/超时）
    ├── apiCatalog.js                # 服务商与模型目录、迁移、导入/导出
    ├── image.js                     # base64转换、下载命名与去重工具
    └── promptPresets.js             # 提示词模板导入/导出解析
```

## 核心功能

### 1. API配置
- 服务商管理弹窗：支持自定义 Base URL、独立 API Key、JSON 导入/导出
- 模型级接口绑定：每个模型可单独设为 Images API (`/v1/images/edits`、`/v1/images/generations`) 或 Chat Completions API
- 远端模型拉取与搜索：请求 `/v1/models` 后按需勾选加入模型下拉框
- 并发数（默认9）、异常自动重试开关（429 / 502-504 / 网络错误 / 超时）

### 2. 提示词管理
- 单一提示词多预设支持（图生图 / 文生图分开保存）：另存为、删除、恢复默认、导入/导出（兼容 `[System]` / `[User]` 旧格式）
- localStorage 持久化

### 3. 图片处理流程
- 拖拽/点击上传，支持批量，PNG/JPG/WebP/GIF
- 前端 fileReader 转 base64 后发送至 API
- 并发 worker 模式处理（可配置并发数）
- 支持中途取消（AbortController）
- 429 / 网络错误自动递增重试

### 4. 结果管理
- 成功图片预览、单张下载、单张重试
- 全部成功结果 ZIP 打包下载
- 请求日志：图片名、时间、状态、HTTP码、重试次数、错误详情

### 5. 其他
- 暗色模式（localStorage 持久化）
- 纯前端工作流：上传、处理、下载都在当前浏览器会话内完成
- 不内置登录、后端代理或图片历史存储

## 启动命令

```
npm run dev          # Vite 开发服务器
npm run dev:server   # Express 后端
npm run build        # 生产构建
npm run build:single # 单文件 HTML 打包（dist-single/index.html）
npm run start        # 生产启动
```
