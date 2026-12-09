"""Build the realistic map's tiles from UESP's overhead render of Skyrim (its "satellite map"), by day or by night.

The source is one of UESP's renders of the Skyrim worldspace, day or night: 120 PNGs named overhead_<cx>_<cy>.png,
each 4500x4500 px covering 9x9 game cells (one cell is 4096 game units, so 500 px per cell and
8.192 game units per pixel), centred on cell (cx, cy). Game y points north, so the image of block
(cx, cy) starts at game x = (cx - 4) * 4096 on the left and game y = (cy + 5) * 4096 at the top.

This script:
  1. Checks the blocks form a complete grid and pastes them into one canvas (about 54000x45000 px,
     the "satellite pixels": sx = (game x - ORIGIN_X) / UNITS_PER_PX, sy = (ORIGIN_Y - game y) / UNITS_PER_PX).
  2. Cuts it into 512 px Leaflet tiles: zoom z shows 2^z screen pixels per satellite pixel, so zoom 0
     is full resolution and each zoom below halves it, down to the zoom where the map fits one tile.
     Writes <out>/{z}/{x}/{y}.webp (WebP quality 80; edge tiles are padded with transparency).
  3. Writes <out>/_headers (browser caching on Cloudflare Pages) and lib/satellite-view.json (the frame
     and tile settings lib/base-map.ts reads).

The tiles are too big for the repository and the Vercel build (about 12,500 files, 0.4 GB); they are
hosted on their own (README, "Realistic map").

Both lights come on the same grid, so they share one frame: building either writes the same
lib/satellite-view.json, and the script says so if a build would change it (the other light's
tiles would then have to be rebuilt and deployed too).

usage: python scripts/build_satellite.py --source ~/Downloads/Skyrim-Day [--out scripts/.cache/satellite]
       python scripts/build_satellite.py --source ~/Downloads/Skyrim-Night --out scripts/.cache/satellite-night
"""
import argparse
import json
import math
import os
import re
import shutil
import sys
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
VIEW_JSON = ROOT / "lib" / "satellite-view.json"
DEFAULT_OUT = ROOT / "scripts" / ".cache" / "satellite"

CELL = 4096  # game units per cell
BLOCK_CELLS = 9  # cells per source image side
BLOCK_PX = 4500  # source image side
UNITS_PER_PX = CELL * BLOCK_CELLS / BLOCK_PX  # 8.192
TILE = 512  # tile side in pixels; 512 keeps the whole set under Cloudflare Pages' 20,000 files
QUALITY = 80  # WebP quality: indistinguishable from the PNGs at about 50 KB a tile
NAME = re.compile(r"overhead_(-?\d+)_(-?\d+)\.png$")


def load_rgb(path: str) -> tuple[str, bytes]:
    with Image.open(path) as im:
        if im.size != (BLOCK_PX, BLOCK_PX):
            raise SystemExit(f"{path}: {im.size[0]}x{im.size[1]}, expected {BLOCK_PX}x{BLOCK_PX}")
        if "A" in im.getbands() and im.getchannel("A").getextrema()[0] < 255:
            raise SystemExit(f"{path}: has transparent pixels; the canvas assumes opaque blocks")
        return path, im.convert("RGB").tobytes()


