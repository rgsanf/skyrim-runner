import { describe, expect, it } from "vitest";
import type { Run } from "./types";
import type { TrackedInfo } from "./tracked-types";
import { ROAD_NETWORK } from "./road-network";
import { routeForStops } from "./routing";
import { skyrimMiles } from "./skyrim-miles";
import { summarize, weeklyMiles } from "./stats";

let n = 0;
function run(over: Partial<Run>): Run {
  n += 1;
  return {
    id: `r${n}`,
    date: "2026-12-01",
    stops: ["whiterun", "riverwood"],
    durationSec: 1800,
    distanceMi: 3,
    color: "#9b1c1c",
    createdAt: "2026-12-01T12:00:00.000Z",
    ...over,
  };
}

describe("summarize", () => {
  it("totals runs, distance and time, and works out pace", () => {
    const s = summarize([
      run({ distanceMi: 3, durationSec: 1800, stops: ["whiterun", "riverwood"] }),
      run({ distanceMi: 2, durationSec: 1200, stops: ["whiterun", "windhelm"] }),
    ]);
    expect(s).toMatchObject({ runs: 2, distanceMi: 5, durationSec: 3000, paceSecPerMi: 600, holdsVisited: 2 });
    expect(s.skyrimMi).toBeGreaterThan(0);
  });

  it("counts capitals passed through on the way, not just stops", () => {
    // Dragon Bridge (a town) -> Dawnstar runs along the road past Morthal
    const s = summarize([run({ stops: ["dragon-bridge", "dawnstar"] })]);
    expect(s.holdsVisited).toBe(2);
  });

  it("has no pace with no runs", () => {
    expect(summarize([])).toMatchObject({ runs: 0, distanceMi: 0, paceSecPerMi: null, skyrimMi: 0, holdsVisited: 0 });
  });

  it("still counts a run whose stop no longer exists", () => {
    const s = summarize([run({ stops: ["whiterun", "gone-place"], distanceMi: 4 })]);
    expect(s.runs).toBe(1);
    expect(s.distanceMi).toBe(4);
  });

  const tracked = (over: Partial<TrackedInfo>): TrackedInfo => ({
    startedAt: "2026-12-01T12:00:00Z",
    endedAt: "2026-12-01T12:30:00Z",
    climbFt: 0,
    skyrimClimbFt: 0,
    inGameMi: 0,
    storyMi: 0,
    pathPx: [],
    fights: [],
    fightSec: 0,
    kills: 0,
    hits: 0,
    ...over,
  });
  const fight = { startSec: 0, endSec: 100, px: null, kills: 1, hits: 2 };

  it("mixes manual and tracked runs", () => {
    const manual = run({ distanceMi: 3, durationSec: 1800, stops: ["whiterun", "riverwood"] });
    const route = routeForStops(ROAD_NETWORK, manual.stops)!;
    const t = run({
      kind: "tracked",
      distanceMi: 2,
      durationSec: 1200,
      stops: ["dragon-bridge", "solitude"],
      tracked: tracked({ storyMi: 12, inGameMi: 0.6, fights: [fight, fight], fightSec: 300, kills: 3 }),
    });
    const s = summarize([manual, t]);
    expect(s.distanceMi).toBe(5);
    expect(s.durationSec).toBe(3000);
    expect(s.skyrimMi).toBeCloseTo(skyrimMiles(route.lengthPx) + 12, 6);
    expect(s.inGameMi).toBeCloseTo(0.6, 6);
    expect(s.holdsVisited).toBe(2);
    expect(s.fights).toBe(2);
    expect(s.fightSec).toBe(300);
    expect(s.kills).toBe(3);
  });

  it("an off-map tracked run counts distance only", () => {
    const s = summarize([run({ kind: "tracked", stops: [], distanceMi: 2.5, durationSec: 900, tracked: tracked({}) })]);
    expect(s).toMatchObject({ distanceMi: 2.5, durationSec: 900, skyrimMi: 0, inGameMi: 0, holdsVisited: 0, fights: 0, fightSec: 0, kills: 0 });
  });
});

describe("weeklyMiles", () => {
  it("buckets miles into Monday-start weeks by calendar day, oldest first", () => {
    const w = weeklyMiles(
      [run({ date: "2026-11-30", distanceMi: 4 }), run({ date: "2026-12-06", distanceMi: 1 }), run({ date: "2026-11-29", distanceMi: 2 })],
      new Date(2026, 11, 6), // Sunday Dec 6
    );
    expect(w).toHaveLength(8);
    expect(w.at(-1)).toEqual({ weekStart: "2026-11-30", miles: 5 }); // Mon Nov 30 – Sun Dec 6
    expect(w.at(-2)).toEqual({ weekStart: "2026-11-23", miles: 2 });
    expect(w[0].weekStart).toBe("2026-10-12");
  });

  it("ignores runs older than the window", () => {
    const w = weeklyMiles([run({ date: "2025-01-01", distanceMi: 9 })], new Date(2026, 11, 6));
    expect(w.reduce((t, x) => t + x.miles, 0)).toBe(0);
  });
});
