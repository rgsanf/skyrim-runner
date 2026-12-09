import { describe, expect, it } from "vitest";
import sample from "../fixtures/tracked-run.sample.json";
import run1208 from "../fixtures/tracked-run-2026-12-08.json";
import { gameToMap } from "./game-map";
import { matchPiece, matchTrack, type Roads } from "./road-match";
import { ROAD_NETWORK } from "./road-network";
import { deriveTrackedInfo } from "./track";
import type { TrackedRunUpload, TrackPoint, UploadFight } from "./tracked-types";
import type { RoadNetwork } from "./types";

type Pt = [number, number];

// A test network in map px: a straight road a–j–b along y = 500, a road from the junction j
// straight down to c, and a gently curving road b–d.
const line = (from: Pt, to: Pt, step = 20): Pt[] => {
  const n = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / step);
  return Array.from({ length: n + 1 }, (_, k) => [from[0] + ((to[0] - from[0]) * k) / n, from[1] + ((to[1] - from[1]) * k) / n]);
};
const curve: Pt[] = Array.from({ length: 41 }, (_, k) => [900 + k * 10, 500 + 40 * Math.sin((k / 40) * Math.PI * 2)]);
const NET: RoadNetwork = {
  nodes: [
    { id: "a", x: 100, y: 500 },
    { id: "j-1", x: 500, y: 500 },
    { id: "b", x: 900, y: 500 },
    { id: "c", x: 500, y: 900 },
    { id: "d", x: 1300, y: 500 },
  ] as RoadNetwork["nodes"],
  edges: [
    { a: "a", b: "j-1", points: line([100, 500], [500, 500]) },
    { a: "j-1", b: "b", points: line([500, 500], [900, 500]) },
    { a: "j-1", b: "c", points: line([500, 500], [500, 900]) },
    { a: "b", b: "d", points: curve },
  ],
};

function distToPolyline(p: Pt, pts: Pt[]): number {
  let best = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [a, b] = [pts[k], pts[k + 1]];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}
const distToRoads = (p: Pt, net: RoadNetwork) => Math.min(...net.edges.map((e) => distToPolyline(p, e.points)));

// Game units per map px in these tests (the real fit's is ~230).
const SCALE = 200;
const toGame = (p: Pt): Pt => [p[0] * SCALE, p[1] * SCALE];
const toPaper = (x: number, y: number): Pt => [x / SCALE, y / SCALE];
/** A network in game units drawn as `net` (map px) through toGame. */
const gameOf = (net: RoadNetwork): RoadNetwork => ({
  nodes: net.nodes.map((n) => ({ ...n, x: n.x * SCALE, y: n.y * SCALE })),
  edges: net.edges.map((e) => ({ ...e, points: e.points.map((q) => toGame(q)) })),
});
/** Roads where the game's are where the paper draws them. */
const sameRoads = (net: RoadNetwork): Roads => ({ paper: net, game: gameOf(net), toPaper });
/** matchTrack for a walk given in map px, on roads the game has where the paper draws them. */
const matchPx = (t: number[], pts: Pt[], fights: { startSec: number; endSec: number }[], net: RoadNetwork) =>
  matchTrack(t, pts.map(toGame), fights, sameRoads(net));

