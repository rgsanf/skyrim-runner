"""Cut each place's printed icon out of the map so it can sit above route lines.

Works on the map canvas scripts/build_map.py writes (scripts/.cache/map-canvas.png: the map art
resampled onto map units at SCALE pixels per unit); run that first. Boxes, CLIP outlines and SEARCH
are in map units; the other sizes are canvas pixels. Icons come out at SCALE times their box size.

Capitals: crops the place's `box` (plus MARGIN) from the canvas and makes everything around the
icon transparent:
  1. Light pixels (smoothed gray > LIGHT, not ink by WALL) that connect to the crop's border
     are parchment.
  2. Where a road, river or mountain touches an icon, CLIP holds a hand-traced outline of the
     icon in map pixels; everything outside it is dropped.
  3. An opening with a disk of radius OPEN cuts thin strokes (roads) off the icon's body; the
     largest piece is kept and filled, then grown back by OPEN, but only into pixels step 1 kept,
     so the icon's own edge stays exact.
  4. Gives it a soft edge about a pixel wide (still inside the clip).
Writes public/icons/<id>.webp, SCALE times the size of the place's box.

Towns: every town is the same printed house, so the cleanest copy (TOWN_SOURCE) is cut once to
public/icons/town.webp, and each town's box in lib/places.json is moved (up to SEARCH units, to a
hundredth of a unit) to where that house best matches the printed one, keeping TOWN_SOURCE's box
size, so the shared icon covers the printed one exactly.

usage: python scripts/extract_icons.py [--check OUT.png]
  --check  also writes a sheet of every icon on a magenta background, for eyeballing.
"""
import json
import re
import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
CANVAS = ROOT / "scripts" / ".cache" / "map-canvas.png"
CANVAS_META = ROOT / "scripts" / ".cache" / "map-canvas.json"
PLACES = ROOT / "lib" / "places.json"
OUT_DIR = ROOT / "public" / "icons"
LIGHT = 120  # smoothed gray level above which a pixel counts as parchment
WALL = 115  # raw gray level below which a pixel is ink that the parchment can't flood past
# Icons whose faint outer line lets the parchment flood into their rim: everything inside the
# clip outline is icon.
FILL = {"markarth"}
MARGIN = 7  # extra canvas pixels around the box, so the opening isn't cut short at the box edge
OPEN = 7  # capitals: radius (px) of the opening that cuts roads off the icon
MEDIAN = 5  # px: smoothing that hides the parchment's speckle
SOFT = 1.2  # px: sigma of the soft edge
TOWN_SOURCE = "shors-stone"  # its house has nothing touching it
ICON_QUALITY = 90  # WebP quality of the icons (alpha is kept lossless)
SEARCH = 6  # units each way to look for a town's printed house around its box

# Outlines (map units, about a unit outside the icon's dark outer line) of the icons that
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


class Canvas:
    """The map canvas, addressed in map units."""

    def __init__(self) -> None:
        if not CANVAS.exists():
            sys.exit(f"{CANVAS} is missing: run scripts/build_map.py first")
        meta = json.loads(CANVAS_META.read_text(encoding="utf-8"))
        self.origin = meta["origin"]
        self.scale = meta["scale"]
        self.img = Image.open(CANVAS).convert("RGB")

    def size_px(self, box: list[float]) -> tuple[int, int]:
        return round((box[2] - box[0]) * self.scale), round((box[3] - box[1]) * self.scale)

    def crop(self, box: list[float], margin: int) -> tuple[Image.Image, Callable[[float, float], tuple[float, float]]]:
        """`box` (units) at about SCALE px/unit, plus `margin` px each side, and a units -> crop px map."""
        w, h = self.size_px(box)
        x0 = (box[0] - self.origin[0]) * self.scale
        y0 = (box[1] - self.origin[1]) * self.scale
        kx = (box[2] - box[0]) * self.scale / w
        ky = (box[3] - box[1]) * self.scale / h
        ex, ey = x0 - margin * kx, y0 - margin * ky
        extent = (ex, ey, ex + (w + 2 * margin) * kx, ey + (h + 2 * margin) * ky)
        img = self.img.transform((w + 2 * margin, h + 2 * margin), Image.EXTENT, extent, Image.BICUBIC)

        def to_px(u: float, v: float) -> tuple[float, float]:
            return (((u - self.origin[0]) * self.scale - ex) / kx, ((v - self.origin[1]) * self.scale - ey) / ky)

        return img, to_px


def polygon_cover(poly: list[tuple[float, float]], to_px: Callable[[float, float], tuple[float, float]], size: tuple[int, int]) -> np.ndarray:
    """How much of each crop pixel (0..1) lies inside `poly` (map units)."""
    ss = 4
    canvas = Image.new("L", (size[0] * ss, size[1] * ss), 0)
    ImageDraw.Draw(canvas).polygon([tuple(c * ss for c in to_px(x, y)) for x, y in poly], fill=255)
    return np.asarray(canvas.resize(size, Image.BOX), dtype=np.float32) / 255


