"""Trace the paper map's road network along Skyrim's own roads, in game units.

lib/road-network.json holds the roads printed on the paper map, in map pixels. This writes the same
network (the same nodes and edges, in the same order) in game units to lib/road-network-game.json,
each edge following the road it is in the game. The realistic map draws hand-logged runs on it, and
tracked runs are matched to it (lib/road-match.ts).

What counts as road, from the game's master files (read from --data, nothing there is modified):
  * Road pieces: placed STATs whose model is under Landscape\\Roads\\: patches of cobbles strewn along
    the road, most within ~500 units of the next (farther in the snow), most turned along the road
    (their model's y axis; the small square ones less often). The way the road runs at a piece is the
    way the pieces around it are turned, on the whole, and how sure that is is how well they agree
    (where roads meet, they don't) and how many there are.
  * Bridges: a bridge joins the roads within reach of it (a reach per model, below).
  * Trails: terrain painted with a path texture (LDirtPath01, LDirtSnowPath01, LSnowCobble01).
  * Dirt strips: long, thin strips of the default landscape texture (form id 0), which some
    mountain roads are painted with (the pass east of Helgen). Broad patches of it are not roads.
Each paper edge is the cheapest way between its two ends over those, where a unit along a road piece
costs 1, along a trail or dirt strip a little more, and a jump between them more the longer it is.
Between two road pieces the cost also grows the more the step runs across the way the road runs at
either, so the way goes from piece to piece along the road, round its bends and hairpins, instead of
cutting across them to a piece of the same road farther on. A road may run some way from where the paper map
draws it at no cost, farther costs more. Where the
game has no road at all (the pass by Labyrinthian), the edge follows the paper road itself, carried
into game units by lib/game-map.ts's fit the other way (map units to game units), at 15 a unit: dearer than any jump
under ~5600 units.

Places sit at their map markers (lib/game-markers.json). Each junction goes where its roads meet:
the point that makes its edges cheapest, near where the paper map puts it.

usage: python -I scripts/trace_game_roads.py --data "<Skyrim>/Data" [--out lib/road-network-game.json]
Needs NumPy and SciPy. Takes a few minutes.
"""
import argparse
import json
import struct
import sys
import zlib
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_map_markers import FLAG_COMPRESSED, FLAG_DELETED, PLUGINS, TAMRIEL, subrecords  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent

# What is road.
PATH_TEXTURES = {"LDirtPath01", "LDirtSnowPath01", "LSnowCobble01"}
DEFAULT_TEXTURE = (0, 0)  # a texture form id of 0: the engine's default dirt
TRAIL_WEIGHT = 0.15  # a vertex is trail where path textures cover at least this much of it
DIRT_WEIGHT = 0.5  # and dirt where the default texture covers at least this much
DIRT_MIN_LENGTH = 15  # a dirt strip is at least this many vertices long...
DIRT_MAX_WIDTH = 5  # ...and on average at most this many wide
DIRT_PATCH_RADIUS = 4  # dirt this many vertices deep on every side is a patch, not a road


def bridge_reach(model):
    """How far from its origin a bridge model joins roads, in game units (0: not a road bridge)."""
    m = model.lower().split("\\")[-1]
    if m.startswith("windhelmbridge"):
        return 6000
    if m.startswith("dragonbridge"):
        return 3500
    if m.startswith("sbridge"):  # Solitude's arch
        return 4000
    if m.startswith(("bridge01", "bridgeshort", "bridgenarrow", "bridgelong")):
        return 2500
    if m.startswith(("norbridgewoodplanks", "stockadebridge")):
        return 1500
    return 0


