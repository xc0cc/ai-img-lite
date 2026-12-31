# 部署指南

## 方式一：传统部署（Node.js 服务器）

### 环境要求

- Node.js 20.19+ 或 22.12+
- npm 9+

### 步骤

```bash
# 1. 克隆仓库
git clone <your-repo-url> image-processor
cd image-processor

# 2. 安装依赖 & 构建
bash setup.sh

# 3. 启动服务（前台）
npm start

# 4. 后台运行（使用 nohup）
nohup npm start > server.log 2>&1 &

# 5. 使用 systemd（推荐，见下方）
```

### 配置 systemd 服务

创建 `/etc/systemd/system/image-processor.service`：

```ini
[Unit]
Description=Image Processor
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/image-processor
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5

# 安全加固
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=/opt/image-processor

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now image-processor
sudo systemctl status image-processor
```

### 端口修改

```bash
PORT=8080 npm start
```

或在 systemd 中：`Environment="PORT=8080"`

---

## 方式二：Nginx 反向代理

```bash
# 安装 Nginx
sudo apt install nginx
```

配置 `/etc/nginx/sites-available/image-processor`：

```nginx
server {
    listen 80;
    server_name your-domain.com;

    # 日志
    access_log /var/log/nginx/image-processor.access.log;
    error_log  /var/log/nginx/image-processor.error.log;

    # 安全头
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    # 静态文件
    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> 通过 Nginx 反向代理时，请同时为 Node 服务设置 `TRUST_PROXY=1`（如 systemd 中加 `Environment="TRUST_PROXY=1"`），否则限流器会把所有访客识别为 `127.0.0.1` 共用配额。

```bash
sudo ln -s /etc/nginx/sites-available/image-processor /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

---

## 方式三：Docker 部署

创建 `Dockerfile`：

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npx vite build

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.js .
COPY --from=build /app/package*.json ./
RUN npm ci --production
EXPOSE 3001
USER node
CMD ["node", "server.js"]
```

```bash
# 构建
docker build -t image-processor .

# 运行
docker run -d -p 3001:3001 --name image-processor image-processor

# 日志
docker logs -f image-processor
```

### Docker Compose

创建 `docker-compose.yml`：

```yaml
version: '3.8'
services:
  app:
    build: .
    ports:
      - "3001:3001"
    restart: unless-stopped
    environment:
      - PORT=3001
```

```bash
docker compose up -d
```

---

## 方式四：静态托管（仅前端）

由于本应用前端直连外部 AI API（无需经过 Node.js 后端），可将 `dist/` 目录部署到任意静态托管服务：

```bash
# 构建
npm run build

# dist/ 目录即为纯静态文件
# 可部署到: Nginx、Apache、Vercel、Netlify、Cloudflare Pages 等
```

**注意**：通用静态托管时不使用 Node.js 安全头，需在托管平台单独配置。

### Cloudflare Workers Static Assets（推荐）

项目已内置 `wrangler.jsonc` 与 `public/_headers`（安全响应头与 `server.js` 保持一致，且 `npm run build:single` 不会混入 `_headers`）：

1. 在 Cloudflare 控制台创建 Worker 并连接 GitHub 仓库。
2. 构建配置保持默认即可：
   - **构建命令**：`npm run build`
   - **部署命令**：`npx wrangler deploy`
   - **环境变量**：`NODE_VERSION` = `22`（Vite 8 要求 Node 20.19+ / 22.12+）
3. 部署完成后，可在 **设置 → 域和路由** 中绑定自定义域名（国内访问推荐绑定自有域名）。

---

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3001` | 服务端口 |
| `TRUST_PROXY` | 未设置 | 反向代理层数（如单层 Nginx 设为 `1` 或 `loopback`），用于限流按真实客户端 IP 计数 |
| `CSP_CONNECT_SRC` | `'self' https:` | Content-Security-Policy 的 `connect-src` 配置（连接内网 HTTP API 时需追加对应地址） |
| `CSP_IMG_SRC` | `'self' data: blob: https:` | Content-Security-Policy 的 `img-src` 配置（内网 HTTP 接口返回 `http://` 图片 URL 时需追加） |

---

## 健康检查

```bash
curl -o /dev/null -s -w '%{http_code}' http://localhost:3001/
# 期待输出: 200
```

## 更新部署

```bash
git pull
npm ci
npx vite build
# 仅生产依赖变更时才需重启
systemctl restart image-processor  # 或 docker compose restart
```