def cut_icon(
    canvas: Canvas, box: list[float], clip: list[tuple[float, float]] | None, open_r: int, fill: bool = False
) -> Image.Image:
    crop, to_px = canvas.crop(box, MARGIN)
    gray = np.asarray(crop.convert("L"), dtype=np.float32)
    # Smooth away the parchment's dark speckle before deciding what's background, but keep the
    # icons' thin outer line (which the smoothing would erase) as a wall, so the parchment
    # doesn't flood into the cream rim inside it.
    wall = ndimage.binary_closing(gray < WALL, structure=np.ones((3, 3)))
    light = (ndimage.median_filter(gray, size=MEDIAN) > LIGHT) & ~wall
    labels, _ = ndimage.label(light)  # 4-connectivity
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    keep = ~np.isin(labels, border[border != 0])
    cover = polygon_cover(clip, to_px, crop.size) if clip else np.ones(keep.shape, np.float32)
    keep = cover >= 0.5 if fill else keep & (cover >= 0.5)
    if fill:
        icon = keep
    elif open_r:
        core = largest(ndimage.binary_opening(keep, structure=disk(open_r)))
        icon = (ndimage.binary_dilation(core, structure=disk(open_r)) & keep) | core
    else:
        icon = largest(keep)
    icon = ndimage.binary_fill_holes(icon)
    # A soft edge about a screen pixel wide at the sharpest zoom: keeps the outline's
    # anti-aliasing and smooths the cut's stair-steps, so the hover glow traces a clean shape.
    soft = np.clip(ndimage.gaussian_filter(icon.astype(np.float32), sigma=SOFT) * 2, 0, 1)
    alpha = np.round(soft * cover * 255).astype(np.uint8)
    rgba = crop.copy()
    rgba.putalpha(Image.fromarray(alpha))
    w, h = canvas.size_px(box)
    return rgba.crop((MARGIN, MARGIN, MARGIN + w, MARGIN + h))


def align(canvas: Canvas, icon: Image.Image, box: list[float]) -> tuple[float, float]:
    """Offset (dx, dy) in units of `box` at which the opaque pixels of `icon` best match the map."""
    t = np.asarray(icon.convert("L"), dtype=np.float32)
    m = np.asarray(icon.getchannel("A")) > 0
    tv = t[m] - t[m].mean()
    h, w = t.shape
    r = round(SEARCH * canvas.scale)
    window, _ = canvas.crop(box, r)
    gray = np.asarray(window.convert("L"), dtype=np.float32)
    best, best_off = -2.0, (0, 0)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            v = gray[r + dy : r + dy + h, r + dx : r + dx + w][m]
            v = v - v.mean()
            score = float((tv * v).sum() / (np.sqrt((tv * tv).sum() * (v * v).sum()) + 1e-6))
            if score > best:
                best, best_off = score, (dx, dy)
    return best_off[0] / canvas.scale, best_off[1] / canvas.scale


def set_box(text: str, place_id: str, box: list[float]) -> str:
    pattern = rf'("id": "{re.escape(place_id)}".*?"box": )\[[^\]]*\]'
    nums = ", ".join(str(int(v)) if float(v).is_integer() else str(v) for v in box)
    return re.sub(pattern, lambda mt: mt.group(1) + "[" + nums + "]", text, count=1)


def main() -> None:
    places = json.loads(PLACES.read_text(encoding="utf-8"))
    canvas = Canvas()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    icons = []
    for p in places:
        if p["kind"] == "town":
            continue
        icon = cut_icon(canvas, p["box"], CLIP.get(p["id"]), OPEN, p["id"] in FILL)
        icon.save(OUT_DIR / f"{p['id']}.webp", "WEBP", quality=ICON_QUALITY, method=6)
        icons.append((p["id"], icon))

    source = next(p for p in places if p["id"] == TOWN_SOURCE)
    town = cut_icon(canvas, source["box"], CLIP.get(TOWN_SOURCE), 0)
    town.save(OUT_DIR / "town.webp", "WEBP", quality=ICON_QUALITY, method=6)
    icons.append(("town", town))
    bw = source["box"][2] - source["box"][0]
    bh = source["box"][3] - source["box"][1]

    text = PLACES.read_bytes().decode("utf-8")
    for p in places:
        if p["kind"] != "town" or p["id"] == TOWN_SOURCE:
            continue
        sized = [p["box"][0], p["box"][1], p["box"][0] + bw, p["box"][1] + bh]
        dx, dy = align(canvas, town, sized)
        x0, y0 = round(sized[0] + dx, 2), round(sized[1] + dy, 2)
        box = [x0, y0, round(x0 + bw, 2), round(y0 + bh, 2)]
        if box != p["box"]:
            text = set_box(text, p["id"], box)
            print(f"{p['id']}: box {p['box']} -> {box}")
    PLACES.write_bytes(text.encode("utf-8"))
    print(f"wrote {len(icons)} icons to {OUT_DIR}")

    if "--check" in sys.argv:
        out = sys.argv[sys.argv.index("--check") + 1]
        scale, cell = 2, 420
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
