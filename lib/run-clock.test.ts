import { describe, expect, it } from "vitest";
import { runClock, runSeries } from "./run-clock";

describe("runClock", () => {
  const pauses: [number, number][] = [
    [0, 10],
    [50, 60],
  ];

  it("is the time from the start, less the pauses before it", () => {
    expect(runClock(30, pauses)).toBe(20);
    expect(runClock(70, pauses)).toBe(50);
  });

  it("holds still through a pause", () => {
    expect(runClock(5, pauses)).toBe(0);
    expect(runClock(10, pauses)).toBe(0);
    expect(runClock(55, pauses)).toBe(40);
  });

  it("is the time from the start with no pauses", () => {
    expect(runClock(42, [])).toBe(42);
  });
});

describe("runSeries", () => {
  it("leaves out the readings in pauses, so the chart runs on the run clock", () => {
    const series = { stepSec: 5, speedMph: [0, 0, 3, 4, 0, 0, 5], inclinePct: [1, 1, 2, 3, 0, 0, 4] };
    expect(runSeries(series, [[0, 10], [20, 30]])).toEqual({ stepSec: 5, speedMph: [3, 4, 5], inclinePct: [2, 3, 4] });
  });

  it("is the series itself with no pauses", () => {
    const series = { stepSec: 5, speedMph: [3, 0, 3], inclinePct: [0, 0, 0] };
    expect(runSeries(series, [])).toEqual(series);
  });
});
