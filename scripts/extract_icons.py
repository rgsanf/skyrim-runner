"""Cut each place's printed icon out of the map so it can sit above route lines.

For every place in lib/places.json, crops its `box` from public/skyrim-world-map.jpg and
makes the parchment around the icon transparent: light pixels (smoothed gray > LIGHT) that
connect to the crop's border become clear; of what's left, the largest connected piece and
everything it encloses stays opaque. Writes public/icons/<id>.png.

usage: python scripts/extract_icons.py [--check OUT.png]
  --check  also writes a sheet of every icon on a magenta background, for eyeballing.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
MAP = ROOT / "public" / "skyrim-world-map.jpg"
PLACES = ROOT / "lib" / "places.json"
OUT_DIR = ROOT / "public" / "icons"
LIGHT = 120  # smoothed gray level above which a pixel counts as parchment (parchment ~160, ink ~35)


def cut_icon(img: Image.Image, box: list[int]) -> Image.Image:
    x0, y0, x1, y1 = box
    crop = img.crop((x0, y0, x1, y1)).convert("RGB")
    gray = np.asarray(crop.convert("L"), dtype=np.float32)
    # Smooth away the parchment's dark speckle before deciding what's background.
    light = ndimage.median_filter(gray, size=3) > LIGHT
    labels, _ = ndimage.label(light)  # 4-connectivity
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    border = border[border != 0]
    background = np.isin(labels, border)
    # Keep only the biggest connected piece (the icon) and anything it encloses;
    # drops stray specks and unrelated strokes near the crop's edge.
    pieces, n = ndimage.label(~background, structure=np.ones((3, 3)))
    if n > 1:
        sizes = ndimage.sum(np.ones_like(pieces), pieces, index=range(1, n + 1))
        icon = pieces == (int(np.argmax(sizes)) + 1)
    else:
        icon = pieces == 1
    icon = ndimage.binary_fill_holes(icon)
    # Grow by one pixel so the outline's anti-aliased edge stays.
    opaque = ndimage.binary_dilation(icon, iterations=1)
    alpha = (opaque * 255).astype(np.uint8)
    rgba = crop.copy()
    rgba.putalpha(Image.fromarray(alpha))
    return rgba


def main() -> None:
    places = json.loads(PLACES.read_text(encoding="utf-8"))
    img = Image.open(MAP)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    icons = []
    for p in places:
        icon = cut_icon(img, p["box"])
        icon.save(OUT_DIR / f"{p['id']}.png")
        icons.append((p["id"], icon))
    print(f"wrote {len(icons)} icons to {OUT_DIR}")

    if "--check" in sys.argv:
        out = sys.argv[sys.argv.index("--check") + 1]
        scale, cell = 4, 400
        cols = 4
        rows = (len(icons) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * cell, rows * cell), (255, 0, 255))
        for i, (_, icon) in enumerate(icons):
            big = icon.resize((icon.width * scale, icon.height * scale), Image.NEAREST)
            r, c = divmod(i, cols)
            sheet.paste(big, (c * cell + 10, r * cell + 10), big)
        sheet.save(out)
        print(f"check sheet: {out}")


if __name__ == "__main__":
    main()
