import { describe, expect, it } from "vitest";
import fixture from "../fixtures/tracked-run.sample.json";
import { gameToMap } from "./game-map";
import { PLACE_BY_ID } from "./places";
import {
  deriveTrackedInfo,
  heightProfile,
  SEA_LEVEL_Z,
  simplify,
  skyrimClimbFt,
  snapToRoads,
  townsPassed,
} from "./track";
import type { TrackedRunUpload, TrackPoint } from "./tracked-types";
import type { RoadNetwork } from "./types";

const net: RoadNetwork = {
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 100, y: 0 },
  ],
  edges: [{ a: "a", b: "b", points: [[0, 0], [100, 0]] }],
};

const upload = (over: Partial<TrackedRunUpload>): TrackedRunUpload => ({ ...(fixture as unknown as TrackedRunUpload), ...over });

describe("snapToRoads", () => {
  const near = (out: [number, number][], ref: [number, number][]) =>
    out.forEach((p, i) => expect(Math.hypot(p[0] - ref[i][0], p[1] - ref[i][1])).toBeLessThan(0.01));

  it("snaps a stretch that follows a road", () => {
    const piece: [number, number][] = [10, 20, 30, 40, 50].map((x) => [x, 4]);
    const out = snapToRoads(piece, net);
    near(out, piece.map((p) => [p[0], 0]));
  });

  it("snaps a stretch that follows a road 20 px away", () => {
    const piece: [number, number][] = [10, 20, 30, 40, 50].map((x) => [x, 20]);
    near(snapToRoads(piece, net), piece.map((p) => [p[0], 0]));
  });

  it("does not snap a parallel path 40 px away", () => {
    const piece: [number, number][] = [10, 20, 30, 40, 50].map((x) => [x, 40]);
    near(snapToRoads(piece, net), piece);
  });

  it("does not snap a road crossing", () => {
    const piece: [number, number][] = [-20, -10, -5, 0, 5, 10, 20].map((y) => [50, y]);
    near(snapToRoads(piece, net), piece);
  });

  it("does not snap a 45 degree crossing", () => {
    const piece: [number, number][] = [-20, -10, -5, 0, 5, 10, 20].map((t) => [50 + t, t]);
    near(snapToRoads(piece, net), piece);
  });

  it("snaps straight through a junction onto both edges", () => {
    const j: RoadNetwork = {
      nodes: [],
      edges: [
        { a: "a", b: "m", points: [[0, 0], [100, 0]] },
        { a: "m", b: "c", points: [[100, 0], [200, 0]] },
      ],
    };
    const piece: [number, number][] = Array.from({ length: 41 }, (_, i) => [i * 5, 15]);
    near(snapToRoads(piece, j), piece.map((p) => [p[0], 0]));
  });

  it("snaps a road-following path with stationary points", () => {
    const piece: [number, number][] = [10, 20, 30, 40, 40, 40, 40, 50, 60, 70].map((x) => [x, 12]);
    near(snapToRoads(piece, net), piece.map((p) => [p[0], 0]));
  });

  it("fills a short direction wobble between snapped stretches", () => {
    const piece: [number, number][] = [
      [0, 10], [20, 10], [40, 10], [42, 18], [48, 18], [70, 10], [85, 10], [100, 10],
    ];
    const out = snapToRoads(piece, net);
    out.forEach((p) => expect(Math.abs(p[1])).toBeLessThan(0.01));
  });

  it("one run sticks to one road", () => {
    const two: RoadNetwork = {
      nodes: [],
      edges: [
        { a: "a", b: "b", points: [[0, 0], [100, 0]] },
        { a: "c", b: "d", points: [[0, 12], [100, 12]] },
      ],
    };
    const piece: [number, number][] = [10, 20, 30, 40, 50, 60].map((x, i) => [x, i % 2 ? 7 : 5]);
    const out = snapToRoads(piece, two);
    const ys = new Set(out.map((p) => Math.round(p[1])));
    expect(ys.size).toBe(1);
    expect([0, 12]).toContain([...ys][0]);
  });
});

describe("simplify", () => {
  it("keeps ends and drops collinear points", () => {
    expect(simplify([[0, 0], [1, 0], [2, 0], [3, 0]])).toEqual([[0, 0], [3, 0]]);
    expect(simplify([[0, 0], [5, 5], [10, 0]])).toEqual([[0, 0], [5, 5], [10, 0]]);
  });
});

describe("townsPassed", () => {
  it("lists towns in order without repeats", () => {
    const at = (id: string): [number, number] => [PLACE_BY_ID[id].x, PLACE_BY_ID[id].y];
    const r = at("riverwood");
    const w = at("whiterun");
    expect(townsPassed([[r, w, [w[0] + 1, w[1]]]])).toEqual(["riverwood", "whiterun"]);
    expect(townsPassed([])).toEqual([]);
  });
});