# What it costs, per game unit.
PIECE_LINK = 3000  # road pieces at most this far apart are one road (in the snow they lie 2000 or more apart)...
SKIP = 1.5  # ...but a step may only be this much longer than the way to the next piece along the road from
#             either end (it would skip pieces on the road between); farther costs 1 more per unit for
#             every 1000 beyond
ALONG = np.sin(np.radians(25))  # a step within 25 degrees of the way the road runs at both ends runs along it...
ACROSS_COST = 5  # ...and one square across it costs 1 + ACROSS_COST times as much, between them in proportion
SQUARE_TURN = 0.5  # a small square piece's turn counts half toward the way the road runs...
ROAD_WAY_RADIUS = 400  # ...which is taken from the pieces this close...
ROAD_WAY_SUPPORT = 3  # ...and is only sure where they weigh this much in all (a lone piece says little)
CELL_LINK = 300  # terrain vertices sit 128 apart; this closes breaks of a vertex or two
PIECE_TO_CELL = 400  # a road piece joins the trail or strip beside it within this
TRAIL_COST, DIRT_COST = 1.5, 1.8  # against 1 along road pieces: where both run, the road wins
GAP_SCALE = 250  # a jump of d costs d * (1 + d / GAP_SCALE): the longer, the less likely it is road
GAP_SAMPLE = 4  # jumps leave from every 4th trail or strip vertex (and every road piece)
GAP_MAX = 8000  # from a trail or strip vertex
FAR = 25000  # the longest jump between road pieces, and from an edge's end
PRIOR_TOL, PRIOR_SCALE = 8000, 6000  # a road this far from the paper road costs more: +1 per PRIOR_SCALE beyond
GUIDE_STEP, GUIDE_COST, GUIDE_JOIN = 500, 15.0, 1500  # the paper road itself, where the game has none
JUNCTION_PULL = 0.5  # per unit a junction moves from where the paper map puts it: under 1, so a junction on
#                     a stretch two of its roads share moves to where they part (each unit saves at least 1)
JUNCTION_RANGE = 12000  # and no farther

# The output.
RESAMPLE = 100  # each edge is resampled this finely...
SMOOTH_SIGMA = 2.0  # ...smoothed over this many samples (the pieces lie across the road's width, and
#                      trails zig-zag across the 128-unit grid)...
SIMPLIFY_TOL = 30  # ...and simplified to within this many units


def gap_cost(d):
    return d * (1 + d / GAP_SCALE)


# --- Reading the game ---------------------------------------------------------------------------