def encode(path: str, mode: str, size: tuple[int, int], data: bytes) -> int:
    Image.frombytes(mode, size, data).save(path, "WEBP", quality=QUALITY, method=6)
    return os.path.getsize(path)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--source", required=True, type=Path, help="folder of overhead_<cx>_<cy>.png")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="tile folder to (re)create")
    args = ap.parse_args()

    blocks = {}
    for p in args.source.iterdir():
        m = NAME.match(p.name)
        if m:
            blocks[(int(m[1]), int(m[2]))] = p
    if not blocks:
        raise SystemExit(f"no overhead_<cx>_<cy>.png in {args.source}")
    cxs = sorted({c[0] for c in blocks})
    cys = sorted({c[1] for c in blocks}, reverse=True)  # north first: the top row of the canvas
    for axis in (cxs, sorted(cys)):
        if any(b - a != BLOCK_CELLS for a, b in zip(axis, axis[1:])):
            raise SystemExit(f"block centres are not {BLOCK_CELLS} cells apart: {axis}")
    missing = [(x, y) for x in cxs for y in cys if (x, y) not in blocks]
    if missing:
        raise SystemExit(f"missing blocks: {missing}")

    origin_x = (cxs[0] - BLOCK_CELLS // 2) * CELL
    origin_y = (cys[0] + BLOCK_CELLS // 2 + 1) * CELL
    width, height = len(cxs) * BLOCK_PX, len(cys) * BLOCK_PX
    print(f"{len(blocks)} blocks, canvas {width}x{height} px, game x {origin_x}.., game y ..{origin_y}")

    canvas = Image.new("RGB", (width, height))
    workers = max(1, (os.cpu_count() or 2) - 1)
    where = {str(p): (cxs.index(c[0]) * BLOCK_PX, cys.index(c[1]) * BLOCK_PX) for c, p in blocks.items()}
    with ProcessPoolExecutor(workers) as ex:
        for i, (path, data) in enumerate(ex.map(load_rgb, where), 1):
            canvas.paste(Image.frombytes("RGB", (BLOCK_PX, BLOCK_PX), data), where[path])
            print(f"\rpasted {i}/{len(where)}", end="", flush=True)
    print()

    min_zoom = -math.ceil(math.log2(max(width, height) / TILE))  # the whole map in one tile
    if args.out.exists():
        shutil.rmtree(args.out)
    total_files = total_bytes = 0
    level = canvas
    with ProcessPoolExecutor(workers) as ex:
        for z in range(0, min_zoom - 1, -1):
            if z < 0:
                level = level.resize((math.ceil(level.width / 2), math.ceil(level.height / 2)), Image.LANCZOS)
            cols, rows = math.ceil(level.width / TILE), math.ceil(level.height / TILE)
            pending = set()
            for tx in range(cols):
                (args.out / str(z) / str(tx)).mkdir(parents=True, exist_ok=True)
                for ty in range(rows):
                    box = (tx * TILE, ty * TILE, min((tx + 1) * TILE, level.width), min((ty + 1) * TILE, level.height))
                    tile = level.crop(box)
                    if tile.size != (TILE, TILE):  # an edge tile: pad with transparency
                        padded = Image.new("RGBA", (TILE, TILE), (0, 0, 0, 0))
                        padded.paste(tile, (0, 0))
                        tile = padded
                    path = str(args.out / str(z) / str(tx) / f"{ty}.webp")
                    pending.add(ex.submit(encode, path, tile.mode, tile.size, tile.tobytes()))
                    if len(pending) >= workers * 8:  # bound the tiles held in memory
                        done, pending = wait(pending, return_when=FIRST_COMPLETED)
                        for f in done:
                            total_bytes += f.result()
                            total_files += 1
                print(f"\rzoom {z}: {cols}x{rows} tiles, column {tx + 1}/{cols}", end="", flush=True)
            for f in wait(pending)[0]:
                total_bytes += f.result()
                total_files += 1
            print()
            if z == 0:
                del canvas  # level keeps it until the next resize

    (args.out / "_headers").write_text("/*\n  Cache-Control: public, max-age=2592000\n  Access-Control-Allow-Origin: *\n")
    view = {
        "originX": origin_x,
        "originY": origin_y,
        "unitsPerPx": UNITS_PER_PX,
        "width": width,
        "height": height,
        "tileSize": TILE,
        "minNativeZoom": min_zoom,
        "maxNativeZoom": 0,
    }
    if VIEW_JSON.exists() and json.loads(VIEW_JSON.read_text()) != view:
        print(f"note: {VIEW_JSON.relative_to(ROOT)} changes; rebuild and redeploy the other light's tiles too")
    VIEW_JSON.write_text(json.dumps(view, indent=2) + "\n")
    print(f"{total_files} tiles, {total_bytes / 2**20:.0f} MiB in {args.out}; wrote {VIEW_JSON.relative_to(ROOT)}")


if __name__ == "__main__":
    sys.exit(main())
