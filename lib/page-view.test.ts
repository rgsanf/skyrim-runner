import { describe, expect, it } from "vitest";
import { appendStop, fightLabel, fightLine, focusFor, highlightFor, mapRunsFor, trackedListLabel } from "./page-view";
import { ROAD_NETWORK, ROAD_NETWORK_GAME } from "./road-network";
import { routeForStops } from "./routing";
import type { Run } from "./types";

const run = (id: string, stops: string[]): Run => ({
  id,
  date: "2026-12-01",
  stops,
  durationSec: 1800,
  distanceMi: 3,
  color: "#9b1c1c",
  createdAt: "2026-12-01T12:00:00.000Z",
});

// Newest first, as the API returns them. r3's stop no longer exists, so it has no route.
const r1 = run("r1", ["whiterun", "riverwood"]);
const r2 = run("r2", ["whiterun", "windhelm"]);
const r3 = run("r3", ["whiterun", "high-hrothgar"]);
const runs = [r1, r2, r3];
const none = new Set<string>();

const pieces: [number, number][][] = [
  [
    [10, 10],
    [20, 20],
  ],
  [
    [30, 30],
    [40, 40],
  ],
];
const tracked = (id: string, over: Partial<NonNullable<Run["tracked"]>> = {}): Run => ({
  ...run(id, []),
  kind: "tracked",
  tracked: {
    startedAt: "2026-12-01T12:00:00Z",
    endedAt: "2026-12-01T12:30:00Z",
    climbFt: 0,
    skyrimClimbFt: 0,
    storyMi: 3,
    pathPx: pieces,
    fights: [
      { startSec: 10, endSec: 112, px: [10, 12], kills: 2, hits: 9 },
      { startSec: 200, endSec: 205, px: null, kills: 4, hits: 4 },
      { startSec: 300, endSec: 305, px: [30, 32], kills: 1, hits: 1 },
    ],
    fightSec: 0,
    kills: 0,
    hits: 0,
    ...over,
  },
});

describe("appendStop", () => {
  it("appends a place", () => {
    expect(appendStop([], "whiterun")).toEqual(["whiterun"]);
    expect(appendStop(["whiterun"], "riverwood")).toEqual(["whiterun", "riverwood"]);
  });

  it("ignores a click on the current last stop", () => {
    expect(appendStop(["whiterun", "riverwood"], "riverwood")).toEqual(["whiterun", "riverwood"]);
  });

  it("allows returning to an earlier stop", () => {
    expect(appendStop(["whiterun", "riverwood"], "whiterun")).toEqual(["whiterun", "riverwood", "whiterun"]);
  });
});

