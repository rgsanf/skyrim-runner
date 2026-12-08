"""Cut each place's printed icon out of the map so it can sit above route lines.

Capitals: crops the place's `box` (plus MARGIN) from public/skyrim-world-map.jpg and makes
everything around the icon transparent:
  1. Light pixels (smoothed gray > LIGHT, not ink by WALL) that connect to the crop's border
     are parchment.
  2. Where a road, river or mountain touches an icon, CLIP holds a hand-traced outline of the
     icon in map pixels; everything outside it is dropped.
  3. An opening with a disk of radius OPEN cuts thin strokes (roads) off the icon's body; the
     largest piece is kept and filled, then grown back by OPEN, but only into pixels step 1 kept,
     so the icon's own edge stays exact.
  4. Gives it a soft edge about a pixel wide (still inside the clip).
Writes public/icons/<id>.png, the size of the place's box.

Towns: every town is the same printed house, so the cleanest copy (TOWN_SOURCE) is cut once to
public/icons/town.png, and each town's box in lib/places.json is moved (up to SEARCH px) to where
that house best matches the printed one, and resized to town.png's size, so the shared icon
covers the printed one exactly.

usage: python scripts/extract_icons.py [--check OUT.png]
  --check  also writes a sheet of every icon on a magenta background, for eyeballing.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
MAP = ROOT / "public" / "skyrim-world-map.jpg"
PLACES = ROOT / "lib" / "places.json"
OUT_DIR = ROOT / "public" / "icons"
LIGHT = 120  # smoothed gray level above which a pixel counts as parchment (parchment ~160, ink ~35)
WALL = 115  # raw gray level below which a pixel is ink that the parchment can't flood past
# Icons whose faint outer line lets the parchment flood into their rim: everything inside the
# clip outline is icon.
FILL = {"markarth"}
MARGIN = 3  # extra map pixels around the box, so the opening isn't cut short at the box edge
OPEN = 3  # capitals: radius (px) of the opening that cuts roads off the icon
TOWN_SOURCE = "shors-stone"  # its house has nothing touching it
SEARCH = 6  # px each way to look for a town's printed house around its box

# Outlines (map pixels, a pixel or so outside the icon's dark outer line) of the icons that
# something else on the map touches.
CLIP: dict[str, list[tuple[float, float]]] = {
    "markarth": [
        (188.5, 723), (204, 725), (218, 727), (232, 725), (247.5, 722.5), (248, 728),
        (256, 731.3), (261.6, 738.8), (264, 748), (262.4, 757), (257, 764), (247, 766.8),
        (244.6, 768.3), (241.8, 775.5), (232.8, 786), (219.3, 795.5), (205.6, 788.8),
        (194, 775.5), (192, 768.2), (181.6, 766), (174.2, 758.6), (171.8, 749.3),
        (174.2, 738.6), (181.5, 731.2), (188.3, 727.8),
    ],
    "riften": [
        (1779, 1177.5), (1784, 1172.5), (1790, 1178), (1806, 1178), (1808, 1181),
        (1817, 1181), (1819, 1178), (1830, 1178), (1836, 1172.5), (1841.5, 1178),
        (1841.5, 1222.5), (1852, 1228), (1852, 1242.5), (1836, 1242.5),
        (1812, 1260), (1789, 1243), (1771.5, 1243), (1771.5, 1227), (1780.5, 1221),
        (1780.5, 1179),
    ],
    "windhelm": [
        (1569.5, 578), (1576, 574.5), (1581, 572.5), (1603, 573), (1610, 574.5),
        (1614, 582.5), (1632.5, 583), (1632.5, 618), (1630, 632.5), (1625.5, 643),
        (1617, 653.5), (1607.5, 661), (1603, 662.5), (1598, 661), (1587.5, 655),
        (1578.5, 644.5), (1573.5, 632.5), (1571, 618), (1569.5, 596),
    ],
    "dawnstar": [
        (1129.5, 290), (1172.8, 289.5), (1172.8, 311.5), (1171.3, 323.5), (1167, 334),
        (1161, 341.5), (1151.5, 348.8), (1142, 341.5), (1136, 334), (1131.5, 323.5),
        (1129.5, 311.5),
    ],
    "solitude": [
        (664.5, 272.8), (674.5, 272.8), (676.5, 266), (678.5, 266), (681.5, 272),
        (711.5, 272), (713.5, 266), (715.5, 266), (717, 272.8), (723, 272.8),
        (723.2, 293.6), (721.5, 311), (715.7, 326), (707.4, 337.6), (694.3, 348),
        (681, 337.6), (672.5, 326), (667, 311), (664.9, 293.6),
    ],
    "morthal": [
        (812, 475.5), (858, 475.5), (860.5, 481), (863.3, 488), (863.3, 502), (862, 509),
        (857, 522), (848, 531), (835.7, 536.5), (823.5, 531), (816, 522), (811, 509),
        (808.5, 497), (808.5, 487), (811.5, 481),
    ],
    "winterhold": [
        (1474, 306.2), (1521.6, 306.2), (1521, 330), (1520.6, 340), (1517.4, 348.8),
        (1510, 357.8), (1497.1, 366.3), (1484.2, 357.8), (1478.4, 348.8), (1475.2, 340),
        (1474.4, 330),
    ],
}


def disk(r: int) -> np.ndarray:
    y, x = np.ogrid[-r : r + 1, -r : r + 1]
    return x * x + y * y <= r * r


def largest(mask: np.ndarray) -> np.ndarray:
    """The biggest 8-connected piece of `mask`."""
    pieces, n = ndimage.label(mask, structure=np.ones((3, 3)))
    if n <= 1:
        return pieces == 1
    sizes = ndimage.sum(np.ones_like(pieces), pieces, index=range(1, n + 1))
    return pieces == (int(np.argmax(sizes)) + 1)


def polygon_cover(poly: list[tuple[float, float]], origin: tuple[int, int], size: tuple[int, int]) -> np.ndarray:
    """How much of each pixel (0..1) lies inside `poly`, in map pixels (pixel (x, y) spans [x, x+1))."""
    ss = 4
    ox, oy = origin
    canvas = Image.new("L", (size[0] * ss, size[1] * ss), 0)
    ImageDraw.Draw(canvas).polygon([((x - ox) * ss, (y - oy) * ss) for x, y in poly], fill=255)
    return np.asarray(canvas.resize(size, Image.BOX), dtype=np.float32) / 255


def cut_icon(
    img: Image.Image, box: list[int], clip: list[tuple[float, float]] | None, open_r: int, fill: bool = False
) -> Image.Image:
    x0, y0, x1, y1 = box
    ox, oy = x0 - MARGIN, y0 - MARGIN
    crop = img.crop((ox, oy, x1 + MARGIN, y1 + MARGIN)).convert("RGB")
    gray = np.asarray(crop.convert("L"), dtype=np.float32)
    # Smooth away the parchment's dark speckle before deciding what's background, but keep the
    # icons' thin outer line (which the smoothing would erase) as a wall, so the parchment
    # doesn't flood into the cream rim inside it.
    wall = ndimage.binary_closing(gray < WALL, structure=np.ones((2, 2)))
    light = (ndimage.median_filter(gray, size=3) > LIGHT) & ~wall
    labels, _ = ndimage.label(light)  # 4-connectivity
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    keep = ~np.isin(labels, border[border != 0])
    cover = polygon_cover(clip, (ox, oy), crop.size) if clip else np.ones(keep.shape, np.float32)
    keep = cover >= 0.5 if fill else keep & (cover >= 0.5)
    if fill:
        icon = keep
    elif open_r:
        core = largest(ndimage.binary_opening(keep, structure=disk(open_r)))
        icon = (ndimage.binary_dilation(core, structure=disk(open_r)) & keep) | core
    else:
        icon = largest(keep)
    icon = ndimage.binary_fill_holes(icon)
    # A soft edge about a pixel wide: keeps the outline's anti-aliasing and smooths the cut's
    # stair-steps, so the hover glow traces a clean shape.
    soft = np.clip(ndimage.gaussian_filter(icon.astype(np.float32), sigma=0.75) * 2, 0, 1)
    alpha = np.round(soft * cover * 255).astype(np.uint8)
    rgba = crop.copy()
    rgba.putalpha(Image.fromarray(alpha))
    return rgba.crop((MARGIN, MARGIN, MARGIN + x1 - x0, MARGIN + y1 - y0))


def align(gray: np.ndarray, icon: Image.Image, box: list[int]) -> tuple[int, int]:
    """Offset (dx, dy) of `box` at which the opaque pixels of `icon` best match the map."""
    t = np.asarray(icon.convert("L"), dtype=np.float32)
    m = np.asarray(icon.getchannel("A")) > 0
    tv = t[m] - t[m].mean()
    h, w = t.shape
    best, best_off = -2.0, (0, 0)
    for dy in range(-SEARCH, SEARCH + 1):
        for dx in range(-SEARCH, SEARCH + 1):
            y, x = box[1] + dy, box[0] + dx
            v = gray[y : y + h, x : x + w][m]
            v = v - v.mean()
            score = float((tv * v).sum() / (np.sqrt((tv * tv).sum() * (v * v).sum()) + 1e-6))
            if score > best:
                best, best_off = score, (dx, dy)
    return best_off


def set_box(text: str, place_id: str, box: list[int]) -> str:
    pattern = rf'("id": "{re.escape(place_id)}".*?"box": )\[[^\]]*\]'
    return re.sub(pattern, lambda mt: mt.group(1) + "[" + ", ".join(map(str, box)) + "]", text, count=1)


def main() -> None:
    places = json.loads(PLACES.read_text(encoding="utf-8"))
    img = Image.open(MAP).convert("RGB")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    icons = []
    for p in places:
        if p["kind"] == "town":
            continue
        icon = cut_icon(img, p["box"], CLIP.get(p["id"]), OPEN, p["id"] in FILL)
        icon.save(OUT_DIR / f"{p['id']}.png")
        icons.append((p["id"], icon))

    source = next(p for p in places if p["id"] == TOWN_SOURCE)
    town = cut_icon(img, source["box"], CLIP.get(TOWN_SOURCE), 0)
    town.save(OUT_DIR / "town.png")
    icons.append(("town", town))

    gray = np.asarray(img.convert("L"), dtype=np.float32)
    text = PLACES.read_bytes().decode("utf-8")
    for p in places:
        if p["kind"] != "town":
            continue
        dx, dy = align(gray, town, p["box"])
        x0, y0 = p["box"][0] + dx, p["box"][1] + dy
        box = [x0, y0, x0 + town.width, y0 + town.height]
        if box != p["box"]:
            text = set_box(text, p["id"], box)
            print(f"{p['id']}: box {p['box']} -> {box}")
    PLACES.write_bytes(text.encode("utf-8"))
    print(f"wrote {len(icons)} icons to {OUT_DIR}")

    if "--check" in sys.argv:
        out = sys.argv[sys.argv.index("--check") + 1]
        scale, cell = 4, 420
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
