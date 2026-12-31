#!/bin/bash
set -e

# ============================================================
#  Image Processor — Dependency Check & Setup
# ============================================================

echo "========================================="
echo " Image Processor — 环境检查与依赖安装"
echo "========================================="
echo ""

# --- Node.js ---
if command -v node &>/dev/null; then
  NODE_VER=$(node -v)
  MAJOR=$(echo "$NODE_VER" | cut -d. -f1 | tr -d 'v')
  MINOR=$(echo "$NODE_VER" | cut -d. -f2)
  echo "✓ Node.js 已安装: $NODE_VER"
  if [ "$MAJOR" -lt 20 ] || { [ "$MAJOR" -eq 20 ] && [ "$MINOR" -lt 19 ]; } || [ "$MAJOR" -eq 21 ] || { [ "$MAJOR" -eq 22 ] && [ "$MINOR" -lt 12 ]; }; then
    echo "✗ Node.js 版本不满足要求 (需要 ^20.19.0 或 >=22.12.0)，请升级后重试。"
    exit 1
  fi
else
  echo "✗ 未检测到 Node.js，请安装 Node.js 20.19+ 或 22.12+ 后重试。"
  echo "  下载: https://nodejs.org/"
  exit 1
fi

# --- npm ---
if command -v npm &>/dev/null; then
  NPM_VER=$(npm -v)
  echo "✓ npm 已安装: v$NPM_VER"
else
  echo "✗ 未检测到 npm（通常随 Node.js 一起安装）。"
  exit 1
fi

echo ""

# --- Install dependencies ---
echo "→ 安装项目依赖..."
npm install --production=false

echo "✓ 依赖安装完成"
echo ""

# --- Build ---
if [ -d "dist" ]; then
  echo "→ 清理旧构建产物..."
  rm -rf dist
fi

echo "→ 构建生产包..."
npx vite build

echo ""
echo "========================================="
echo " 环境准备完成！"
echo ""
echo " 启动生产服务:  npm start"
echo " 启动开发模式:  npm run dev"
echo "========================================="
