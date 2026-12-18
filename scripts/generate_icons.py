#!/usr/bin/env python3
"""Generate Android launcher mipmap PNGs from branding/fr-isp-test-source.jpg."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "branding" / "fr-isp-test-source.jpg"
RES = ROOT / "app" / "src" / "main" / "res"

DENSITIES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def fit_square(img: Image.Image, size: int, padding_ratio: float = 0.08) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    inner = int(size * (1.0 - 2 * padding_ratio))
    copy = img.convert("RGBA")
    copy.thumbnail((inner, inner), Image.Resampling.LANCZOS)
    x = (size - copy.width) // 2
    y = (size - copy.height) // 2
    canvas.paste(copy, (x, y), copy)
    return canvas


def make_round(square_img: Image.Image) -> Image.Image:
    size = square_img.width
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(square_img, (0, 0), mask)
    return out


def main() -> None:
    if not SRC.exists():
        raise FileNotFoundError(f"Missing branding logo source: {SRC}")

    src_img = Image.open(SRC)
    for folder, px in DENSITIES.items():
        out_dir = RES / folder
        out_dir.mkdir(parents=True, exist_ok=True)
        sq = fit_square(src_img, px, padding_ratio=0.06)
        sq.save(out_dir / "ic_launcher.png", format="PNG")
        make_round(sq).save(out_dir / "ic_launcher_round.png", format="PNG")

        # Adaptive foreground (108dp base vs 48dp base => 2.25x, keep logo inside 66% safe zone)
        fg_px = int(round(px * 2.25))
        fg = fit_square(src_img, fg_px, padding_ratio=0.20)
        fg.save(out_dir / "ic_launcher_foreground.png", format="PNG")

    print("Generated all mipmap launcher PNGs from", SRC)


if __name__ == "__main__":
    main()
