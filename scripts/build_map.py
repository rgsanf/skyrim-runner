"""Build the map tiles the site shows, from the high-resolution map art.

Every coordinate in the app (lib/places.json, lib/road-network.json, the game-position fit) is in
"map units": pixels of the 2048x1536 UESP map they were measured on (scripts/data/uesp-skyrim-map.jpg).
The art shown is a sharper copy of the same map (scripts/data/skyrim-map-wallpaper.jpg, 5000x2812)
with a different crop and a slight warp, so this script:
  1. Fits a smooth warp (thin-plate spline) from map units to wallpaper pixels, using the patch
     matches in scripts/data/map-registration.json (made by scripts/register_map.py).
  2. Resamples the wallpaper onto the map-unit grid at SCALE pixels per unit (the canvas). Only the
     part of the map-unit frame the wallpaper covers is kept (VIEW); the rest is transparent.
  3. Cuts the canvas into Leaflet CRS.Simple tiles: zoom z shows 2^z screen pixels per unit, a tile
     covers TILE/2^z units and is stored at TILE_PX pixels, so zoom MAX_ZOOM is the full SCALE.
     Writes public/map/{z}/{x}/{y}.webp for zooms MIN_ZOOM..MAX_ZOOM.
  4. Writes lib/map-view.json (VIEW and the tile settings the map component reads) and the full
     canvas to scripts/.cache/map-canvas.png, which scripts/extract_icons.py cuts the icons from.

usage: python scripts/build_map.py
"""
import json
import math
import shutil
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import map_coordinates, zoom

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "scripts" / "data"
SOURCE = DATA / "skyrim-map-wallpaper.jpg"
REGISTRATION = DATA / "map-registration.json"
TILES = ROOT / "public" / "map"
VIEW_JSON = ROOT / "lib" / "map-view.json"
CACHE = ROOT / "scripts" / ".cache"
CANVAS = CACHE / "map-canvas.png"

MAP_HEIGHT = 1536  # lib/places.ts; Leaflet lat = MAP_HEIGHT - y, so tile rows start at y = MAP_HEIGHT
TILE = 256  # Leaflet tileSize: screen pixels a tile covers at its own zoom
MAX_ZOOM = 1  # sharpest tile zoom: a tile covers TILE / 2 = 128 units
TILE_PX = 288  # stored tile size; 288 px per 128 units = SCALE
SCALE = TILE_PX * 2**MAX_ZOOM / TILE  # 2.25 canvas pixels per map unit (the wallpaper has ~2.28)
MIN_ZOOM = -3  # coarsest tiles; a 360-px-wide phone fits the map at about zoom -2.75
QUALITY = 85  # WebP quality; no visible difference from the source at 85
SMOOTHING = 100  # thin-plate spline smoothing (patch matches are good to about a pixel)
INSET = 2  # units to stay inside the wallpaper's edge


def warp() -> RBFInterpolator:
    pairs = np.array(json.loads(REGISTRATION.read_text(encoding="utf-8"))["pairs"], dtype=np.float64)
    return RBFInterpolator(pairs[:, :2], pairs[:, 2:], kernel="thin_plate_spline", smoothing=SMOOTHING)


def inverse_warp() -> RBFInterpolator:
    pairs = np.array(json.loads(REGISTRATION.read_text(encoding="utf-8"))["pairs"], dtype=np.float64)
    return RBFInterpolator(pairs[:, 2:], pairs[:, :2], kernel="thin_plate_spline", smoothing=SMOOTHING)


def view_rect(size: tuple[int, int]) -> list[int]:
    """The largest whole-unit rectangle of map units the wallpaper covers, INSET units in."""
    w, h = size
    inv = inverse_warp()
    t = np.linspace(0, 1, 200)
    left = inv(np.c_[np.zeros_like(t), t * h])[:, 0].max()
    right = inv(np.c_[np.full_like(t, w), t * h])[:, 0].min()
    top = inv(np.c_[t * w, np.zeros_like(t)])[:, 1].max()
    bottom = inv(np.c_[t * w, np.full_like(t, h)])[:, 1].min()
    return [math.ceil(left) + INSET, math.ceil(top) + INSET, math.floor(right) - INSET, math.floor(bottom) - INSET]


