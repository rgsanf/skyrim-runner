"""Build the realistic map tiles (public/map-real), from the game's own files.

The paper map (scripts/build_map.py) is art; this is the world itself, seen from above:
  - colour: the terrain LOD textures the game draws distant land with (textures\\terrain\\tamriel\\
    tamriel.4.X.Y.dds in the "Skyrim - Textures*.bsa" archives: 256 px per 4x4 cells, so 64 game
    units a pixel);
  - relief: hill shading from the landscape heights (LAND VHGT in Skyrim.esm, 32 steps a cell);
  - water: wherever the ground is below the cell's water level (CELL XCLW, else the worldspace's).
It's drawn in the same map units and over the same view rectangle as the paper map, so routes, fights
and place icons sit where they do on the paper map, and the two tile sets swap cleanly: a game
position goes to map units through the same fit the site uses (lib/game-map.ts, ported below), and
each canvas pixel comes back to the game position it shows through that fit's numerical inverse.

Reads (never writes) the game's Data folder. Needs numpy, scipy, Pillow and lz4 (pip install lz4).

usage: python scripts/build_real_map.py "X:\\...\\SkyrimVR\\Data"
"""
import io
import json
import math
import re
import struct
import sys
import zlib
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.interpolate import griddata
from scipy.ndimage import map_coordinates

import build_map  # same frame, scale and tiling as the paper map

ROOT = Path(__file__).resolve().parent.parent
TILES = ROOT / "public" / "map-real"
CACHE = ROOT / "scripts" / ".cache"
CANVAS = CACHE / "map-real-canvas.png"

TAMRIEL = 0x3C  # the Tamriel worldspace's form id
CELL = 4096  # game units per cell
LOD = 4  # LOD level used: a texture covers LOD x LOD cells
LOD_PX = 256  # its size
UNITS_PER_PX = CELL * LOD / LOD_PX  # 64
LIGHT_AZIMUTH = 315.0  # degrees clockwise from north: light from the north-west, as on most maps
LIGHT_ALTITUDE = 40.0
SHADE_STRENGTH = 0.7  # 0: flat colour, 1: full hill shading
WATER_RGB = np.array([46, 82, 102], np.float32)  # deep water from above, blue-grey like the game's


# ---- The game's files ------------------------------------------------------------------------


class Bsa:
    """Just enough of a Skyrim SE/VR archive (version 105) to read files by name."""

    def __init__(self, path: Path):
        self.f = open(path, "rb")
        magic, ver, _, flags, nfold, _, _, names_len, _ = struct.unpack("<4sIIIIIIIH", self.f.read(34))
        self.f.read(2)
        assert magic == b"BSA\0" and ver == 105, (path, magic, ver)
        self.compressed, self.embedded = bool(flags & 0x4), bool(flags & 0x100)
        counts = [struct.unpack("<QIIQ", self.f.read(24))[1] for _ in range(nfold)]
        entries = []
        for count in counts:
            folder = self.f.read(self.f.read(1)[0]).rstrip(b"\0").decode("latin-1")
            entries += [(folder, *struct.unpack("<QII", self.f.read(16))[1:]) for _ in range(count)]
        names = self.f.read(names_len).split(b"\0")
        self.files = {f"{folder}\\{n.decode('latin-1')}".lower(): (size, off) for (folder, size, off), n in zip(entries, names)}

    def read(self, name: str) -> bytes:
        size, off = self.files[name.lower()]
        packed = self.compressed != bool(size & 0x40000000)
        size &= 0x3FFFFFFF
        self.f.seek(off)
        if self.embedded:
            skip = self.f.read(1)[0]
            self.f.read(skip)
            size -= skip + 1
        data = self.f.read(size)
        if packed:
            import lz4.frame

            data = lz4.frame.decompress(data[4:])
        return data