def read_game(data_dir):
    """Road pieces (x, y, the way it is turned in radians clockwise from north, how much that counts),
    bridges (x, y, reach) and the terrain's path and default-texture weights on the 128-unit vertex
    grid, from Tamriel over all plugins (later plugins override, deletions remove)."""
    by_name = {n.lower(): i for i, n in enumerate(PLUGINS)}
    stats, ltex, cells, lands, refs = {}, {}, {}, {}, {}
    for i, name in enumerate(PLUGINS):
        data = (data_dir / name).read_bytes()
        hdr = struct.unpack_from("<I", data, 4)[0]
        masters = [p.decode("ascii").rstrip("\0") for t, p in subrecords(data[24:24 + hdr]) if t == "MAST"]

        def resolve(fid, masters=masters, i=i):
            k = fid >> 24
            return (by_name[masters[k].lower()] if k < len(masters) else i, fid & 0xFFFFFF)

        def payload(p, size, flags):
            pl = data[p + 24:p + 24 + size]
            return zlib.decompress(pl[4:]) if flags & FLAG_COMPRESSED else pl

        def records(start, end):
            q = start
            while q < end:
                size, flags, fid = struct.unpack_from("<III", data, q + 4)
                yield q, size, flags, fid
                q += 24 + size

        def walk(start, end, in_tamriel, cell):
            p = start
            while p < end:
                typ = data[p:p + 4]
                size, flags, fid = struct.unpack_from("<III", data, p + 4)
                if typ == b"GRUP":
                    gtype = struct.unpack_from("<i", data, p + 12)[0]
                    label = struct.unpack_from("<I", data, p + 8)[0]
                    inner = resolve(label) == TAMRIEL if gtype == 1 else in_tamriel
                    walk(p + 24, p + size, inner, resolve(label) if gtype == 6 else cell)
                    p += size
                    continue
                if in_tamriel:
                    key = resolve(fid)
                    if typ == b"CELL" and not flags & FLAG_DELETED:
                        sub = dict(subrecords(payload(p, size, flags)))
                        if "XCLC" in sub:
                            cells[key] = struct.unpack_from("<ii", sub["XCLC"])
                    elif typ == b"LAND":
                        if flags & FLAG_DELETED:
                            lands.pop(key, None)
                        else:
                            lands[key] = (cell, payload(p, size, flags), resolve)
                    elif typ == b"REFR":
                        if flags & FLAG_DELETED:
                            refs.pop(key, None)
                        else:
                            base = pos = None
                            for t, sub in subrecords(payload(p, size, flags)):
                                if t == "NAME":
                                    base = resolve(struct.unpack("<I", sub)[0])
                                elif t == "DATA":
                                    pos = struct.unpack_from("<6f", sub)  # position, then rotation
                            if base is not None and pos is not None:
                                refs[key] = (base, pos)
                p += 24 + size

        p = 24 + hdr
        while p < len(data):
            size = struct.unpack_from("<I", data, p + 4)[0]
            label = data[p + 8:p + 12]
            if data[p:p + 4] == b"GRUP" and label in (b"STAT", b"LTEX"):
                for q, rsize, flags, fid in records(p + 24, p + size):
                    sub = dict(subrecords(payload(q, rsize, flags)))
                    edid = sub.get("EDID", b"").rstrip(b"\0").decode()
                    if label == b"STAT":
                        stats[resolve(fid)] = sub.get("MODL", b"").rstrip(b"\0").decode()
                    else:
                        ltex[resolve(fid)] = edid
            elif data[p:p + 4] == b"GRUP" and label == b"WRLD":
                walk(p + 24, p + size, False, None)
            p += size
        print(f"{name}: {len(refs)} references, {len(lands)} terrain cells so far", file=sys.stderr)

    pieces, bridges = [], []
    for base, (x, y, _, _, _, turn) in refs.values():
        model = stats.get(base)
        if model is None:
            continue
        if model.lower().startswith("landscape\\roads\\"):
            pieces.append((x, y, turn, SQUARE_TURN if model.lower().startswith("landscape\\roads\\roadchunks") else 1.0))
        elif bridge_reach(model):
            bridges.append((x, y, bridge_reach(model)))

    path_keys = {k for k, e in ltex.items() if e in PATH_TEXTURES}
    placed = [cells[c] for c, _, _ in lands.values() if c in cells]
    gx0, gy0 = min(c[0] for c in placed), min(c[1] for c in placed)
    gx1, gy1 = max(c[0] for c in placed), max(c[1] for c in placed)
    shape = ((gy1 - gy0 + 1) * 32 + 1, (gx1 - gx0 + 1) * 32 + 1)
    path_w, dirt_w = np.zeros(shape, np.float32), np.zeros(shape, np.float32)
    for cell, pl, resolve in lands.values():
        if cell not in cells:
            continue
        gx, gy = cells[cell]
        quads = {q: {"base": None, "layers": []} for q in range(4)}
        layer = None
        for t, sub in subrecords(pl):
            if t == "BTXT":
                fid, q = struct.unpack_from("<IB", sub)
                quads[q]["base"] = resolve(fid) if fid else DEFAULT_TEXTURE
            elif t == "ATXT":
                fid, q, _, order = struct.unpack("<IBBH", sub)
                layer = {"tex": resolve(fid) if fid else DEFAULT_TEXTURE, "order": order, "alpha": np.zeros(289)}
                quads[q]["layers"].append(layer)
            elif t == "VTXT" and layer is not None:
                for k in range(len(sub) // 8):
                    pos, _, opacity = struct.unpack_from("<HHf", sub, 8 * k)
                    if pos < 289:
                        layer["alpha"][pos] = opacity
        for q, quad in quads.items():
            # Layers paint over the base in order; each covers its alpha of what's beneath.
            wp, wd, rest = np.zeros(289), np.zeros(289), np.ones(289)
            for lay in sorted(quad["layers"], key=lambda lay: -lay["order"]):
                if lay["tex"] in path_keys:
                    wp += rest * lay["alpha"]
                elif lay["tex"] == DEFAULT_TEXTURE:
                    wd += rest * lay["alpha"]
                rest *= 1 - lay["alpha"]
            if quad["base"] in path_keys:
                wp += rest
            elif quad["base"] == DEFAULT_TEXTURE:
                wd += rest
            r0, c0 = (gy - gy0) * 32 + (q >> 1) * 16, (gx - gx0) * 32 + (q & 1) * 16
            win = (slice(r0, r0 + 17), slice(c0, c0 + 17))
            path_w[win] = np.maximum(path_w[win], wp.reshape(17, 17))
            dirt_w[win] = np.maximum(dirt_w[win], wd.reshape(17, 17))
    grid = {"x0": gx0 * 4096, "y0": gy0 * 4096, "step": 128}
    return np.array(pieces, float).reshape(-1, 4), np.array(bridges, float).reshape(-1, 3), path_w, dirt_w, grid


def road_way(pieces):
    """The way the road runs at each piece, as a unit vector (either way along it); how sure that is
    (0 to 1); and how far the next piece lies along the road, ahead and behind (that vector's way and
    the other; PIECE_LINK if none is that close). The way: the mean of the turns of the pieces within
    ROAD_WAY_RADIUS, each counted by its weight; a turn and its opposite are the same way, so they are
    averaged as doubled angles. How sure: how well they agree, and less where they weigh under
    ROAD_WAY_SUPPORT in all. Along the road: within 35 degrees of its way."""
    double = np.c_[np.cos(2 * pieces[:, 2]), np.sin(2 * pieces[:, 2])] * pieces[:, 3:4]
    total, weight = np.zeros_like(double), np.zeros(len(pieces))
    for i, near in enumerate(cKDTree(pieces[:, :2]).query_ball_point(pieces[:, :2], ROAD_WAY_RADIUS)):
        total[i] = double[near].sum(0)
        weight[i] = pieces[near, 3].sum()
    angle = np.arctan2(total[:, 1], total[:, 0]) / 2
    way = np.c_[np.sin(angle), np.cos(angle)]
    ahead = np.full((len(pieces), 2), float(PIECE_LINK))
    cone = np.cos(np.radians(35))
    for i, near in enumerate(cKDTree(pieces[:, :2]).query_ball_point(pieces[:, :2], PIECE_LINK)):
        v = pieces[near, :2] - pieces[i, :2]
        d = np.hypot(*v.T)
        along = (v @ way[i]) / np.maximum(d, 1)
        for side, on in enumerate((along >= cone, along <= -cone)):
            on &= d > 1
            if on.any():
                ahead[i, side] = d[on].min()
    return way, np.hypot(*total.T) / np.maximum(weight, ROAD_WAY_SUPPORT), ahead


def dirt_strips(dirt_w):
    """The default-texture vertices that form long thin strips (roads), not patches."""
    dirt = dirt_w >= DIRT_WEIGHT
    def disk(r):
        return np.hypot(*np.mgrid[-r:r + 1, -r:r + 1]) <= r

    # A patch: what's left after eroding away everything narrower, grown back a vertex past its edge.
    patches = ndimage.binary_dilation(ndimage.binary_erosion(dirt, disk(DIRT_PATCH_RADIUS)), disk(DIRT_PATCH_RADIUS + 1))
    thin = dirt & ~patches
    labels, n = ndimage.label(thin, np.ones((3, 3)))
    if n == 0:
        return thin
    idx = np.arange(1, n + 1)
    count = ndimage.sum(thin, labels, idx)
    r, c = np.indices(thin.shape)
    mr, mc = ndimage.mean(r, labels, idx), ndimage.mean(c, labels, idx)
    vrr = ndimage.mean(r * r, labels, idx) - mr**2
    vcc = ndimage.mean(c * c, labels, idx) - mc**2
    vrc = ndimage.mean(r * c, labels, idx) - mr * mc
    half_trace = (vrr + vcc) / 2
    major = half_trace + np.sqrt(np.maximum(half_trace**2 - (vrr * vcc - vrc**2), 0))
    length = np.sqrt(12 * major)  # a uniform strip of length L has variance L^2 / 12 along it
    keep = (length >= DIRT_MIN_LENGTH) & (count / np.maximum(length, 1) <= DIRT_MAX_WIDTH)
    return np.isin(labels, idx[keep])


# --- The paper network in game units -------------------------------------------------------------


def fit(pairs):
    """lib/game-map.ts fitGameToMap: affine least squares plus a thin-plate spline on the residuals,
    exact at every pair. pairs: [(from (x, y), to (x, y))]; returns a function of an (n, 2) array."""
    src = np.array([p[0] for p in pairs], float)
    dst = np.array([p[1] for p in pairs], float)
    centre = src.mean(0)
    scale = np.sqrt(((src - centre) ** 2).sum(1).mean()) or 1.0
    g = (src - centre) / scale
    rows = np.c_[np.ones(len(g)), g]
    affine = np.linalg.solve(rows.T @ rows, rows.T @ dst)

    def kernel(r2):
        with np.errstate(divide="ignore", invalid="ignore"):
            return np.where(r2 == 0, 0.0, 0.5 * r2 * np.log(r2))

    n = len(g)
    A = np.zeros((n + 3, n + 3))
    A[:n, :n] = kernel(((g[:, None] - g[None]) ** 2).sum(-1))
    A[:n, n:] = rows
    A[n:, :n] = rows.T
    b = np.zeros((n + 3, 2))
    b[:n] = dst - rows @ affine
    w = np.linalg.solve(A, b)

    def apply(pts):
        u = (np.asarray(pts, float) - centre) / scale
        r = np.c_[np.ones(len(u)), u]
        return r @ affine + r @ w[n:] + kernel(((u[:, None] - g[None]) ** 2).sum(-1)) @ w[:n]

    return apply


def paper_network():
    """The paper network with, per node, where it sits in the game (places: their map markers;
    junctions: None) and where the paper map puts it; per edge, its paper road in game units."""
    net = json.loads((ROOT / "lib" / "road-network.json").read_text(encoding="utf-8"))
    places = json.loads((ROOT / "lib" / "places.json").read_text(encoding="utf-8"))
    markers = json.loads((ROOT / "lib" / "game-markers.json").read_text(encoding="utf-8"))["allNamed"]
    marker_at = {}
    for p in places:  # lib/game-map.ts PLACE_MARKERS: the one marker with the place's exact name
        hits = [m for m in markers if m["name"] == p["name"]]
        if len(hits) == 1:
            marker_at[p["id"]] = (hits[0]["x"], hits[0]["y"])
    to_game = fit([((p["x"], p["y"]), marker_at[p["id"]]) for p in places if p["id"] in marker_at])
    nodes = [
        {"id": n["id"], "marker": marker_at.get(n["id"]), "fit": to_game([[n["x"], n["y"]]])[0]}
        for n in net["nodes"]
    ]
    missing = [n["id"] for n in nodes if not n["id"].startswith("j-") and n["marker"] is None]
    if missing:
        raise SystemExit(f"places without exactly one map marker: {', '.join(missing)}")
    edges = [{"a": e["a"], "b": e["b"], "fit": to_game(e["points"])} for e in net["edges"]]
    return nodes, edges


# --- Tracing ------------------------------------------------------------------------------------


def seg_dist(pts, line):
    """Distance from each point to a polyline."""
    best = np.full(len(pts), np.inf)
    for a, b in zip(line[:-1], line[1:]):
        ab = b - a
        l2 = ab @ ab
        t = np.clip(((pts - a) @ ab) / l2, 0, 1) if l2 > 0 else np.zeros(len(pts))
        best = np.minimum(best, np.hypot(*(pts - (a + t[:, None] * ab)).T))
    return best


def densify(line, step):
    out = [line[0]]
    for a, b in zip(line[:-1], line[1:]):
        n = max(1, int(np.ceil(np.hypot(*(b - a)) / step)))
        out += [a + (b - a) * (k / n) for k in range(1, n + 1)]
    return np.array(out)


class Roads:
    """Everything that is road, as one graph: P[i] is a node's position, kind[i] what it is."""

    PIECE, BRIDGE, TRAIL, DIRT = range(4)
    KINDS = ["road", "bridge", "trail", "dirt"]

    def __init__(self, pieces, bridges, trail, dirt, grid):
        def vertices(mask):
            r, c = np.nonzero(mask)
            return np.c_[grid["x0"] + c * grid["step"], grid["y0"] + r * grid["step"]].astype(float)

        trail_v, dirt_v = vertices(trail), vertices(dirt & ~trail)
        self.P = np.vstack([pieces[:, :2], bridges[:, :2], trail_v, dirt_v])
        self.kind = np.repeat([self.PIECE, self.BRIDGE, self.TRAIL, self.DIRT], [len(pieces), len(bridges), len(trail_v), len(dirt_v)])
        self.unit = np.array([1.0, 1.0, TRAIL_COST, DIRT_COST])[self.kind]
        self.n = len(self.P)
        self.tree = cKDTree(self.P)
        print(f"road: {len(pieces)} road pieces, {len(bridges)} bridges, {len(trail_v)} trail and {len(dirt_v)} dirt-strip vertices", file=sys.stderr)

        P, unit = self.P, self.unit
        rows, cols, costs = [], [], []

        def link(a, b, cost):
            rows.append(a)
            cols.append(b)
            costs.append(np.maximum(cost, 1.0))

        piece = np.nonzero(self.kind == self.PIECE)[0]
        bridge = np.nonzero(self.kind == self.BRIDGE)[0]
        cell = np.nonzero(self.kind >= self.TRAIL)[0]
        pairs = cKDTree(P[piece]).query_pairs(FAR, output_type="ndarray")
        a, b = piece[pairs[:, 0]], piece[pairs[:, 1]]
        step = P[b] - P[a]
        d = np.hypot(*step.T)
        heading, sure, ahead = road_way(pieces)

        def across(k):  # 0 along the road at the step's kth end (within ALONG), 1 square across it
            h = heading[pairs[:, k]]
            sine = np.abs(step[:, 0] * h[:, 1] - step[:, 1] * h[:, 0]) / np.maximum(d, 1)
            return sure[pairs[:, k]] * np.clip((sine - ALONG) / (1 - ALONG), 0, 1)

        def next_piece(k, toward):  # how far the next piece along the road lies from the kth end, toward the other
            forward = (toward * heading[pairs[:, k]]).sum(1) >= 0
            return np.where(forward, ahead[pairs[:, k], 0], ahead[pairs[:, k], 1])

        free = np.minimum(PIECE_LINK, SKIP * np.minimum(next_piece(0, step), next_piece(1, -step)))
        link(a, b, d * (1 + ACROSS_COST * np.maximum(across(0), across(1))) * (1 + np.maximum(0, d - free) / 1000))
        cell_tree = cKDTree(P[cell])
        pairs = cell_tree.query_pairs(CELL_LINK, output_type="ndarray")
        a, b = cell[pairs[:, 0]], cell[pairs[:, 1]]
        link(a, b, np.hypot(*(P[a] - P[b]).T) * (unit[a] + unit[b]) / 2)
        near = cell_tree.query_ball_point(P[piece], PIECE_TO_CELL)
        a = np.repeat(piece, [len(x) for x in near])
        b = cell[np.concatenate([np.array(x, int) for x in near])]
        link(a, b, np.hypot(*(P[a] - P[b]).T) * unit[b])
        # Jumps from trails and strips: to anything within GAP_MAX that isn't already linked.
        sample = cell[::GAP_SAMPLE]
        near = self.tree.query_ball_point(P[sample], GAP_MAX)
        a = np.repeat(sample, [len(x) for x in near])
        b = np.concatenate([np.array(x, int) for x in near])
        d = np.hypot(*(P[a] - P[b]).T)
        jump = (d > CELL_LINK) & ~((self.kind[b] == self.PIECE) & (d <= PIECE_TO_CELL))
        link(a[jump], b[jump], gap_cost(d[jump]))
        for k, i in enumerate(bridge):
            near = np.array([j for j in self.tree.query_ball_point(P[i], bridges[k, 2]) if j != i], int)
            link(np.full(len(near), i), near, np.hypot(*(P[near] - P[i]).T))
        self.rows, self.cols, self.costs = np.concatenate(rows), np.concatenate(cols), np.concatenate(costs)
        print(f"road: {len(self.costs)} links", file=sys.stderr)
        self.prior_cache = {}

    def graph(self, key, paper, ends):
        """The graph for tracing one paper road (`paper`, in game units, cached under `key`): a road
        costs more the farther it runs from the paper road, the paper road is there too as a costly
        chain of its own, and `ends` are joined in as nodes n, n+1, ... Returns (graph, guide points)."""
        if key not in self.prior_cache:
            self.prior_cache[key] = 1 + np.maximum(0, (seg_dist(self.P, paper) - PRIOR_TOL) / PRIOR_SCALE)
        prior = self.prior_cache[key]
        rows, cols = [self.rows], [self.cols]
        costs = [self.costs * (prior[self.rows] + prior[self.cols]) / 2]
        guide = densify(paper, GUIDE_STEP)
        g0 = self.n + len(ends)
        rows.append(np.arange(g0, g0 + len(guide) - 1))
        cols.append(np.arange(g0 + 1, g0 + len(guide)))
        costs.append(np.maximum(np.hypot(*np.diff(guide, axis=0).T) * GUIDE_COST, 1.0))
        near = self.tree.query_ball_point(guide, GUIDE_JOIN)
        gi = np.repeat(np.arange(len(guide)), [len(x) for x in near])
        pi = np.concatenate([np.array(x, int) for x in near])
        rows.append(gi + g0)
        cols.append(pi)
        costs.append(np.maximum(gap_cost(np.hypot(*(guide[gi] - self.P[pi]).T)), 1.0))
        for k, end in enumerate(ends):
            near = np.array(self.tree.query_ball_point(end, FAR), int)
            d = np.hypot(*(self.P[near] - end).T)
            rows.append(np.full(len(near), self.n + k))
            cols.append(near)
            costs.append(np.maximum(np.where(d <= 300, d * self.unit[near], gap_cost(d)), 1.0))
            j = int(np.argmin(np.hypot(*(guide - end).T)))
            rows.append(np.array([self.n + k]))
            cols.append(np.array([g0 + j]))
            costs.append(np.array([max(gap_cost(np.hypot(*(guide[j] - end))), 1.0)]))
        r, c, w = np.concatenate(rows), np.concatenate(cols), np.concatenate(costs)
        size = g0 + len(guide)
        return coo_matrix((np.r_[w, w], (np.r_[r, c], np.r_[c, r])), shape=(size, size)).tocsr(), guide


def place_junctions(roads, nodes, edges):
    """Each place at its map marker; each junction where its edges are cheapest together, plus a pull
    toward where the paper map puts it, repeated until no junction moves."""
    pos = {n["id"]: np.array(n["marker"] if n["marker"] else n["fit"], float) for n in nodes}
    fitted = {n["id"]: np.array(n["fit"], float) for n in nodes}
    junctions = [n["id"] for n in nodes if n["marker"] is None]
    incident = {j: [(k, e["b"] if e["a"] == j else e["a"]) for k, e in enumerate(edges) if j in (e["a"], e["b"])] for j in junctions}
    for rnd in range(8):
        moved = 0.0
        for j in junctions:
            total = np.zeros(roads.n)
            for k, other in incident[j]:
                graph, _ = roads.graph(k, edges[k]["fit"], [pos[other]])
                total += dijkstra(graph, indices=roads.n)[: roads.n]
            off = np.hypot(*(roads.P - fitted[j]).T)
            total += JUNCTION_PULL * off + np.where((off > JUNCTION_RANGE) | (roads.kind == Roads.BRIDGE), np.inf, 0)
            best = int(np.argmin(total))
            new = roads.P[best] if np.isfinite(total[best]) else fitted[j]
            moved += float(np.hypot(*(new - pos[j])))
            pos[j] = new.copy()
        print(f"junctions, round {rnd + 1}: moved {moved:.0f} units in all", file=sys.stderr)
        if moved < 1:
            break
    return pos


def trace(roads, edge, key, a, b):
    """The cheapest road from a to b for one paper edge: its points, and what each point is on."""
    graph, guide = roads.graph(key, edge["fit"], [a, b])
    _, pred = dijkstra(graph, indices=roads.n, return_predecessors=True)
    path, v = [], roads.n + 1
    while v != roads.n:
        if v < 0:
            raise SystemExit(f"no way from {edge['a']} to {edge['b']}")
        path.append(v)
        v = pred[v]
    path = [roads.n] + path[::-1]
    pts = np.vstack([roads.P, a[None], b[None], guide])[path]
    kinds = [Roads.KINDS[roads.kind[i]] if i < roads.n else "end" if i < roads.n + 2 else "paper" for i in path]
    return pts, kinds


def tidy(pts):
    """Resampled, smoothed (both ends kept) and simplified."""
    seg = np.hypot(*np.diff(pts, axis=0).T)
    keep = np.r_[True, seg > 0]
    pts, cum = pts[keep], np.r_[0, np.cumsum(seg[seg > 0])]
    if cum[-1] == 0:
        return pts[[0, -1]]
    s = np.linspace(0, cum[-1], max(2, int(np.ceil(cum[-1] / RESAMPLE)) + 1))
    res = np.c_[np.interp(s, cum, pts[:, 0]), np.interp(s, cum, pts[:, 1])]
    sm = ndimage.gaussian_filter1d(res, SMOOTH_SIGMA, axis=0, mode="nearest")
    sm[0], sm[-1] = res[0], res[-1]
    return douglas_peucker(sm, SIMPLIFY_TOL)


def douglas_peucker(pts, tol):
    keep = np.zeros(len(pts), bool)
    keep[[0, -1]] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        s, e = stack.pop()
        if e <= s + 1:
            continue
        d = seg_dist(pts[s + 1:e], pts[[s, e]])
        k = int(np.argmax(d))
        if d[k] > tol:
            keep[s + 1 + k] = True
            stack += [(s, s + 1 + k), (s + 1 + k, e)]
    return pts[keep]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="the game's Data folder")
    ap.add_argument("--out", default=str(ROOT / "lib" / "road-network-game.json"))
    args = ap.parse_args()

    nodes, edges = paper_network()
    pieces, bridges, path_w, dirt_w, grid = read_game(Path(args.data))
    roads = Roads(pieces, bridges, path_w >= TRAIL_WEIGHT, dirt_strips(dirt_w), grid)
    pos = place_junctions(roads, nodes, edges)

    out_nodes = [{"id": n["id"], "x": int(round(pos[n["id"]][0])), "y": int(round(pos[n["id"]][1]))} for n in nodes]
    at = {n["id"]: np.array([n["x"], n["y"]], float) for n in out_nodes}
    out_edges = []
    print(f"{'edge':32} {'length':>7}  {'road':>5} {'trail':>5} {'dirt':>5} {'paper':>5}  longest jump", file=sys.stderr)
    for k, e in enumerate(edges):
        pts, kinds = trace(roads, e, k, at[e["a"]], at[e["b"]])
        seg = np.hypot(*np.diff(pts, axis=0).T)
        length = seg.sum()
        share = {kind: seg[[x == kind or y == kind for x, y in zip(kinds, kinds[1:])]].sum() / max(length, 1) for kind in ("road", "trail", "dirt", "paper")}
        points = tidy(pts).round().astype(int).tolist()
        out_edges.append({"a": e["a"], "b": e["b"], "points": points})
        print(
            f"{e['a'] + ' - ' + e['b']:32} {length:7.0f}  {share['road']:5.0%} {share['trail']:5.0%} {share['dirt']:5.0%} {share['paper']:5.0%}  {seg.max():6.0f}",
            file=sys.stderr,
        )
    Path(args.out).write_text(json.dumps({"nodes": out_nodes, "edges": out_edges}) + "\n", encoding="utf-8")
    print(f"wrote {args.out}: {len(out_nodes)} nodes, {len(out_edges)} edges", file=sys.stderr)


if __name__ == "__main__":
    main()
