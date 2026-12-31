#!/bin/zsh

setopt NO_NOMATCH

SCRIPT_DIR="${0:A:h}"
PID_FILE="$SCRIPT_DIR/.image-processor.pid"
LOG_FILE="$SCRIPT_DIR/image-processor.log"
APP_URL="http://localhost:3001"

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  source "$HOME/.nvm/nvm.sh"
fi

cd "$SCRIPT_DIR" || exit 1

line() {
  echo "=================================================="
}

is_running() {
  [[ -f "$PID_FILE" ]] || return 1
  local pid
  pid=$(<"$PID_FILE")
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

stop_service() {
  if ! is_running; then
    rm -f "$PID_FILE"
    echo "服务当前未运行。"
    return 0
  fi

  local pid
  pid=$(<"$PID_FILE")
  echo "正在停止服务（PID: $pid）..."
  kill "$pid" 2>/dev/null

  local attempts=0
  while kill -0 "$pid" 2>/dev/null && (( attempts < 30 )); do
    sleep 0.1
    (( attempts++ ))
  done

  if kill -0 "$pid" 2>/dev/null; then
    echo "服务未能及时退出，请稍后再试。"
    return 1
  fi

  rm -f "$PID_FILE"
  echo "服务已停止。"
}

start_service() {
  if is_running; then
    local pid
    pid=$(<"$PID_FILE")
    echo "服务已经在运行（PID: $pid）。"
    open "$APP_URL"
    return 0
  fi

  rm -f "$PID_FILE"

  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "未找到 Node.js / npm。请先安装 Node.js 20.19+ 或 22.12+。"
    echo "下载地址：https://nodejs.org/"
    return 1
  fi

  if [[ ! -d "$SCRIPT_DIR/node_modules" ]]; then
    echo "首次运行，正在安装依赖..."
    npm install || return 1
  fi

  echo "正在构建最新页面..."
  npm run build || return 1

  echo "正在启动服务..."
  nohup node server.js >>"$LOG_FILE" 2>&1 &
  local pid=$!
  echo "$pid" >"$PID_FILE"
  sleep 1

  if ! kill -0 "$pid" 2>/dev/null; then
    echo "启动失败，请查看日志：$LOG_FILE"
    rm -f "$PID_FILE"
    tail -n 20 "$LOG_FILE"
    return 1
  fi

  echo "启动成功：$APP_URL"
  echo "运行日志：$LOG_FILE"
  open "$APP_URL"
}

restart_service() {
  stop_service || return 1
  echo ""
  start_service
}

while true; do
  clear
  line
  echo " Image Processor · macOS 控制台"
  line
  if is_running; then
    echo " 状态：运行中（PID: $(<"$PID_FILE")）"
  else
    echo " 状态：未运行"
  fi
  echo ""
  echo " 1. 启动"
  echo " 2. 重启"
  echo " 3. 退出（同时停止服务）"
  echo ""
  read "choice?请输入选项 [1-3]："
  echo ""

  case "$choice" in
    1)
      start_service
      ;;
    2)
      restart_service
      ;;
    3)
      stop_service
      echo "控制台已退出。"
      sleep 1
      exit 0
      ;;
    *)
      echo "无效选项，请输入 1、2 或 3。"
      ;;
  esac

  echo ""
  read "REPLY?按回车键返回菜单..."
done