def build_canvas(src: Image.Image, view: list[int]) -> tuple[Image.Image, int, int]:
    """RGBA canvas of the grid-aligned rectangle around `view` at SCALE px/unit, and its origin in units."""
    cell = TILE / 2**MAX_ZOOM  # 128 units: every coarser tile edge is a multiple of this too
    gx0 = math.floor(view[0] / cell) * cell
    gx1 = math.ceil(view[2] / cell) * cell
    gy0 = MAP_HEIGHT + math.floor((view[1] - MAP_HEIGHT) / cell) * cell
    gy1 = MAP_HEIGHT + math.ceil((view[3] - MAP_HEIGHT) / cell) * cell
    width, height = round((gx1 - gx0) * SCALE), round((gy1 - gy0) * SCALE)
    # Where each canvas pixel's centre falls in the wallpaper: the spline on a coarse grid, then
    # interpolated (the warp is smooth, so this is exact to well under a pixel).
    step = 8
    cx = gx0 + (np.arange(0, width + step, step) + 0.5) / SCALE
    cy = gy0 + (np.arange(0, height + step, step) + 0.5) / SCALE
    gx, gy = np.meshgrid(cx, cy)
    coarse = warp()(np.c_[gx.ravel(), gy.ravel()]).reshape(gy.shape + (2,))
    fy = (np.arange(height) / step).astype(np.float32)
    fx = (np.arange(width) / step).astype(np.float32)
    yy, xx = np.meshgrid(fy, fx, indexing="ij")
    sx = map_coordinates(coarse[..., 0], [yy, xx], order=1).astype(np.float32)
    sy = map_coordinates(coarse[..., 1], [yy, xx], order=1).astype(np.float32)
    del yy, xx
    # Pixel centres: wallpaper pixel i covers [i, i+1), so sample at (sx - 0.5, sy - 0.5).
    rgb = np.asarray(src.convert("RGB"), dtype=np.float32)
    out = np.empty((height, width, 4), np.uint8)
    for c in range(3):
        out[..., c] = np.clip(map_coordinates(rgb[..., c], [sy - 0.5, sx - 0.5], order=3, mode="nearest"), 0, 255).round()
    # Transparent outside the view rectangle.
    ux = gx0 + (np.arange(width) + 0.5) / SCALE
    uy = gy0 + (np.arange(height) + 0.5) / SCALE
    inside = ((uy >= view[1]) & (uy <= view[3]))[:, None] & ((ux >= view[0]) & (ux <= view[2]))[None, :]
    out[..., 3] = np.where(inside, 255, 0)
    return Image.fromarray(out, "RGBA"), gx0, gy0


def write_tiles(canvas: Image.Image, gx0: int, gy0: int) -> int:
    if TILES.exists():
        shutil.rmtree(TILES)
    count = 0
    for z in range(MAX_ZOOM, MIN_ZOOM - 1, -1):
        f = 2 ** (MAX_ZOOM - z)
        level = canvas if f == 1 else canvas.convert("RGBa").resize((canvas.width // f, canvas.height // f), Image.LANCZOS).convert("RGBA")
        units = TILE / 2**z  # units per tile at this zoom
        col0 = math.floor(gx0 / units)
        row0 = math.floor((gy0 - MAP_HEIGHT) / units)
        # canvas origin inside the first tile, in this level's pixels
        ox = round((gx0 - col0 * units) * SCALE / f)
        oy = round((gy0 - MAP_HEIGHT - row0 * units) * SCALE / f)
        cols = math.ceil((ox + level.width) / TILE_PX)
        rows = math.ceil((oy + level.height) / TILE_PX)
        for r in range(rows):
            for c in range(cols):
                tile = Image.new("RGBA", (TILE_PX, TILE_PX), (0, 0, 0, 0))
                tile.paste(level, (ox - c * TILE_PX, oy - r * TILE_PX))
                alpha = tile.getchannel("A")
                lo, hi = alpha.getextrema()
                if hi == 0:
                    continue
                path = TILES / str(z) / str(col0 + c) / f"{row0 + r}.webp"
                path.parent.mkdir(parents=True, exist_ok=True)
                (tile.convert("RGB") if lo == 255 else tile).save(path, "WEBP", quality=QUALITY, method=6)
                count += 1
    return count


def main() -> None:
    src = Image.open(SOURCE)
    view = view_rect(src.size)
    canvas, gx0, gy0 = build_canvas(src, view)
    CACHE.mkdir(exist_ok=True)
    canvas.save(CANVAS)
    (CACHE / "map-canvas.json").write_text(json.dumps({"origin": [gx0, gy0], "scale": SCALE}), encoding="utf-8")
    n = write_tiles(canvas, gx0, gy0)
    VIEW_JSON.write_bytes(
        (
            json.dumps(
                {
                    "view": view,
                    "tileSize": TILE,
                    "minNativeZoom": MIN_ZOOM,
                    "maxNativeZoom": MAX_ZOOM,
                },
                indent=2,
            )
            + "\n"
        ).encode("utf-8")
    )
    size = sum(p.stat().st_size for p in TILES.rglob("*.webp"))
    print(f"view {view}  canvas {canvas.size} origin ({gx0}, {gy0})  {n} tiles, {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
