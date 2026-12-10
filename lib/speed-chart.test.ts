import { describe, expect, it } from "vitest";
import { inclineMax, inclineStepPath, readingAt, seriesEnd, smoothSpeed, speedLinePath } from "./speed-chart";

const s = { stepSec: 5, speedMph: [3, 6, 6, 9], inclinePct: [0, 2, 2, 7.5] };

describe("seriesEnd", () => {
  it("is the end of the last step", () => {
    expect(seriesEnd(s)).toBe(20);
  });
});

describe("inclineMax", () => {
  it("is the highest value, or null when there's nothing to draw", () => {
    expect(inclineMax(s)).toBe(7.5);
    expect(inclineMax({ ...s, inclinePct: [0, 0, 0, 0] })).toBeNull();
    expect(inclineMax({ stepSec: 5, speedMph: [], inclinePct: [] })).toBeNull();
  });
});

describe("readingAt", () => {
  it("holds each reading for its step and is null outside the series", () => {
    expect(readingAt(s, 0)).toEqual({ mph: 3, inclinePct: 0 });
    expect(readingAt(s, 5)).toEqual({ mph: 6, inclinePct: 2 });
    expect(readingAt(s, 19.9)).toEqual({ mph: 9, inclinePct: 7.5 });
    expect(readingAt(s, 20)).toBeNull();
    expect(readingAt(s, -1)).toBeNull();
  });
});

describe("inclineStepPath", () => {
  it("draws steps, merging equal neighbours, to the series' end", () => {
    expect(inclineStepPath(s, (t) => t, (p) => p)).toBe("M0.0 0.0 H5.0 V2.0 H15.0 V7.5 H20.0");
  });
});

describe("smoothSpeed", () => {
  it("averages each reading with its neighbours, over fewer readings at the ends", () => {
    expect(smoothSpeed([0, 3, 6], 3)).toEqual([1.5, 3, 4.5]);
  });
  it("averages over 7 readings (35 s at 5 s steps) by default", () => {
    const v = smoothSpeed([0, 0, 0, 7, 0, 0, 0, 0]);
    expect(v[3]).toBeCloseTo(1, 9); // 7 / 7
    expect(v[0]).toBeCloseTo(7 / 4, 9); // readings 0-3
    expect(v[7]).toBeCloseTo(0, 9); // readings 4-7, the 7 is out of reach
  });
  it("leaves a held speed flat", () => {
    expect(smoothSpeed([8, 8, 8, 8, 8, 8, 8, 8, 8])).toEqual([8, 8, 8, 8, 8, 8, 8, 8, 8]);
  });
});

describe("speedLinePath", () => {
  it("joins the smoothed readings at the middle of each step", () => {
    expect(speedLinePath(s, (t) => t, (mph) => mph)).toBe("M2.5 6.0 L7.5 6.0 L12.5 6.0 L17.5 6.0");
  });
  it("is empty with fewer than 2 readings", () => {
    expect(speedLinePath({ stepSec: 5, speedMph: [4], inclinePct: [0] }, (t) => t, (v) => v)).toBe("");
  });
});
