import { describe, expect, it } from "vitest";
import fixture from "../fixtures/tracked-run.sample.json";
import { PLACE_MARKERS } from "./game-map";
import {
  deriveTrackedInfo,
  heightProfile,
  SEA_LEVEL_Z,
  simplify,
  skyrimClimbFt,
  townsPassed,
} from "./track";
import type { TrackedRunUpload, TrackPoint } from "./tracked-types";

const upload = (over: Partial<TrackedRunUpload>): TrackedRunUpload => ({ ...(fixture as unknown as TrackedRunUpload), ...over });

describe("simplify", () => {
  it("keeps ends and drops collinear points", () => {
    expect(simplify([[0, 0], [1, 0], [2, 0], [3, 0]])).toEqual([[0, 0], [3, 0]]);
    expect(simplify([[0, 0], [5, 5], [10, 0]])).toEqual([[0, 0], [5, 5], [10, 0]]);
  });
});

describe("townsPassed", () => {
  it("lists towns a path in game units passes, in order without repeats", () => {
    const r = PLACE_MARKERS.riverwood;
    const w = PLACE_MARKERS.whiterun;
    expect(townsPassed([[r, w, [w[0] + 100, w[1]]]])).toEqual(["riverwood", "whiterun"]);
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
    expect(info.pathGame).toEqual([]);
    expect(info).not.toHaveProperty("inGameMi");
    expect(info).not.toHaveProperty("pathPx");
    expect(info.storyMi).toBe(0);
    expect(townsPassed(info.pathGame!)).toEqual([]);
  });

  // Treadmill readings every 5 s, from belt speeds in mph.
  const belt = (speedMph: number[]) => ({ stepSec: 5, speedMph, inclinePct: speedMph.map(() => 0) });

  it("fight off the map has no marker", () => {
    const f = { startSec: 10, endSec: 25, x: 0, y: 0, z: 0, onMap: false, kills: 2, hits: 5 };
    const g = { ...f, startSec: 30, endSec: 40, onMap: true, kills: 1, hits: 1 };
    // East from x = 20000, 100 game units a second; belt stopped 10–25 and 30–40: two fights.
    const track: TrackPoint[][] = [Array.from({ length: 61 }, (_, t): TrackPoint => [t, 20000 + 100 * t, -18000, 0])];
    const info = deriveTrackedInfo(upload({ fights: [f, g], track, series: belt([3, 3, 0, 0, 0, 3, 0, 0, ...Array(112).fill(5)]) }));
    expect(info.fights[0].game).toBeNull();
    expect(info.fights[1].game).toEqual([23500, -18000]); // halfway along 30–40 s
    expect(info.fights[1]).not.toHaveProperty("px");
    expect(info.fightStopSec).toBe(25);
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
    // Belt stopped 10–20, 30–45 and 50–90.
    const series = belt([3, 3, 0, 0, 3, 3, 0, 0, 0, 3, ...Array(8).fill(0), ...Array(102).fill(5)]);
    const info = deriveTrackedInfo(upload({ fights, series }));
    expect(info.fights).toHaveLength(1);
    expect(info.fights[0]).toMatchObject({ startSec: 30, endSec: 45, stopSec: 15, kills: 2, hits: 5, foes: [{ name: "Wolf", n: 2 }] });
    expect(info.fightStopSec).toBe(15);
    expect(info.kills).toBe(2);
    expect(info.hits).toBe(5);
  });

  describe("a fight is the belt stopped for combat with a kill, the whole stop", () => {
    const at = { x: 20329, y: -17991, z: -3615, onMap: true };

    it("runs from the belt stopping to it starting again, around the game's combat", () => {
      const fights = [{ ...at, startSec: 15, endSec: 25, kills: 1, hits: 4 }];
      const info = deriveTrackedInfo(upload({ series: belt([3, 3, 0, 0, 0, 0, 0, 0, 3, 3]), fights })); // stopped 10–40
      expect(info.fights).toEqual([expect.objectContaining({ startSec: 10, endSec: 40, stopSec: 30, kills: 1, hits: 4 })]);
      expect(info.fightStopSec).toBe(30);
    });

    it("leaves out a kill made with the belt moving throughout: no fight, kills, hits or marker", () => {
      const fights = [
        { ...at, startSec: 2, endSec: 8, kills: 1, hits: 2 }, // belt moving
        { ...at, startSec: 8, endSec: 30, kills: 2, hits: 9, foes: [{ name: "Wolf", n: 2 }] }, // stopped 10–25
        { ...at, startSec: 30, endSec: 38, kills: 1, hits: 1 }, // belt moving
      ];
      const info = deriveTrackedInfo(upload({ series: belt([3, 3, 0, 0, 0, 3, 3, 3]), fights }));
      expect(info.fights).toHaveLength(1);
      expect(info.fights[0]).toMatchObject({ startSec: 10, endSec: 25, kills: 2, hits: 9 });
      expect(info.kills).toBe(2);
      expect(info.hits).toBe(9);
      expect(info.fightStopSec).toBe(15);
    });

    it("makes one fight of a stop holding two of the game's fights: their kills, hits and foes together", () => {
      const fights = [
        { ...at, startSec: 12, endSec: 18, kills: 1, hits: 3, foes: [{ name: "Wolf", n: 1 }] },
        { ...at, startSec: 25, endSec: 35, x: 20500, kills: 2, hits: 7, foes: [{ name: "Bandit", n: 2 }] },
      ];
      const track: TrackPoint[][] = [[[0, 20000, -18000, 0], [35, 20400, -18000, 0]]];
      const info = deriveTrackedInfo(upload({ series: belt([3, 3, 0, 0, 0, 0, 0, 0, 3]), fights, track })); // stopped 10–40
      expect(info.fights).toHaveLength(1);
      expect(info.fights[0]).toMatchObject({
        startSec: 10,
        endSec: 40,
        stopSec: 30,
        kills: 3,
        hits: 10,
        foes: [{ name: "Bandit", n: 2 }, { name: "Wolf", n: 1 }],
        game: [20400, -18000], // the one track point while the belt stood still
      });
    });

    it("makes one fight of a game fight across two stops, its time the two stops", () => {
      const fights = [{ ...at, startSec: 12, endSec: 35, kills: 4, hits: 30 }];
      const info = deriveTrackedInfo(upload({ series: belt([3, 3, 0, 0, 3, 3, 0, 0, 3]), fights })); // stopped 10–20, 30–40
      expect(info.fights).toEqual([expect.objectContaining({ startSec: 10, endSec: 40, stopSec: 20, kills: 4 })]);
      expect(info.fightStopSec).toBe(20);
    });

    it("counts a fight after the belt's last step as stopped", () => {
      const fights = [{ ...at, startSec: 8, endSec: 20, kills: 1, hits: 0 }]; // the series ends at 10 s
      const info = deriveTrackedInfo(upload({ series: belt([3, 3]), fights }));
      expect(info.fightStopSec).toBe(10);
    });

    it("is zero with no fights", () => {
      expect(deriveTrackedInfo(upload({ fights: [] })).fightStopSec).toBe(0);
    });
  });

  describe("pauses: the belt's stops with no fight in them, which the run clock skips", () => {
    const at = { x: 20329, y: -17991, z: -3615, onMap: true, hits: 0 };

    it("are the stops holding no combat with a kill, before the belt starts too", () => {
      const fights = [
        { ...at, startSec: 22, endSec: 28, kills: 1 }, // in the stop 20–30
        { ...at, startSec: 52, endSec: 58, kills: 0 }, // in the stop 50–60, but no kill
      ];
      const info = deriveTrackedInfo(upload({ series: belt([0, 0, 3, 3, 0, 0, 3, 3, 3, 3, 0, 0, 3]), fights }));
      expect(info.pauses).toEqual([[0, 10], [50, 60]]);
    });

    it("are none when the belt never stopped", () => {
      expect(deriveTrackedInfo(upload({ series: belt([3, 3, 3]), fights: [] })).pauses).toEqual([]);
    });
  });

  describe("pathStopped: the path walked while the belt stood still, drawn apart", () => {
    // East from x = 20000, 100 game units a second, a sample a second, for a minute.
    const walk: TrackPoint[] = Array.from({ length: 61 }, (_, t): TrackPoint => [t, 20000 + 100 * t, -18000, 0]);

    it("is the stretch of the path recorded during a stop, simplified", () => {
      const series = belt([3, 3, 3, 3, 0, 0, 0, 0, 3, 3, 3, 3]); // stopped 20–40
      const info = deriveTrackedInfo(upload({ track: [walk], series, fights: [] }));
      expect(info.pathStopped).toEqual([[[22000, -18000], [24000, -18000]]]);
    });

    it("leaves out a stop where the path stood still", () => {
      const still = walk.map(([t, x, y, z]): TrackPoint => (t >= 20 && t <= 40 ? [t, 22000, y, z] : [t, x, y, z]));
      const info = deriveTrackedInfo(upload({ track: [still], series: belt([3, 3, 3, 3, 0, 0, 0, 0, 3, 3, 3, 3]), fights: [] }));
      expect(info.pathStopped).toEqual([]);
    });

    it("is empty when the belt never stopped", () => {
      expect(deriveTrackedInfo(upload({ track: [walk], series: belt(Array(12).fill(3)), fights: [] })).pathStopped).toEqual([]);
    });
  });

  describe("topSpeedMph: the fastest treadmill reading", () => {
    it("is the highest speed in the series", () => {
      const series = { stepSec: 5, speedMph: [3, 6.6, 0, 5.2], inclinePct: [0, 0, 0, 0] };
      expect(deriveTrackedInfo(upload({ series })).topSpeedMph).toBe(6.6);
    });

    it("is zero with no readings", () => {
      expect(deriveTrackedInfo(upload({ series: { stepSec: 5, speedMph: [], inclinePct: [] } })).topSpeedMph).toBe(0);
    });
  });

  describe("pieces of the track", () => {
    // A straight walk east in game units from an on-map spot, one point a second.
    const walkFrom = (t0: number, x0: number, n: number): TrackPoint[] =>
      Array.from({ length: n }, (_, k): TrackPoint => [t0 + k, x0 + k * 100, -17991, -3615]);

    it("draws one line where the track picks up where it stopped (a short gap in the game's samples)", () => {
      const first = walkFrom(0, 20000, 30);
      const last = first[first.length - 1];
      const second = walkFrom(last[0] + 5, last[1], 30); // same spot, 5 s later
      const info = deriveTrackedInfo(upload({ track: [first, second], fights: [] }));
      expect(info.pathGame).toHaveLength(1);
    });

    it("starts a new line after a jump (fast travel)", () => {
      const info = deriveTrackedInfo(upload({ track: [walkFrom(0, 20000, 30), walkFrom(40, 120000, 30)], fights: [] }));
      expect(info.pathGame).toHaveLength(2);
    });

    it("joins the pieces into one line, end to end", () => {
      const first = walkFrom(0, 20000, 30);
      const last = first[first.length - 1];
      const info = deriveTrackedInfo(upload({ track: [first, walkFrom(last[0] + 5, last[1], 30)], fights: [] }));
      expect(info.pathGame).toEqual([
        [
          [20000, -17991],
          [20000 + 29 * 100 + 29 * 100, -17991],
        ],
      ]);
    });
  });

  describe("pathGame: the path as recorded", () => {
    // A zigzag in game units, one point a second: nothing a straight line could stand in for.
    const zigzag: TrackPoint[] = Array.from({ length: 40 }, (_, k): TrackPoint => [k, 20000 + k * 150, -18000 + (k % 2) * 300, -3615]);

    it("keeps the recorded positions in game units, no road matching", () => {
      const info = deriveTrackedInfo(upload({ track: [zigzag], fights: [] }));
      expect(info.pathGame).toEqual([zigzag.map((p) => [p[1], p[2]])]);
    });

    it("is simplified to within 16 game units", () => {
      const track = (fixture as unknown as TrackedRunUpload).track;
      const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
      const raw = track.flat();
      for (const line of info.pathGame!) expect(line.length).toBeGreaterThanOrEqual(2);
      for (const [, x, y] of raw) {
        let best = Infinity;
        for (const line of info.pathGame!) {
          for (let k = 0; k + 1 < line.length; k++) {
            const [a, b] = [line[k], line[k + 1]];
            const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
            const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / len2));
            best = Math.min(best, Math.hypot(x - (a[0] + t * (b[0] - a[0])), y - (a[1] + t * (b[1] - a[1]))));
          }
        }
        expect(best).toBeLessThanOrEqual(16);
      }
    });

    it("goes on through a fight: a chase is drawn where it went", () => {
      const fight = { startSec: 10, endSec: 20, x: 21500, y: -18000, z: -3615, onMap: true, kills: 0, hits: 2 };
      const info = deriveTrackedInfo(upload({ track: [zigzag], fights: [fight] }));
      expect(info.pathGame).toEqual([zigzag.map((p) => [p[1], p[2]])]);
    });
  });

  it("an old helper's fights without foes still derive", () => {
    const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
    expect(info.fights).toHaveLength(1);
    expect(info.fights[0]).not.toHaveProperty("foes");
  });

  describe("fight markers: in the middle of the ground each fight covered, on its path", () => {
    const fight = { startSec: 22, endSec: 38, x: 21000, y: -18000, z: -3615, onMap: true, kills: 1, hits: 3 };
    const series = belt([3, 3, 3, 3, 0, 0, 0, 0, 3, 3, 3, 3]); // stopped 20–40
    // East from x = 20000, 100 game units a second, a sample a second, for a minute; during the stop,
    // the fight's own course.
    const walk = (during: (t: number) => [number, number]): TrackPoint[][] => [
      Array.from({ length: 61 }, (_, t): TrackPoint => {
        const [x, y] = t < 20 ? [20000 + 100 * t, -18000] : t > 40 ? [24000 + 100 * (t - 40), -18000] : during(t);
        return [t, x, y, -3615];
      }),
    ];

    it("sits halfway across where the fight went, not halfway through its time", () => {
      // Ran 2000 east in the stop's first 4 s, then stood there to fight: the middle in time is
      // at the far end, the middle of the ground halfway along.
      const track = walk((t) => [Math.min(24000, 22000 + 500 * (t - 20)), -18000]);
      const info = deriveTrackedInfo(upload({ track, fights: [fight], series }));
      expect(info.fights[0].game).toEqual([23000, -18000]);
    });

    it("sits on the fight's path where the middle of its extent falls off it", () => {
      // An L: east 2000, then north 1000. The middle of its extent, (23000, -17500), is off the
      // path; the nearest point on it is on the eastward leg.
      const track = walk((t) => (t <= 30 ? [22000 + 200 * (t - 20), -18000] : [24000, -18000 + 100 * (t - 30)]));
      const info = deriveTrackedInfo(upload({ track, fights: [fight], series }));
      expect(info.fights[0].game).toEqual([23000, -18000]);
    });

    it("sits in the stop that reached widest when the fight held two, not in the gap between them", () => {
      // East 100 game units a second throughout; belt stopped 20–40 (22000–24000) and 60–75
      // (26000–27500), running between. The middle of both, 24750, is on the run between them.
      const line: TrackPoint[][] = [Array.from({ length: 91 }, (_, t): TrackPoint => [t, 20000 + 100 * t, -18000, -3615])];
      const twoStops = belt([3, 3, 3, 3, 0, 0, 0, 0, 3, 3, 3, 3, 0, 0, 0, 3, 3, 3]);
      const info = deriveTrackedInfo(upload({ track: line, fights: [{ ...fight, endSec: 70 }], series: twoStops }));
      expect(info.fights).toHaveLength(1);
      expect(info.fights[0].game).toEqual([23000, -18000]);
    });

    it("sits where the run stood when the path stood still in the fight", () => {
      const info = deriveTrackedInfo(upload({ track: walk(() => [22000, -18000]), fights: [fight], series }));
      expect(info.fights[0].game).toEqual([22000, -18000]);
      expect(info.pathStopped).toEqual([]);
    });

    it("with no track while the belt stood still, sits where the fight ended", () => {
      const [all] = walk(() => [0, 0]); // indoors throughout the stop: no samples
      const track = [all.filter(([t]) => t < 20), all.filter(([t]) => t > 40)];
      const info = deriveTrackedInfo(upload({ track, fights: [fight], series }));
      expect(info.fights[0].game).toEqual([24100, -18000]); // the sample at 41 s, 3 s after its end at 38
    });

    it("with no track near the fight at all, sits where the fight began", () => {
      const f = { startSec: 400, endSec: 410, x: 20329, y: -17991, z: 0, onMap: true, kills: 1, hits: 0 };
      const stopped = belt([...Array(80).fill(3), 0, 0, ...Array(38).fill(3)]); // stopped 400–410
      const info = deriveTrackedInfo(upload({ track: [[[0, 19855, -7422, 0], [2, 19874, -7516, 0]]], fights: [f], series: stopped }));
      expect(info.fights[0].game).toEqual([20329, -17991]);
    });

    it("sits on the sample upload's drawn fight stretch", () => {
      const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
      const at = info.fights[0].game!;
      let best = Infinity;
      for (const piece of info.pathStopped!) {
        for (let k = 0; k + 1 < piece.length; k++) {
          const [a, b] = [piece[k], piece[k + 1]];
          const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
          const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((at[0] - a[0]) * (b[0] - a[0]) + (at[1] - a[1]) * (b[1] - a[1])) / len2));
          best = Math.min(best, Math.hypot(at[0] - (a[0] + t * (b[0] - a[0])), at[1] - (a[1] + t * (b[1] - a[1]))));
        }
      }
      expect(best).toBeLessThanOrEqual(1);
    });
  });

  it("derives a path from the sample upload", () => {
    const info = deriveTrackedInfo(fixture as unknown as TrackedRunUpload);
    expect(info.pathGame!.length).toBeGreaterThan(0);
    expect(info.storyMi).toBeGreaterThan(0);
    expect(info.climbFt).toBe((fixture as unknown as TrackedRunUpload).climbFt);
  });
});
