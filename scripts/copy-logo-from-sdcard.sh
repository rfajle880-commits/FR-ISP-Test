#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="/sdcard/Download/FRISPTest.png"
DST="$ROOT_DIR/frontend/assets/FRISPTest.png"

mkdir -p "$ROOT_DIR/frontend/assets"
if [ -f "$SRC" ]; then
  cp -f "$SRC" "$DST"
  echo "Copied: $SRC -> $DST"
else
  echo "Not found: $SRC"
  echo "If storage permission is missing, run: termux-setup-storage"
  exit 1
fi
