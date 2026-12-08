"""Match the high-resolution map art to the map-unit frame, for scripts/build_map.py.

Map units are pixels of scripts/data/uesp-skyrim-map.jpg (2048x1536), the map every coordinate in
the app was measured on. scripts/data/skyrim-map-wallpaper.jpg is the same art at ~2.28x the
resolution, cropped and warped slightly differently. This finds where patches of the first lie in
the second:
  1. a coarse search for one scale per axis and an offset (whole-image correlation, downsampled);
  2. two passes over a grid of patches: each patch of the UESP map is compared with the wallpaper
     resampled through the current warp, the best shift (with a sub-pixel peak) gives a match, and
     the next pass warps with a thin-plate spline through those matches;
  3. matches the spline can't predict from the others (cross-validated, > OUTLIER px) are dropped.
Writes scripts/data/map-registration.json: pairs [ux, uy, nx, ny] (map units -> wallpaper pixels).

usage: python scripts/register_map.py   (takes a few minutes)
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import map_coordinates
from scipy.signal import fftconvolve

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "scripts" / "data"
UESP = DATA / "uesp-skyrim-map.jpg"
WALLPAPER = DATA / "skyrim-map-wallpaper.jpg"
OUT = DATA / "map-registration.json"
HALF = 32  # patch half-size, map units
MIN_STD = 15  # skip flat patches (open parchment)
MIN_NCC = 0.65
OUTLIER = 2.5  # wallpaper px
SMOOTHING = 100


def ncc_map(img: np.ndarray, t: np.ndarray) -> np.ndarray:
    t = t - t.mean()
    n = t.size
    num = fftconvolve(img, t[::-1, ::-1], mode="valid")
    s1 = fftconvolve(img, np.ones_like(t), mode="valid")
    s2 = fftconvolve(img * img, np.ones_like(t), mode="valid")
    var = s2 - s1 * s1 / n
    return num / (np.sqrt(np.maximum(var, 1e-6)) * np.sqrt((t * t).sum()))


def coarse(uesp: Image.Image, wall: Image.Image):
    """new = (sx * x + tx, sy * y + ty) from the best whole-land correlation."""
    d = 4
    small = np.asarray(wall.resize((wall.width // d, wall.height // d), Image.LANCZOS), np.float32)
    box = (300, 300, 1700, 1150)
    land = uesp.crop(box)
    best = (-2.0, 0.0, 0.0, 0, 0)
    for sx in np.arange(1.9, 2.6, 0.04):
        for sy in np.arange(1.6, 2.6, 0.04):
            w, h = int(land.width * sx / d), int(land.height * sy / d)
            if h >= small.shape[0] or w >= small.shape[1]:
                continue
            m = ncc_map(small, np.asarray(land.resize((w, h), Image.LANCZOS), np.float32))
            i = np.unravel_index(np.argmax(m), m.shape)
            if m[i] > best[0]:
                best = (float(m[i]), sx, sy, i[1] * d, i[0] * d)
    _, sx, sy, x, y = best
    tx, ty = x - sx * box[0], y - sy * box[1]
    return lambda p: np.c_[sx * p[:, 0] + tx, sy * p[:, 1] + ty]


def match(cur: np.ndarray, new: np.ndarray, warp, step: int, radius: int) -> np.ndarray:
    out = []
    for cy in range(120, cur.shape[0] - 30, step):
        for cx in range(60, cur.shape[1] - 30, step):
            t = cur[cy - HALF : cy + HALF, cx - HALF : cx + HALF]
            if t.shape != (2 * HALF, 2 * HALF) or t.std() < MIN_STD:
                continue
            r = radius
            ys, xs = np.mgrid[cy - HALF - r : cy + HALF + r, cx - HALF - r : cx + HALF + r].astype(np.float64)
            q = warp(np.c_[xs.ravel() + 0.5, ys.ravel() + 0.5])  # UESP pixel centres
            w = map_coordinates(new, [q[:, 1].reshape(xs.shape) - 0.5, q[:, 0].reshape(xs.shape) - 0.5], order=1, cval=np.nan)
            if np.isnan(w).any():
                continue
            tv = t - t.mean()
            tn = np.sqrt((tv * tv).sum())
            s = np.full((2 * r + 1, 2 * r + 1), -2.0)
            for dy in range(-r, r + 1):
                for dx in range(-r, r + 1):
                    v = w[r + dy : r + dy + 2 * HALF, r + dx : r + dx + 2 * HALF]
                    v = v - v.mean()
                    s[dy + r, dx + r] = (tv * v).sum() / (tn * np.sqrt((v * v).sum()) + 1e-6)
            iy, ix = np.unravel_index(np.argmax(s), s.shape)
            if s[iy, ix] < MIN_NCC or iy in (0, 2 * r) or ix in (0, 2 * r):
                continue

            def peak(a: float, b: float, c: float) -> float:
                d = a - 2 * b + c
                return 0.0 if d >= 0 else 0.5 * (a - c) / d

            fx = ix - r + peak(s[iy, ix - 1], s[iy, ix], s[iy, ix + 1])
            fy = iy - r + peak(s[iy - 1, ix], s[iy, ix], s[iy + 1, ix])
            # The UESP patch centred at (cx, cy) shows what the warp puts at (cx + fx, cy + fy).
            nx, ny = warp(np.array([[cx + fx, cy + fy]], dtype=np.float64))[0]
            out.append((cx, cy, nx, ny))
    return np.array(out)


def drop_outliers(p: np.ndarray) -> np.ndarray:
    src, dst = p[:, :2], p[:, 2:]
    idx = np.random.default_rng(0).permutation(len(p))
    err = np.empty(len(p))
    for f in np.array_split(idx, 5):
        tr = np.setdiff1d(idx, f)
        err[f] = np.linalg.norm(RBFInterpolator(src[tr], dst[tr], kernel="thin_plate_spline", smoothing=SMOOTHING)(src[f]) - dst[f], axis=1)
    keep = err <= OUTLIER
    e = err[keep]
    print(f"kept {keep.sum()}/{len(p)}; cross-validated error median {np.median(e):.2f} px, p90 {np.percentile(e, 90):.2f}, max {e.max():.2f}")
    return p[keep]


def main() -> None:
    uesp_img = Image.open(UESP).convert("L")
    wall_img = Image.open(WALLPAPER).convert("L")
    cur = np.asarray(uesp_img, np.float32)
    new = np.asarray(wall_img, np.float32)
    warp = coarse(uesp_img, wall_img)
    first = match(cur, new, warp, step=60, radius=10)
    print(f"pass 1: {len(first)} matches")
    spline = RBFInterpolator(first[:, :2], first[:, 2:], kernel="thin_plate_spline", smoothing=SMOOTHING)
    pairs = drop_outliers(match(cur, new, spline, step=36, radius=5))
    OUT.write_text(
        json.dumps(
            {
                "about": "Patch matches from scripts/data/uesp-skyrim-map.jpg (map units) to "
                "scripts/data/skyrim-map-wallpaper.jpg (pixels): [ux, uy, nx, ny]. Made by scripts/register_map.py.",
                "pairs": [[int(a), int(b), round(float(c), 2), round(float(d), 2)] for a, b, c, d in pairs],
            },
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