describe("mapRunsFor", () => {
  const emphases = (m: ReturnType<typeof mapRunsFor>) => m.map((r) => [r.id, r.emphasis]);

  it("draws visible runs with routes; the newest run is emphasized", () => {
    const m = mapRunsFor(runs, { hiddenIds: none, selectedRunId: null });
    expect(emphases(m)).toEqual([
      ["r1", "newest"],
      ["r2", "normal"],
    ]);
    expect(m[0].color).toBe("#9b1c1c");
    expect(m[0].lines).toHaveLength(1);
    expect(m[0].fights).toEqual([]);
  });

  it("manual run maps to one line", () => {
    const m = mapRunsFor([r1], { hiddenIds: none, selectedRunId: null });
    expect(m[0].lines).toEqual([routeForStops(ROAD_NETWORK, r1.stops)!.points]);
    expect(m[0].fights).toEqual([]);
  });

  it("tracked run maps to its pieces and fight markers", () => {
    const m = mapRunsFor([tracked("t1")], { hiddenIds: none, selectedRunId: null });
    expect(m[0].lines).toEqual(pieces);
    expect(m[0].fights).toEqual([
      { px: [10, 12], label: "Fight · 1:42 · 2 kills · 9 hits" },
      { px: [30, 32], label: "Fight · 0:05 · 1 kill · 1 hit" },
    ]);
  });

  it("tracked run carries its game path and fight positions when it has them", () => {
    const game: [number, number][][] = [
      [
        [1000, 2000],
        [1100, 2100],
      ],
    ];
    const t = tracked("t1", {
      pathGame: game,
      fights: [{ startSec: 10, endSec: 112, px: [10, 12], game: [1050, 2050], kills: 2, hits: 9 }],
    });
    const m = mapRunsFor([t], { hiddenIds: none, selectedRunId: null });
    expect(m[0].gameLines).toEqual(game);
    expect(m[0].fights).toEqual([{ px: [10, 12], game: [1050, 2050], label: "Fight · 1:42 · 2 kills · 9 hits" }]);
    expect(mapRunsFor([tracked("t2")], { hiddenIds: none, selectedRunId: null })[0]).not.toHaveProperty("gameLines");
  });

  it("logged run is drawn along its route on the paper's roads, and on the game's", () => {
    const route = routeForStops(ROAD_NETWORK, r1.stops, ROAD_NETWORK_GAME)!;
    const m = mapRunsFor([r1], { hiddenIds: none, selectedRunId: null })[0];
    expect(m.lines).toEqual([route.points]);
    expect(m.gameLines).toEqual([route.gamePoints]);
  });

  it("off-map fights are left out", () => {
    const m = mapRunsFor([tracked("t1")], { hiddenIds: none, selectedRunId: null });
    expect(m[0].fights).toEqual([
      { px: [10, 12], label: "Fight · 1:42 · 2 kills · 9 hits" },
      { px: [30, 32], label: "Fight · 0:05 · 1 kill · 1 hit" },
    ]);
  });

  it("does not draw a tracked run with no lines and no on-map fights", () => {
    const empty = tracked("t2", { pathPx: [], fights: [] });
    expect(mapRunsFor([empty], { hiddenIds: none, selectedRunId: null })).toEqual([]);
  });

  it("emphasis rules unchanged for mixed runs", () => {
    const mixed = [tracked("t1"), r1, tracked("t3")];
    expect(emphases(mapRunsFor(mixed, { hiddenIds: none, selectedRunId: null }))).toEqual([
      ["t1", "newest"],
      ["r1", "normal"],
      ["t3", "normal"],
    ]);
    expect(emphases(mapRunsFor(mixed, { hiddenIds: none, selectedRunId: "r1" }))).toEqual([
      ["t1", "dim"],
      ["r1", "selected"],
      ["t3", "dim"],
    ]);
    expect(emphases(mapRunsFor(mixed, { hiddenIds: none, selectedRunId: null, formOpen: true, editingRunId: "t3" }))).toEqual([
      ["t1", "dim"],
      ["r1", "dim"],
    ]);
  });

  it("skips hidden runs", () => {
    expect(emphases(mapRunsFor(runs, { hiddenIds: new Set(["r2"]), selectedRunId: null }))).toEqual([["r1", "newest"]]);
  });

  it("does not promote an older run to newest when the newest is hidden", () => {
    expect(emphases(mapRunsFor(runs, { hiddenIds: new Set(["r1"]), selectedRunId: null }))).toEqual([["r2", "normal"]]);
  });

  it("selecting a run dims the rest", () => {
    expect(emphases(mapRunsFor(runs, { hiddenIds: none, selectedRunId: "r2" }))).toEqual([
      ["r1", "dim"],
      ["r2", "selected"],
    ]);
  });

  it("with the form open, dims every run and leaves out the one being edited", () => {
    expect(emphases(mapRunsFor(runs, { hiddenIds: none, selectedRunId: null, formOpen: true, editingRunId: "r1" }))).toEqual([
      ["r2", "dim"],
    ]);
  });
});