def lod_colour(data_dir: Path, cells: tuple[int, int, int, int]) -> tuple[np.ndarray, int, int]:
    """RGB mosaic of the LOD textures over cells [x0, x1) x [y0, y1) (rounded out to whole textures),
    north up, and the cell of its top-left corner (x, y_top)."""
    # The textures are split across archives (Textures6 and Textures7 in the VR install): look in all.
    archives = [Bsa(p) for p in sorted(data_dir.glob("Skyrim - Textures*.bsa"))]
    where = {k: b for b in archives for k in b.files if "\\tamriel\\tamriel." in k}
    x0, x1, y0, y1 = (math.floor(cells[0] / LOD) * LOD, math.ceil(cells[1] / LOD) * LOD, math.floor(cells[2] / LOD) * LOD, math.ceil(cells[3] / LOD) * LOD)
    w, h = (x1 - x0) // LOD * LOD_PX, (y1 - y0) // LOD * LOD_PX
    out = np.zeros((h, w, 3), np.uint8)
    for tx in range(x0, x1, LOD):
        for ty in range(y0, y1, LOD):
            name = f"textures\\terrain\\tamriel\\tamriel.{LOD}.{tx}.{ty}.dds"
            if name not in where:
                continue
            img = np.asarray(Image.open(io.BytesIO(where[name].read(name))).convert("RGB"))
            col = (tx - x0) // LOD * LOD_PX
            row = (y1 - ty - LOD) // LOD * LOD_PX  # north up: higher cell y is higher in the image
            out[row : row + LOD_PX, col : col + LOD_PX] = img
    return out, x0, y1


def _subrecords(buf: bytes):
    i, big = 0, None
    while i + 6 <= len(buf):
        t, n = buf[i : i + 4], struct.unpack_from("<H", buf, i + 4)[0]
        i += 6
        if t == b"XXXX":
            big = struct.unpack_from("<I", buf, i)[0]
            i += n
            continue
        if big is not None:
            n, big = big, None
        yield t, buf[i : i + n]
        i += n


def landscape(esm: Path) -> tuple[dict, dict, float]:
    """Tamriel's exterior cells: {(x, y): 33x33 heights}, {(x, y): water level or None}, and the
    worldspace's default water level."""
    data = esm.read_bytes()
    heights: dict = {}
    water: dict = {}
    cells: dict = {}  # cell form id -> (x, y)
    default_water = [-14000.0]

    def body(i: int) -> bytes:
        size, flags = struct.unpack_from("<II", data, i + 4)
        raw = data[i + 24 : i + 24 + size]
        return zlib.decompress(raw[4:]) if flags & 0x00040000 else raw

    def walk(start: int, end: int, parent_cell: int | None) -> None:
        i = start
        while i < end:
            kind = data[i : i + 4]
            size = struct.unpack_from("<I", data, i + 4)[0]
            if kind == b"GRUP":
                label, gtype = struct.unpack_from("<Ii", data, i + 8)
                if gtype == 0 and data[i + 8 : i + 12] != b"WRLD":
                    pass  # another top group
                elif gtype == 1 and label != TAMRIEL:
                    pass  # another worldspace
                else:
                    walk(i + 24, i + size, label if gtype in (6, 8, 9) else parent_cell)
                i += size
                continue
            fid = struct.unpack_from("<I", data, i + 12)[0]
            if kind == b"WRLD" and fid == TAMRIEL:
                for t, d in _subrecords(body(i)):
                    if t == b"DNAM" and len(d) >= 8:
                        default_water[0] = struct.unpack_from("<f", d, 4)[0]
            elif kind == b"CELL":
                grid, level = None, None
                for t, d in _subrecords(body(i)):
                    if t == b"XCLC":
                        grid = struct.unpack_from("<ii", d)
                    elif t == b"XCLW":
                        level = struct.unpack_from("<f", d)[0]
                if grid is not None:
                    cells[fid] = grid
                    # Real levels are within +-50000. The largest float (3.4e38, most cells,
                    # the sea included) means the worldspace's level; about 4.3e9 and -2.1e9
                    # (a few dozen cells, on mountains) mean no water.
                    if level is not None and level > 1e30:
                        level = None
                    water[grid] = level if level is None or abs(level) < 1e6 else -math.inf
            elif kind == b"LAND" and parent_cell in cells:
                for t, d in _subrecords(body(i)):
                    if t == b"VHGT" and len(d) >= 4 + 33 * 33:
                        offset = struct.unpack_from("<f", d)[0]
                        g = np.frombuffer(d, np.int8, 33 * 33, 4).reshape(33, 33).astype(np.float32)
                        # each row starts from the previous row's start; values are in steps of 8 units
                        g[:, 0] = np.cumsum(g[:, 0])
                        heights[cells[parent_cell]] = (np.cumsum(g, axis=1) + offset) * 8.0
            i += 24 + size

    walk(0, len(data), None)
    return heights, water, default_water[0]


# ---- Game position <-> map units (a port of lib/game-map.ts) ----------------------------------------


