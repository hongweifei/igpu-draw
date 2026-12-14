#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

export MODEL_DIR="${MODEL_DIR:-$PWD/models}"
export IGPU_DRAW_ENGINES="${IGPU_DRAW_ENGINES:-$PWD/engines}"
export IGPU_DRAW_DATA="${IGPU_DRAW_DATA:-$PWD/data}"

NODE=./node
if [ ! -x "$NODE" ]; then
  NODE=node
fi
if ! command -v "$NODE" >/dev/null 2>&1; then
  echo "Node.js 24 or newer is required. Install Node.js or use the portable build." >&2
  exit 1
fi

PORT="${PORT:-$("$NODE" tools/env-port.mjs)}"
export PORT

browser_setting() {
  printf '%s' "${IGPU_DRAW_OPEN_BROWSER:-auto}" | tr '[:upper:]' '[:lower:]'
}

browser_disabled() {
  case "$(browser_setting)" in
    0|false|no|off) return 0 ;;
    *) return 1 ;;
  esac
}

browser_forced() {
  case "$(browser_setting)" in
    1|true|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

open_browser() {
  if browser_disabled; then
    echo "浏览器自动打开已关闭，请访问 http://127.0.0.1:${PORT}/" >&2
    return
  fi
  if [ "$(uname -s)" = "Darwin" ]; then
    open "http://127.0.0.1:${PORT}/" >/dev/null 2>&1 || true
    return
  fi
  if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ] && ! browser_forced; then
    echo "未检测到图形会话，请用浏览器访问 http://127.0.0.1:${PORT}（或配置 HOST 从局域网访问）" >&2
    return
  fi
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://127.0.0.1:${PORT}/" >/dev/null 2>&1 || true
  else
    echo "未找到 xdg-open，请手动访问 http://127.0.0.1:${PORT}/" >&2
  fi
}

if command -v curl >/dev/null 2>&1; then
  (
    for _ in $(seq 1 120); do
      if curl -fsS "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
        open_browser
        break
      fi
      sleep 0.5
    done
  ) &
fi

exec "$NODE" server/index.mjs
