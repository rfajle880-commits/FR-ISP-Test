#!/usr/bin/env bash
set -euo pipefail

# Generates Android mipmap launcher icons from the source PNG.
# Requires: python3 + pillow (pip install pillow) OR falls back to copying as-is.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT_DIR/frontend/assets/FRISPTest.png"
RES_DIR="$ROOT_DIR/android/app/src/main/res"

if [ ! -f "$SRC" ]; then
  echo "[icons] Source logo not found: $SRC"
  echo "[icons] Skipping icon generation."
  exit 0
fi

if [ ! -d "$ROOT_DIR/android/app/src/main" ]; then
  echo "[icons] Android project not found. Run 'npx cap add android' first."
  exit 0
fi

python3 - <<'PY'
import os, sys
from pathlib import Path

root = Path(os.environ.get("ROOT_DIR", os.getcwd())).resolve()
src = root / "frontend/assets/FRISPTest.png"
res = root / "android/app/src/main/res"

sizes = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

try:
    from PIL import Image
except Exception:
    # fallback: just copy same file to all folders
    import shutil
    for folder in sizes:
        d = res / folder
        d.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, d / "ic_launcher.png")
        shutil.copy2(src, d / "ic_launcher_round.png")
        shutil.copy2(src, d / "ic_launcher_foreground.png")
    print("[icons] Pillow not available; copied original PNG to all mipmap folders.")
    sys.exit(0)

img = Image.open(src).convert("RGBA")
# make square canvas
w, h = img.size
side = max(w, h)
canvas = Image.new("RGBA", (side, side), (255, 255, 255, 0))
canvas.paste(img, ((side - w) // 2, (side - h) // 2))

# also make a rounded/full-bleed version on soft background for adaptive foreground
fg_canvas = Image.new("RGBA", (side, side), (11, 107, 79, 255))
# center logo with padding
pad = int(side * 0.12)
logo_max = side - pad * 2
ratio = min(logo_max / w, logo_max / h)
nw, nh = int(w * ratio), int(h * ratio)
logo = img.resize((nw, nh), Image.LANCZOS)
fg_canvas.paste(logo, ((side - nw) // 2, (side - nh) // 2), logo)

for folder, size in sizes.items():
    d = res / folder
    d.mkdir(parents=True, exist_ok=True)
    icon = canvas.resize((size, size), Image.LANCZOS)
    # flatten on white for legacy launcher
    bg = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    bg.paste(icon, (0, 0), icon)
    bg.convert("RGB").save(d / "ic_launcher.png", "PNG")
    bg.save(d / "ic_launcher_round.png", "PNG")
    fg = fg_canvas.resize((size, size), Image.LANCZOS)
    fg.save(d / "ic_launcher_foreground.png", "PNG")
    print(f"[icons] wrote {folder} ({size}x{size})")

# Adaptive icon xml (API 26+)
anydpi = res / "mipmap-anydpi-v26"
anydpi.mkdir(parents=True, exist_ok=True)
(anydpi / "ic_launcher.xml").write_text('''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
''')
(anydpi / "ic_launcher_round.xml").write_text('''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
''')

# background color
values = res / "values"
values.mkdir(parents=True, exist_ok=True)
colors = values / "ic_launcher_background.xml"
colors.write_text('''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0B6B4F</color>
</resources>
''')
print("[icons] adaptive icon xml + background color written.")
PY