def game_to_map():
    places = json.loads((ROOT / "lib" / "places.json").read_text(encoding="utf-8"))
    named = json.loads((ROOT / "lib" / "game-markers.json").read_text(encoding="utf-8"))["allNamed"]
    pairs = []
    for p in places:
        hits = [m for m in named if m["name"] == p["name"]]
        if len(hits) == 1:
            pairs.append(((hits[0]["x"], hits[0]["y"]), (p["x"], p["y"])))
    game = np.array([g for g, _ in pairs], np.float64)
    px = np.array([q for _, q in pairs], np.float64)
    c = game.mean(axis=0)
    g = (game - c) / 100000.0
    n = len(pairs)
    rows = np.c_[np.ones(n), g]
    affine = np.linalg.solve(rows.T @ rows, rows.T @ px)  # 3x2

    def kernel(r2):
        with np.errstate(divide="ignore", invalid="ignore"):
            return np.where(r2 == 0, 0.0, 0.5 * r2 * np.log(r2))

    r2 = ((g[:, None, :] - g[None, :, :]) ** 2).sum(-1)
    A = np.zeros((n + 3, n + 3))
    A[:n, :n] = kernel(r2)
    A[:n, n] = A[n, :n] = 1
    A[:n, n + 1 :] = g
    A[n + 1 :, :n] = g.T
    b = np.zeros((n + 3, 2))
    b[:n] = px - rows @ affine
    w = np.linalg.solve(A, b)

    def f(xy: np.ndarray) -> np.ndarray:
        u = (xy - c) / 100000.0
        out = np.c_[np.ones(len(u)), u] @ affine + w[n] + u @ w[n + 1 :]
        for i in range(0, len(u), 20000):  # in chunks: n kernels per point
            s = slice(i, i + 20000)
            out[s] += kernel(((u[s, None, :] - g[None, :, :]) ** 2).sum(-1)) @ w[:n]
        return out

    return f


# ---- Building the canvas -----------------------------------------------------------------------


