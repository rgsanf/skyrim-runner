"""Trace the road network off the paper map so route lines sit on the printed roads.

Reads lib/places.json (place nodes at icon centers) and scripts/road-hints.json
(junction nodes + edges with hint points), and writes lib/road-network.json.

How a road is traced:
  1. A road mask is computed from the image: thin, dark, long strokes, with the red
     hold borders, rivers/lakes/emblems (thick dark regions) and short strokes
     (letters, mountain hatching) removed.
  2. Cost per pixel: 1 on the road mask; on other pixels it rises with brightness,
     so dark printed lines that the mask missed are still much cheaper than parchment.
  3. Each hint is snapped to the nearest road-mask pixel within SNAP px.
  4. Between consecutive points [node a, *hints, node b], the cheapest 8-connected pixel
     path (Dijkstra, inside the pair's bounding box padded by PAD px) is joined up.
  5. Each edge's path is simplified with Douglas-Peucker (TOL px); its ends are the
     node coordinates exactly.

An edge marked "printed": false is a road the map doesn't print (Ivarstead's roads). It isn't
traced: its line is [node a, *hints, node b] exactly, from roads traced on an in-game map or
drawn on this one (see README, "Roads the map doesn't print"). Junctions snap onto the road
mask like hints, except a junction that only unprinted edges meet, which stays where it is.

usage: python scripts/trace_roads.py [--preview OUT.png]
  --preview  also writes the map with every traced edge drawn on it.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

ROOT = Path(__file__).resolve().parent.parent
MAP = ROOT / "scripts" / "data" / "uesp-skyrim-map.jpg"  # roads are traced in its pixels: map units
PLACES = ROOT / "lib" / "places.json"
HINTS = ROOT / "scripts" / "road-hints.json"
OUT = ROOT / "lib" / "road-network.json"

SNAP = 8
PAD = 40
TOL = 1.0


def road_mask(rgb: np.ndarray) -> np.ndarray:
    gray = rgb.mean(axis=2)
    r, b = rgb[..., 0], rgb[..., 2]
    smooth = ndimage.gaussian_filter(gray, 0.8)
    background = ndimage.median_filter(gray, size=25)  # parchment brightness varies with folds
    dark = (background - smooth) > 45
    dark &= ~((r - b) > 45)  # red dashed hold borders
    thick = ndimage.binary_dilation(ndimage.binary_opening(dark, structure=np.ones((5, 5))), iterations=3)
    thin = dark & ~thick
    labels, n = ndimage.label(thin, structure=np.ones((3, 3)))
    sizes = ndimage.sum(np.ones_like(labels), labels, index=np.arange(1, n + 1))
    keep = np.zeros(n + 1, bool)
    for i, sl in enumerate(ndimage.find_objects(labels), start=1):
        if sl is None:
            continue
        extent = max(sl[0].stop - sl[0].start, sl[1].stop - sl[1].start)
        keep[i] = extent >= 60 and sizes[i - 1] >= 80
    return keep[labels]


def cost_map(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    gray = ndimage.gaussian_filter(rgb.mean(axis=2), 0.8)
    cost = 4 + 60 * (gray / 255.0) ** 2
    cost[ndimage.binary_dilation(mask, iterations=1)] = 1.0
    return cost


def snap(pt, mask: np.ndarray):
    x, y = pt
    y0, y1 = max(0, y - SNAP), min(mask.shape[0], y + SNAP + 1)
    x0, x1 = max(0, x - SNAP), min(mask.shape[1], x + SNAP + 1)
    ys, xs = np.nonzero(mask[y0:y1, x0:x1])
    if len(xs) == 0:
        return (x, y)
    d = (xs + x0 - x) ** 2 + (ys + y0 - y) ** 2
    i = int(np.argmin(d))
    return (int(xs[i] + x0), int(ys[i] + y0))


def cheapest_path(cost: np.ndarray, p, q):
    H, W = cost.shape
    x0, x1 = max(0, min(p[0], q[0]) - PAD), min(W, max(p[0], q[0]) + PAD + 1)
    y0, y1 = max(0, min(p[1], q[1]) - PAD), min(H, max(p[1], q[1]) + PAD + 1)
    c = cost[y0:y1, x0:x1]
    h, w = c.shape
    idx = np.arange(h * w).reshape(h, w)
    rows, cols, vals = [], [], []
    for dy, dx in [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]:
        ys = slice(max(0, -dy), h - max(0, dy))
        xs = slice(max(0, -dx), w - max(0, dx))
        yd = slice(max(0, dy), h - max(0, -dy))
        xd = slice(max(0, dx), w - max(0, -dx))
        step = 1.41421356 if dx and dy else 1.0
        rows.append(idx[ys, xs].ravel())
        cols.append(idx[yd, xd].ravel())
        vals.append((c[yd, xd] * step).ravel())
    g = csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(h * w, h * w))
    src = idx[p[1] - y0, p[0] - x0]
    dst = idx[q[1] - y0, q[0] - x0]
    _, pred = dijkstra(g, indices=src, return_predecessors=True)
    path = []
    cur = dst
    while cur != src and cur >= 0:
        path.append(cur)
        cur = pred[cur]
    if cur < 0:
        raise RuntimeError(f"no path between {p} and {q}")
    path.append(src)
    path.reverse()
    return [(int(i % w) + x0, int(i // w) + y0) for i in path]


def simplify(points, tol):
    pts = np.asarray(points, dtype=np.float64)
    keep = np.zeros(len(pts), bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        a, b = pts[i], pts[j]
        ab = b - a
        seg = pts[i + 1 : j] - a
        norm = np.hypot(*ab)
        if norm == 0:
            d = np.hypot(seg[:, 0], seg[:, 1])
        else:
            d = np.abs(ab[0] * seg[:, 1] - ab[1] * seg[:, 0]) / norm
        k = int(np.argmax(d))
        if d[k] > tol:
            m = i + 1 + k
            keep[m] = True
            stack.append((i, m))
            stack.append((m, j))
    return [[int(x), int(y)] for x, y in pts[keep]]


def main() -> None:
    places = json.loads(PLACES.read_text(encoding="utf-8"))
    hints = json.loads(HINTS.read_text(encoding="utf-8"))
    rgb = np.asarray(Image.open(MAP).convert("RGB"), dtype=np.float32)
    mask = road_mask(rgb)
    cost = cost_map(rgb, mask)

    nodes = [{"id": p["id"], "x": p["x"], "y": p["y"]} for p in places]
    on_printed = {n for e in hints["edges"] if e.get("printed", True) for n in (e["a"], e["b"])}
    for j in hints["junctions"]:  # junctions on a printed road sit on it: snap them like hints
        x, y = snap((j["x"], j["y"]), mask) if j["id"] in on_printed else (j["x"], j["y"])
        nodes.append({"id": j["id"], "x": x, "y": y})
    by_id = {n["id"]: n for n in nodes}
    if len(by_id) != len(nodes):
        raise SystemExit("duplicate node id")

    edges = []
    for e in hints["edges"]:
        a, b = by_id[e["a"]], by_id[e["b"]]
        if not e.get("printed", True):
            pts = [[a["x"], a["y"]], *e["hints"], [b["x"], b["y"]]]
            edges.append({"a": e["a"], "b": e["b"], "points": pts})
            print(f"{e['a']:>16} -> {e['b']:<16}  (not printed) {len(pts):4d} pts")
            continue
        seq = [(a["x"], a["y"])] + [snap(tuple(h), mask) for h in e.get("hints", [])] + [(b["x"], b["y"])]
        full = []
        for p, q in zip(seq, seq[1:]):
            leg = cheapest_path(cost, p, q)
            full.extend(leg if not full else leg[1:])
        pts = simplify(full, TOL)
        pts[0] = [a["x"], a["y"]]
        pts[-1] = [b["x"], b["y"]]
        edges.append({"a": e["a"], "b": e["b"], "points": pts})
        print(f"{e['a']:>16} -> {e['b']:<16} {len(full):5d} px  {len(pts):4d} pts")

    OUT.write_text(json.dumps({"nodes": nodes, "edges": edges}, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({len(nodes)} nodes, {len(edges)} edges)")

    if "--preview" in sys.argv:
        out = sys.argv[sys.argv.index("--preview") + 1]
        img = Image.open(MAP).convert("RGB")
        d = ImageDraw.Draw(img)
        for e in edges:
            d.line([tuple(p) for p in e["points"]], fill=(0, 200, 0), width=3)
        for n in nodes:
            d.ellipse([n["x"] - 5, n["y"] - 5, n["x"] + 5, n["y"] + 5], outline=(0, 90, 0), width=2)
        img.save(out)
        print(f"preview: {out}")


if __name__ == "__main__":
    main()