describe("game-unit metrics", () => {
  it("skyrimClimbFt ignores descent", () => {
    const pts: TrackPoint[] = [];
    for (let i = 0; i <= 400; i++) pts.push([i, i * 10, 0, i * 5.3325]);
    for (let i = 1; i <= 400; i++) pts.push([400 + i, 4000 + i * 10, 0, (400 - i) * 5.3325]);
    expect(Math.abs(skyrimClimbFt([pts]) - 100)).toBeLessThan(2);
  });

  it("heightProfile is capped and in feet above sea level", () => {
    const pts: TrackPoint[] = Array.from({ length: 1000 }, (_, i) => [i, i, 0, SEA_LEVEL_Z + 2133.3]);
    const hp = heightProfile([pts], 300);
    expect(hp.length).toBeLessThanOrEqual(300);
    expect(hp[0].ft).toBeCloseTo(100, 0);
  });

  it("heightProfile is zero at Tamriel's water height (-14000) and not negative above it", () => {
    expect(SEA_LEVEL_Z).toBe(-14000);
    const hp = heightProfile([[[0, 0, 0, -14000], [1, 0, 0, -14000 + 21.333 * 50]]]);
    expect(hp[0].ft).toBeCloseTo(0, 5);
    expect(hp[1].ft).toBeCloseTo(50, 3);
    expect(Math.min(...heightProfile((fixture as unknown as TrackedRunUpload).track).map((p) => p.ft))).toBeGreaterThan(0);
  });
});

describe("deriveTrackedInfo", () => {
  it("off-map run derives empty path and no towns", () => {
    const info = deriveTrackedInfo(upload({ track: [], fights: [] }));
    expect(info.pathPx).toEqual([]);
    expect(info).not.toHaveProperty("inGameMi");
    expect(info.storyMi).toBe(0);
    expect(townsPassed(info.pathPx)).toEqual([]);
  });

  it("fight off the map has no marker", () => {
    const f = { startSec: 10, endSec: 25, x: 0, y: 0, z: 0, onMap: false, kills: 2, hits: 5 };
    const g = { ...f, startSec: 30, endSec: 40, onMap: true, kills: 1, hits: 1 };
    const info = deriveTrackedInfo(upload({ fights: [f, g] }));
    expect(info.fights[0].px).toBeNull();
    expect(info.fights[1].px).not.toBeNull();
    expect(info.fightSec).toBe(25);
    expect(info.kills).toBe(3);
    expect(info.hits).toBe(6);
  });

  it("counts only fights with a kill, and keeps their foes", () => {
    const base = { x: 20329, y: -17991, z: -3615, onMap: true };
    const fights = [
      { ...base, startSec: 10, endSec: 20, kills: 0, hits: 0 },
      { ...base, startSec: 30, endSec: 42, kills: 2, hits: 5, foes: [{ name: "Wolf", n: 2 }] },
      { ...base, startSec: 50, endSec: 90, kills: 0, hits: 3 },
    ];
    const info = deriveTrackedInfo(upload({ fights }));
    expect(info.fights).toHaveLength(1);
    expect(info.fights[0]).toMatchObject({ startSec: 30, endSec: 42, kills: 2, hits: 5, foes: [{ name: "Wolf", n: 2 }] });
    expect(info.fightSec).toBe(12);
    expect(info.kills).toBe(2);
    expect(info.hits).toBe(5);
  });

  it("an old helper's fights without foes still derive", () => {
    const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
    expect(info.fights).toHaveLength(1);
    expect(info.fights[0]).not.toHaveProperty("foes");
  });

  it("puts a fight marker on the drawn path", () => {
    const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
    const px = info.fights[0].px!;
    let best = Infinity;
    for (const piece of info.pathPx) {
      for (let k = 0; k + 1 < piece.length; k++) {
        const [a, b] = [piece[k], piece[k + 1]];
        const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px[0] - a[0]) * (b[0] - a[0]) + (px[1] - a[1]) * (b[1] - a[1])) / len2));
        best = Math.min(best, Math.hypot(px[0] - (a[0] + t * (b[0] - a[0])), px[1] - (a[1] + t * (b[1] - a[1]))));
      }
    }
    expect(best).toBeLessThan(0.5);
  });

  it("falls back to the raw position when no track point is within 5 s of the fight", () => {
    const f = { startSec: 400, endSec: 410, x: 20329, y: -17991, z: 0, onMap: true, kills: 1, hits: 0 };
    const info = deriveTrackedInfo(upload({ track: [[[0, 19855, -7422, 0], [2, 19874, -7516, 0]]], fights: [f] }));
    expect(info.fights[0].px).toEqual(gameToMap(20329, -17991));
  });

  it("derives a path from the sample upload", () => {
    const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
    expect(info.pathPx.length).toBeGreaterThan(0);
    expect(info.storyMi).toBeGreaterThan(0);
    expect(info.climbFt).toBe((fixture as unknown as TrackedRunUpload).climbFt);
  });
});