def main() -> None:
    data_dir = Path(sys.argv[1])
    view = json.loads((ROOT / "lib" / "map-view.json").read_text(encoding="utf-8"))["view"]
    cell = build_map.TILE / 2**build_map.MAX_ZOOM
    gx0 = math.floor(view[0] / cell) * cell
    gx1 = math.ceil(view[2] / cell) * cell
    gy0 = build_map.MAP_HEIGHT + math.floor((view[1] - build_map.MAP_HEIGHT) / cell) * cell
    gy1 = build_map.MAP_HEIGHT + math.ceil((view[3] - build_map.MAP_HEIGHT) / cell) * cell
    scale = build_map.SCALE
    width, height = round((gx1 - gx0) * scale), round((gy1 - gy0) * scale)

    # Where each canvas pixel is in the game: invert the fit numerically. Push a dense grid of game
    # positions through it, then interpolate game position over map units at every 8th pixel.
    fwd = game_to_map()
    gxs, gys = np.meshgrid(np.arange(-100 * CELL, 100 * CELL + 1, 1024.0), np.arange(-100 * CELL, 100 * CELL + 1, 1024.0))
    game_pts = np.c_[gxs.ravel(), gys.ravel()]
    map_pts = fwd(game_pts)
    step = 8
    cx = gx0 + (np.arange(0, width + step, step) + 0.5) / scale
    cy = gy0 + (np.arange(0, height + step, step) + 0.5) / scale
    qx, qy = np.meshgrid(cx, cy)
    keep = (map_pts[:, 0] > gx0 - 200) & (map_pts[:, 0] < gx1 + 200) & (map_pts[:, 1] > gy0 - 200) & (map_pts[:, 1] < gy1 + 200)
    coarse = np.stack([griddata(map_pts[keep], game_pts[keep, k], (qx, qy), method="linear") for k in (0, 1)], -1)
    print(f"canvas {width}x{height}; game units per canvas pixel ~{np.nanmean(np.abs(np.diff(coarse[..., 0], axis=1))) / step:.0f}")

    # The cells the view needs, with a margin.
    finite = coarse[np.isfinite(coarse).all(-1)]
    cells = (math.floor(finite[:, 0].min() / CELL) - 2, math.ceil(finite[:, 0].max() / CELL) + 2, math.floor(finite[:, 1].min() / CELL) - 2, math.ceil(finite[:, 1].max() / CELL) + 2)
    colour, cx0, cytop = lod_colour(data_dir, cells)
    print(f"LOD mosaic {colour.shape[1]}x{colour.shape[0]} from cell ({cx0}, {cytop}) at the top-left")

    heights, water, default_water = landscape(data_dir / "Skyrim.esm")
    print(f"{len(heights)} landscape cells; default water level {default_water:.0f}")
    # Height and water level on a grid of 128 units (32 steps a cell), north up, aligned with the mosaic.
    ncx, ncy = colour.shape[1] // (LOD_PX // LOD), colour.shape[0] // (LOD_PX // LOD)
    hgrid = np.full((ncy * 32 + 1, ncx * 32 + 1), np.nan, np.float32)
    wgrid = np.full((ncy, ncx), default_water, np.float32)
    for (x, y), hh in heights.items():
        col, row = x - cx0, cytop - 1 - y
        if 0 <= col < ncx and 0 <= row < ncy:
            hgrid[row * 32 : row * 32 + 33, col * 32 : col * 32 + 33] = hh[::-1]  # VHGT rows run south to north
    for (x, y), level in water.items():
        col, row = x - cx0, cytop - 1 - y
        if 0 <= col < ncx and 0 <= row < ncy and level is not None:
            wgrid[row, col] = level
    hgrid = np.where(np.isnan(hgrid), default_water - 2000, hgrid)  # no landscape: open sea floor

    # Hill shading on the height grid (128 units a step).
    dzdx = np.gradient(hgrid, 128.0, axis=1)
    dzdy = -np.gradient(hgrid, 128.0, axis=0)  # rows run south: flip to north-positive
    az, alt = math.radians(LIGHT_AZIMUTH), math.radians(LIGHT_ALTITUDE)
    light = np.array([math.sin(az) * math.cos(alt), math.cos(az) * math.cos(alt), math.sin(alt)])
    norm = np.sqrt(dzdx**2 + dzdy**2 + 1.0)
    shade = (-dzdx * light[0] - dzdy * light[1] + light[2]) / norm
    shade = np.clip(shade / light[2], 0.0, 1.6).astype(np.float32)  # 1 on flat ground

    # Sample everything at each canvas pixel (the coarse game positions, interpolated up).
    fy = (np.arange(height) / step).astype(np.float32)
    fx = (np.arange(width) / step).astype(np.float32)
    yy, xx = np.meshgrid(fy, fx, indexing="ij")
    gx = map_coordinates(np.nan_to_num(coarse[..., 0], nan=1e9), [yy, xx], order=1)
    gy = map_coordinates(np.nan_to_num(coarse[..., 1], nan=1e9), [yy, xx], order=1)
    del yy, xx
    px_col = (gx - cx0 * CELL) / UNITS_PER_PX - 0.5
    px_row = (cytop * CELL - gy) / UNITS_PER_PX - 0.5
    rgb = np.empty((height, width, 3), np.float32)
    for k in range(3):
        rgb[..., k] = map_coordinates(colour[..., k].astype(np.float32), [px_row, px_col], order=1, mode="nearest")
    h_row, h_col = (cytop * CELL - gy) / 128.0, (gx - cx0 * CELL) / 128.0
    h = map_coordinates(hgrid, [h_row, h_col], order=1, mode="nearest")
    s = map_coordinates(shade, [h_row, h_col], order=1, mode="nearest")
    wl = map_coordinates(wgrid, [h_row / 32.0 - 0.5, h_col / 32.0 - 0.5], order=0, mode="nearest")

    lit = rgb * (1.0 - SHADE_STRENGTH + SHADE_STRENGTH * s)[..., None]
    depth = wl - h
    a = np.clip(0.6 + depth / 2500.0, 0.6, 0.9)[..., None]  # shallow water shows some of the bed
    under = np.isfinite(wl) & (depth > 0)
    out = np.where(under[..., None], rgb * (1 - a) * 0.8 + WATER_RGB * a, lit)
    out = np.clip(out, 0, 255).astype(np.uint8)

    ux = gx0 + (np.arange(width) + 0.5) / scale
    uy = gy0 + (np.arange(height) + 0.5) / scale
    inside = ((uy >= view[1]) & (uy <= view[3]))[:, None] & ((ux >= view[0]) & (ux <= view[2]))[None, :]
    inside &= (gx < 1e8) & (gy < 1e8)
    canvas = Image.fromarray(np.dstack([out, np.where(inside, 255, 0).astype(np.uint8)]), "RGBA")
    CACHE.mkdir(exist_ok=True)
    canvas.save(CANVAS)

    build_map.TILES = TILES
    n = build_map.write_tiles(canvas, gx0, gy0)
    size = sum(p.stat().st_size for p in TILES.rglob("*.webp"))
    print(f"{n} tiles in {TILES.relative_to(ROOT)}, {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
