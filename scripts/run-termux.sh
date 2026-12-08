#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[FR ISP Test] Project: $ROOT_DIR"

# Copy logo if available
if [ -f "/sdcard/Download/FRISPTest.png" ]; then
  mkdir -p frontend/assets
  cp -f /sdcard/Download/FRISPTest.png frontend/assets/FRISPTest.png
  echo "[FR ISP Test] Logo copied from /sdcard/Download/FRISPTest.png"
else
  echo "[FR ISP Test] Logo not found at /sdcard/Download/FRISPTest.png (using bundled/fallback)."
fi

# Python venv
if [ ! -d ".venv" ]; then
  echo "[FR ISP Test] Creating Python venv..."
  python -m venv .venv
fi

source .venv/bin/activate
python -m pip install --upgrade pip >/dev/null
pip install -r backend/requirements.txt

echo "[FR ISP Test] Starting FastAPI on http://0.0.0.0:8000"
echo "[FR ISP Test] Open: http://127.0.0.1:8000"
exec python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
