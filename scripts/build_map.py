"""Build the map canvas the place icons are cut from, from the high-resolution paper map art.

Every coordinate in the app (lib/places.json, lib/road-network.json, the game-position fit) is in
"map units": pixels of the 2048x1536 UESP map they were measured on (scripts/data/uesp-skyrim-map.jpg).
The icons are cut from a sharper copy of the same map (scripts/data/skyrim-map-wallpaper.jpg, 5000x2812)
with a different crop and a slight warp, so this script:
  1. Fits a smooth warp (thin-plate spline) from map units to wallpaper pixels, using the patch
     matches in scripts/data/map-registration.json (made by scripts/register_map.py).
  2. Resamples the wallpaper onto the map-unit grid at SCALE pixels per unit (the canvas). Only the
     part of the map-unit frame the wallpaper covers is kept (the view); the rest is transparent.
  3. Writes the canvas to scripts/.cache/map-canvas.png, with its origin and scale beside it in
     map-canvas.json, for scripts/extract_icons.py to cut the icons from.

usage: python scripts/build_map.py
"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import map_coordinates, zoom

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "scripts" / "data"
SOURCE = DATA / "skyrim-map-wallpaper.jpg"
REGISTRATION = DATA / "map-registration.json"
CACHE = ROOT / "scripts" / ".cache"
CANVAS = CACHE / "map-canvas.png"

MAP_HEIGHT = 1536  # lib/places.ts
SCALE = 2.25  # canvas pixels per map unit (the wallpaper has ~2.28); the icons come out at this scale
CELL = 128  # the canvas starts and ends on multiples of this many units (MAP_HEIGHT - y for rows), as it always has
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
    cell = CELL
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


def main() -> None:
    src = Image.open(SOURCE)
    view = view_rect(src.size)
    canvas, gx0, gy0 = build_canvas(src, view)
    CACHE.mkdir(exist_ok=True)
    canvas.save(CANVAS)
    (CACHE / "map-canvas.json").write_text(json.dumps({"origin": [gx0, gy0], "scale": SCALE}), encoding="utf-8")
    print(f"view {view}  canvas {canvas.size} origin ({gx0}, {gy0})  -> {CANVAS.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
