import { describe, expect, it } from "vitest";
import { passesNear } from "./passes";
import type { TrackPoint } from "./tracked-types";

// A walk in game units, one sample a second, 100 units a second.
const walk = (t0: number, x0: number, n: number, dir = 1): TrackPoint[] =>
  Array.from({ length: n }, (_, k): TrackPoint => [t0 + k, x0 + dir * 100 * k, 0, 0]);

describe("passesNear", () => {
  it("finds the moment the track came nearest, between two samples, the time in proportion", () => {
    expect(passesNear([walk(0, 0, 10)], [350, 10], 40)).toEqual([{ t: 3.5, at: [350, 0], d: 10 }]);
  });

  it("is empty when the track never comes within the radius", () => {
    expect(passesNear([walk(0, 0, 10)], [350, 60], 40)).toEqual([]);
  });

  it("gives an out-and-back road one pass each way, in time order", () => {
    const track = [[...walk(0, 0, 10), ...walk(100, 900, 10, -1)]]; // east to 900 by 9 s, back west from 100 s
    const passes = passesNear(track, [300, 0], 40);
    expect(passes.map((p) => p.t)).toEqual([3, 106]);
  });

  it("gives the moment of arrival where the track stood still", () => {
    const stood = Array.from({ length: 30 }, (_, k): TrackPoint => [10 + k, 1000, 0, 0]);
    const track = [[...walk(0, 0, 10), ...stood, ...walk(40, 1000, 5)]];
    expect(passesNear(track, [1000, 0], 40)).toEqual([{ t: 10, at: [1000, 0], d: 0 }]);
  });

  it("keeps one pass when the track leaves the radius for less than mergeSec", () => {
    // Along y = 0 to x = 200, out to y = 200 and across, back to y = 0 at x = 300 five seconds later.
    const track: TrackPoint[][] = [[[0, 0, 0, 0], [1, 100, 0, 0], [2, 200, 0, 0], [3, 200, 200, 0], [6, 300, 200, 0], [7, 300, 0, 0], [8, 400, 0, 0]]];
    expect(passesNear(track, [250, 0], 60, 60)).toEqual([{ t: 2, at: [200, 0], d: 50 }]);
    expect(passesNear(track, [250, 0], 60, 1).map((p) => p.t)).toEqual([2, 7]);
  });

  it("draws no line between the track's pieces", () => {
    const track = [walk(0, 0, 3), walk(20, 1000, 3)]; // a jump from 200 to 1000
    expect(passesNear(track, [600, 0], 40)).toEqual([]);
  });

  it("finds a piece of a single sample", () => {
    expect(passesNear([[[7, 50, 50, 0]]], [50, 60], 40)).toEqual([{ t: 7, at: [50, 50], d: 10 }]);
  });
});