/** One point a second along a polyline, 1 px apart. */
function walk(pts: Pt[], stepPx = 1): Pt[] {
  const out: Pt[] = [pts[0]];
  let carry = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [a, b] = [pts[k], pts[k + 1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let s = stepPx - carry;
    while (s <= len) {
      out.push([a[0] + ((b[0] - a[0]) * s) / len, a[1] + ((b[1] - a[1]) * s) / len]);
      s += stepPx;
    }
    carry = len - (s - stepPx);
  }
  return out;
}
const times = (n: number) => Array.from({ length: n }, (_, i) => i);

/** True when the line comes back within 2.5 px of an earlier point within 45 px of travel, having gone more than 4 px away. */
function hasSpur(pl: Pt[]): boolean {
  for (let i = 0; i < pl.length; i++) {
    let travel = 0;
    let far = 0;
    for (let j = i + 1; j < pl.length; j++) {
      travel += Math.hypot(pl[j][0] - pl[j - 1][0], pl[j][1] - pl[j - 1][1]);
      if (travel > 45) break;
      const d = Math.hypot(pl[j][0] - pl[i][0], pl[j][1] - pl[i][1]);
      far = Math.max(far, d);
      if (far > 4 && d < 2.5) return true;
    }
  }
  return false;
}
const longestStep = (pl: Pt[]) => Math.max(0, ...pl.slice(1).map((p, k) => Math.hypot(p[0] - pl[k][0], p[1] - pl[k][1])));

describe("matchPx", () => {
  it("draws a walk 15 px beside a curving road on the road, never going backwards", () => {
    // Offset the curve 15 px along its normal.
    const offset: Pt[] = curve.map((p, k) => {
      const a = curve[Math.max(0, k - 1)];
      const b = curve[Math.min(curve.length - 1, k + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [p[0] - ((b[1] - a[1]) / l) * 15, p[1] + ((b[0] - a[0]) / l) * 15];
    });
    const pts = walk(offset);
    const { line } = matchPx(times(pts.length), pts, [], NET);
    for (const p of line) expect(distToPolyline(p, curve)).toBeLessThan(1);
    // Progress along the road (x grows along this curve) never steps back more than 0.5 px.
    let maxX = -Infinity;
    for (const p of line) {
      expect(p[0]).toBeGreaterThan(maxX - 0.5);
      maxX = Math.max(maxX, p[0]);
    }
  });

  it("leaves a road straight away when the walk turns off it, with no stub along the road", () => {
    const pts = walk([[200, 500], [240, 500], [240, 420]]);
    const { line } = matchPx(times(pts.length), pts, [], NET);
    expect(distToRoads(line[line.length - 1], NET)).toBeGreaterThanOrEqual(60);
    for (const p of line) if (distToRoads(p, NET) < 1) expect(p[0]).toBeLessThanOrEqual(250);
  });

  it("follows an off-road loop as walked", () => {
    const circle: Pt[] = Array.from({ length: 361 }, (_, k) => [300 + 30 * Math.cos((k * Math.PI) / 180), 200 + 30 * Math.sin((k * Math.PI) / 180)]);
    const pts = walk(circle);
    const { line } = matchPx(times(pts.length), pts, [], NET);
    for (const p of line) expect(Math.abs(Math.hypot(p[0] - 300, p[1] - 200) - 30)).toBeLessThan(3);
  });

  it("holds still through a fight, so in-fight wandering draws nothing", () => {
    // Walk 30 s along the road, scribble off-road for 20 s of fighting, then walk on.
    const before = walk([[200, 500], [230, 500]]);
    const scribble: Pt[] = Array.from({ length: 20 }, (_, k) => [230 + (k % 2 ? 12 : -12), 500 + (k % 3) * 9]);
    const after = walk([[230, 500], [280, 500]]).slice(1);
    const pts = [...before, ...scribble, ...after];
    const t = times(pts.length);
    // The fight runs from the last walked point to the first point after the scribble.
    const fight = { startSec: before.length - 1, endSec: before.length + scribble.length };
    const { line, pointPx } = matchPx(t, pts, [fight], NET);
    for (let i = fight.startSec + 1; i < fight.endSec; i++) expect(pointPx[i]).toEqual(pointPx[fight.startSec]);
    for (const p of line) expect(Math.abs(p[1] - 500)).toBeLessThan(1);
  });

  it("draws no stray line on any walk: no step longer than the walk's longest step or a road segment", () => {
    const netLongest = Math.max(...NET.edges.map((e) => longestStep(e.points)));
    const circle: Pt[] = Array.from({ length: 361 }, (_, k) => [300 + 30 * Math.cos((k * Math.PI) / 180), 200 + 30 * Math.sin((k * Math.PI) / 180)]);
    const walks: Pt[][] = [
      walk([[200, 500], [240, 500], [240, 420]]),
      walk(circle),
      walk([[150, 515], [500, 515], [515, 515], [515, 700]]),
      walk([[300, 420], [300, 500], [700, 500], [700, 560]], 2),
    ];
    for (const pts of walks) {
      const { line } = matchPx(times(pts.length), pts, [], NET);
      expect(longestStep(line)).toBeLessThanOrEqual(Math.max(longestStep(pts), netLongest) + 1);
    }
  });

  it("never draws a short excursion off the road on the road's other side", () => {
    // On the road, one sample 60 px below it, then on the road again.
    const pts: Pt[] = [...walk([[150, 500], [300, 500]]), [301, 560], ...walk([[302, 500], [450, 500]])];
    const { line } = matchPx(times(pts.length), pts, [], NET);
    for (const p of line) expect(p[1]).toBeGreaterThan(497);
  });

  it("gives one drawn position per input point", () => {
    const pts = walk([[200, 500], [260, 500]]);
    expect(matchPx(times(pts.length), pts, [], NET).pointPx).toHaveLength(pts.length);
  });

  it("matches a 30,000-point walk in under 2 s", () => {
    const there = walk([[100, 500], [900, 500]], 0.2);
    const pts = Array.from({ length: 30000 }, (_, i) => there[i % there.length]);
    const t0 = performance.now();
    matchPx(times(pts.length), pts, [], NET);
    const ms = performance.now() - t0;
    console.log(`30,000 points: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(2000);
  });
});

describe("matchTrack with the game's roads", () => {
  // The paper draws a–j–b along y = 500; the game has that road 35 px further south (beyond the
  // fit's reach, as a paper road can be in places) and its road from j down to c straight, which
  // one paper drawing has straight too and another 50 px to the east, with a loop part way down.
  const game: RoadNetwork = gameOf({
    nodes: NET.nodes.map((n) => (n.id === "c" ? n : { ...n, y: n.y + (n.id === "d" ? 0 : 35) })),
    edges: [
      { a: "a", b: "j-1", points: line([100, 535], [500, 535]) },
      { a: "j-1", b: "b", points: line([500, 535], [900, 535]) },
      { a: "j-1", b: "c", points: line([500, 535], [500, 900]) },
      { a: "b", b: "d", points: [[900, 535], ...curve.slice(1)] },
    ],
  });
  const roads: Roads = { paper: NET, game, toPaper };
  const looped: Pt[] = [[500, 500], [550, 520], [550, 640], [590, 640], [590, 700], [550, 700], [550, 880], [500, 900]];
  const paper: RoadNetwork = { ...NET, edges: NET.edges.map((e) => (e.b === "c" ? { ...e, points: looped } : e)) };

  it("draws a walk along the game's road on the paper's, even where the paper draws it 35 px away", () => {
    const pts = walk([[150, 535], [850, 535]]).map(toGame);
    const { line } = matchTrack(times(pts.length), pts, [], roads);
    for (const p of line) expect(Math.abs(p[1] - 500)).toBeLessThan(1);
    expect(line[0][0]).toBeCloseTo(150, 0);
    expect(line.at(-1)![0]).toBeCloseTo(850, 0);
  });

  it("puts a place along a road where the paper's drawing of it matches, not by its share of the length", () => {
    // (500, 800) on the game's j–c is beside (550, 800) on the paper's; its share of the length
    // would put it at (550, 784), the paper's loop being longer than the game has.
    const pts = walk([[500, 540], [500, 800]]).map(toGame);
    const { line } = matchTrack(times(pts.length), pts, [], { paper, game, toPaper });
    const end = line.at(-1)!;
    expect(Math.hypot(end[0] - 550, end[1] - 800)).toBeLessThan(5);
    // On the roads, but for the loop's square corners, which the drawing rounds.
    for (const p of line) expect(distToRoads(p, paper)).toBeLessThan(3);
  });

  it("keeps to a switchback's own leg when the runner strays toward the other", () => {
    // The game's road a–z doubles back on itself 12 px (2400 units) apart; the paper draws it
    // straight, far from both legs. Every 20th point strays 6.5 px toward the other leg.
    const hairpin: Pt[] = [...line([100, 300], [700, 300]), ...line([700, 312], [100, 312])];
    const roadsZ: Roads = {
      paper: { nodes: [{ id: "a", x: 100, y: 100 }, { id: "z", x: 700, y: 100 }], edges: [{ a: "a", b: "z", points: line([100, 100], [700, 100]) }] },
      game: gameOf({ nodes: [{ id: "a", x: 100, y: 300 }, { id: "z", x: 100, y: 312 }], edges: [{ a: "a", b: "z", points: hairpin }] }),
      toPaper,
    };
    const pts = walk([[150, 300], [650, 300]]).map((p, i): Pt => (i % 20 === 10 ? [p[0], p[1] + 6.5] : p)).map(toGame);
    const { line: drawn } = matchTrack(times(pts.length), pts, [], roadsZ);
    for (const p of drawn) expect(Math.abs(p[1] - 100)).toBeLessThan(1);
  });

  it("refuses a game network whose edges aren't the paper's", () => {
    const pts = walk([[150, 535], [250, 535]]).map(toGame);
    expect(() => matchTrack(times(pts.length), pts, [], { paper: NET, game: { ...game, edges: game.edges.slice(1) }, toPaper })).toThrow();
  });
});

describe("the 2026-12-08 run", () => {
  const u: TrackedRunUpload = {
    ...(sample as unknown as TrackedRunUpload),
    track: run1208.track as TrackedRunUpload["track"],
    fights: run1208.fights as UploadFight[],
  };
  const info = deriveTrackedInfo(u);
  const pieces = u.track;
  const matched = pieces.map((p) => matchPiece(p, u.fights));
  const maxRoadSegment = Math.max(...ROAD_NETWORK.edges.map((e) => longestStep(e.points)));

  it("draws no spur", () => {
    for (const m of matched) expect(hasSpur(m.line)).toBe(false);
    for (const piece of info.pathPx) expect(hasSpur(piece)).toBe(false);
  });

  it("draws no stray line: no step longer than the walk's longest step or a road segment", () => {
    pieces.forEach((piece: TrackPoint[], k) => {
      const px = piece.map((p) => gameToMap(p[1], p[2]));
      expect(longestStep(matched[k].line)).toBeLessThanOrEqual(Math.max(longestStep(px), maxRoadSegment) + 1);
    });
  });

  it("draws one unbroken line once on the map: the track's short gaps don't split it", () => {
    const length = (l: Pt[]) => l.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - l[k][0], p[1] - l[k][1]), 0);
    expect(info.pathPx.filter((l) => length(l) > 1)).toHaveLength(1);
  });

  it("puts every fight marker on the drawn line", () => {
    for (const f of info.fights) {
      if (!f.px) continue;
      expect(Math.min(...info.pathPx.map((p) => distToPolyline(f.px!, p)))).toBeLessThanOrEqual(3);
    }
  });

  it("keeps to the roads for at least 70% of its length", () => {
    let on = 0;
    let all = 0;
    for (const piece of info.pathPx) {
      for (let k = 1; k < piece.length; k++) {
        const len = Math.hypot(piece[k][0] - piece[k - 1][0], piece[k][1] - piece[k - 1][1]);
        const mid: Pt = [(piece[k][0] + piece[k - 1][0]) / 2, (piece[k][1] + piece[k - 1][1]) / 2];
        all += len;
        if (distToRoads(mid, ROAD_NETWORK) <= 2) on += len;
      }
    }
    expect(on / all).toBeGreaterThanOrEqual(0.7);
  });
});
