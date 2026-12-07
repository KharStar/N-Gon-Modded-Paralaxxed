#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PORT="${PORT:-3000}"
URL="http://localhost:${PORT}"

open_browser() {
  sleep 2
  if command -v open >/dev/null 2>&1; then
    open "$URL"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
}

echo "========================================"
echo "  Starting n-gon (Local Launcher)"
echo "========================================"

if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  if [ ! -d "node_modules" ]; then
    echo "First-time setup: installing Node dependencies..."
    npm install
  fi
  echo "Launching full server with multiplayer at ${URL}"
  open_browser &
  exec npm run dev
elif command -v python3 >/dev/null 2>&1; then
  echo "Launching singleplayer via Python server at ${URL}"
  open_browser &
  exec python3 -m http.server "$PORT"
else
  echo "Opening index.html directly in your default browser (singleplayer)..."
  if command -v open >/dev/null 2>&1; then
    open "index.html"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "index.html"
  else
    echo "Open $(pwd)/index.html in your web browser to play."
  fi
fi
