#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-5173}"
export PORT

if [ -f "banner.txt" ]; then
  cat banner.txt
  echo ""
fi
echo "Lantern - LAN Device Discovery & Monitoring (Linux)"
echo "==================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 未安装。请先安装 Node.js >= 18 (推荐 Node.js 20 LTS)。"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "[ERROR] 需要 Node.js >= 18，当前版本: $(node -v)"
  exit 1
fi

if [ ! -d "backend/node_modules" ]; then
  echo "[1/2] 首次启动：安装后端依赖 (npm ci --omit=dev)..."
  (cd backend && npm ci --omit=dev --no-audit --no-fund)
fi

if [ ! -f "frontend/dist/index.html" ]; then
  echo "[2/2] 未检测到 frontend/dist，开始构建前端..."
  (cd frontend && npm ci --no-audit --no-fund && npm run build)
fi

if [ -f "backend/bin/scanner" ]; then
  chmod +x backend/bin/scanner || true
fi

mkdir -p backend/data

echo "Starting Lantern on http://0.0.0.0:${PORT} ..."
echo ""
exec node backend/src/index.js
