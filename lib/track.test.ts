import { describe, expect, it } from "vitest";
import fixture from "../fixtures/tracked-run.sample.json";
import { PLACE_BY_ID } from "./places";
import {
  deriveTrackedInfo,
  heightProfile,
  inGameMiles,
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

const upload = (over: Partial<TrackedRunUpload>): TrackedRunUpload => ({ ...(fixture as TrackedRunUpload), ...over });

describe("snapToRoads", () => {
  it("snaps a stretch that follows a road", () => {
    const piece: [number, number][] = [10, 20, 30, 40, 50].map((x) => [x, 4]);
    const out = snapToRoads(piece, net);
    out.forEach((p, i) => {
      expect(Math.abs(p[0] - piece[i][0])).toBeLessThan(0.01);
      expect(Math.abs(p[1])).toBeLessThan(0.01);
    });
  });

  it("does not snap a road crossing", () => {
    const piece: [number, number][] = [-20, -10, -5, 0, 5, 10, 20].map((y) => [50, y]);
    const out = snapToRoads(piece, net);
    out.forEach((p, i) => {
      expect(Math.hypot(p[0] - piece[i][0], p[1] - piece[i][1])).toBeLessThan(0.01);
    });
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
  it("inGameMiles of 112,640 units in x is 1.0", () => {
    const t: TrackPoint[][] = [[[0, 0, 0, 0], [10, 112640, 0, 0]]];
    expect(inGameMiles(t)).toBeCloseTo(1, 9);
  });

  it("skyrimClimbFt ignores descent", () => {
    const pts: TrackPoint[] = [];
    for (let i = 0; i <= 400; i++) pts.push([i, i * 10, 0, i * 5.3325]);
    for (let i = 1; i <= 400; i++) pts.push([400 + i, 4000 + i * 10, 0, (400 - i) * 5.3325]);
    expect(Math.abs(skyrimClimbFt([pts]) - 100)).toBeLessThan(2);
  });

  it("heightProfile is capped and in feet", () => {
    const pts: TrackPoint[] = Array.from({ length: 1000 }, (_, i) => [i, i, 0, 2133.3]);
    const hp = heightProfile([pts], 300);
    expect(hp.length).toBeLessThanOrEqual(300);
    expect(hp[0].ft).toBeCloseTo(100, 0);
  });
});

describe("deriveTrackedInfo", () => {
  it("off-map run derives empty path and no towns", () => {
    const info = deriveTrackedInfo(upload({ track: [], fights: [] }));
    expect(info.pathPx).toEqual([]);
    expect(info.inGameMi).toBe(0);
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

  it("derives a path from the sample upload", () => {
    const info = deriveTrackedInfo(fixture as TrackedRunUpload);
    expect(info.pathPx.length).toBeGreaterThan(0);
    expect(info.storyMi).toBeGreaterThan(0);
    expect(info.climbFt).toBe((fixture as TrackedRunUpload).climbFt);
  });
});
