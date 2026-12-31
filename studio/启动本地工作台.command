#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:$PWD/.local/bin:$PATH"
umask 077
url=http://127.0.0.1:4780/chat/
for path in .local/bin/bun .local/bin/ffmpeg .local/bin/ffprobe .local/market/market .local/runtime/build/cheapbuddy/index.html dist/chat/index.html; do
  if [[ ! -e "$path" ]]; then
    printf '缺少 %s。请先按 studio/README.md 完成本机构建。\n' "$path" >&2
    exit 1
  fi
done
listener=$(lsof -t -iTCP:4780 -sTCP:LISTEN 2>/dev/null | head -1 || true)
if [[ -n "$listener" ]]; then
  if ps -p "$listener" -o command= | grep -q 'node studio/local.mjs --fixtures' &&
     lsof -a -p "$listener" -d cwd -Fn | grep -Fxq "n$PWD" && curl -fsS "$url" >/dev/null; then
    echo "工作台已在运行 $url"
    open "$url"
    exit 0
  fi
  echo '本机 4780 端口已被占用，未改动现有服务。' >&2
  exit 1
fi
mkdir -p .local/logs
log=".local/logs/launch-$(date +%Y%m%d-%H%M%S).log"
node studio/local.mjs --fixtures >"$log" 2>&1 &
server=$!
trap 'kill -TERM "$server" 2>/dev/null || true' EXIT
trap 'exit 0' INT TERM
for i in {1..45}; do
  if ! kill -0 "$server" 2>/dev/null; then break; fi
  if grep -q 'Local fixtures ready at' "$log" && curl -fsS "$url" >/dev/null; then
    echo "本机模拟工作台 $url"
    echo '仅限测试账号。关闭终端或按 Control-C 停止工作台。'
    open "$url"
    wait "$server"
    exit 0
  fi
  sleep 1
done
printf '启动未完成，日志位于 %s\n' "$log" >&2
exit 1