describe("highlightFor", () => {
  it("lights the form's stops while the form is open", () => {
    expect(highlightFor(runs, none, ["falkreath", "helgen"])).toEqual(["falkreath", "helgen"]);
  });

  it("otherwise lights every stop of the visible runs, once each", () => {
    expect(highlightFor(runs, new Set(["r3"]), null).sort()).toEqual(["riverwood", "whiterun", "windhelm"]);
  });
});

describe("fightLabel", () => {
  const f = (startSec: number, endSec: number, kills: number, hits: number) => ({ startSec, endSec, kills, hits });
  it("formats duration, kills and hits", () => {
    expect(fightLabel(f(10, 112, 2, 9))).toBe("Fight · 1:42 · 2 kills · 9 hits");
  });
  it("uses singular and zero forms", () => {
    expect(fightLabel(f(0, 5, 1, 1))).toBe("Fight · 0:05 · 1 kill · 1 hit");
    expect(fightLabel(f(0, 5, 0, 0))).toBe("Fight · 0:05 · 0 kills · 0 hits");
  });
  it("uses h:mm:ss at an hour or more", () => {
    expect(fightLabel(f(0, 3725, 3, 3))).toBe("Fight · 1:02:05 · 3 kills · 3 hits");
  });
});

describe("trackedListLabel", () => {
  it("names the towns passed", () => {
    expect(trackedListLabel({ ...tracked("t1"), stops: ["whiterun", "riverwood"] })).toBe("Whiterun → Riverwood");
  });
  it("says Wilderness for an on-map path with no towns", () => {
    expect(trackedListLabel(tracked("t1"))).toBe("Wilderness");
  });
  it("says Off the map when there is no path", () => {
    expect(trackedListLabel({ ...tracked("t1", { pathPx: [] }), stops: ["whiterun"] })).toBe("Off the map");
  });
});

describe("fightLine", () => {
  it("names the foes instead of a kill count when it has them", () => {
    expect(fightLine({ startSec: 207, endSec: 212, px: [1, 2], kills: 1, hits: 2, foes: [{ name: "Wolf", n: 1 }] })).toBe(
      "At 3:27 · 0:05 · 1 Wolf · 2 hits",
    );
    expect(fightLabel({ startSec: 0, endSec: 5, kills: 3, hits: 4, foes: [{ name: "Wolf", n: 2 }] })).toBe(
      "Fight · 0:05 · 2 Wolves · 1 unnamed · 4 hits",
    );
  });

  it("shows when it started, how long, kills and hits", () => {
    expect(fightLine({ startSec: 600, endSec: 702, px: [1, 2], kills: 2, hits: 9 })).toBe("At 10:00 · 1:42 · 2 kills · 9 hits");
  });
  it("marks an off-map fight", () => {
    expect(fightLine({ startSec: 3725, endSec: 3730, px: null, kills: 1, hits: 1 })).toBe(
      "At 1:02:05 · 0:05 · 1 kill · 1 hit · off the map",
    );
  });
});

describe("focusFor", () => {
  it("is null with no selection or an unknown run", () => {
    expect(focusFor([r1], null)).toBeNull();
    expect(focusFor([r1], "nope")).toBeNull();
  });
  it("gives a manual run's route points, on the paper's roads and the game's", () => {
    const route = routeForStops(ROAD_NETWORK, r1.stops, ROAD_NETWORK_GAME)!;
    expect(focusFor([r1], "r1")).toEqual({ px: route.points, game: route.gamePoints });
  });
  it("gives a tracked run's flattened path, and its game path when it has one", () => {
    expect(focusFor([tracked("t1")], "t1")).toEqual({ px: pieces.flat() });
    const game: [number, number][][] = [
      [
        [1000, 2000],
        [1100, 2100],
      ],
    ];
    expect(focusFor([tracked("t1", { pathGame: game })], "t1")).toEqual({ px: pieces.flat(), game: game.flat() });
  });
  it("is null with fewer than 2 points", () => {
    expect(focusFor([tracked("t2", { pathPx: [[[1, 1]]] })], "t2")).toBeNull();
    expect(focusFor([r3], "r3")).toBeNull();
  });
});
