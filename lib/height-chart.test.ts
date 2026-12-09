import { describe, expect, it } from "vitest";
import { chartSpan, inclineAt, inclineMax, inclineStepPath } from "./height-chart";

const s = { stepSec: 5, inclinePct: [0, 2, 2, 7.5] };

describe("inclineMax", () => {
  it("is the highest value, or null when there's nothing to draw", () => {
    expect(inclineMax(s)).toBe(7.5);
    expect(inclineMax({ stepSec: 5, inclinePct: [0, 0, 0] })).toBeNull();
    expect(inclineMax({ stepSec: 5, inclinePct: [] })).toBeNull();
    expect(inclineMax(undefined)).toBeNull();
  });
});

describe("chartSpan", () => {
  it("runs from belt start to the later end when the incline is drawn", () => {
    expect(chartSpan([{ tSec: 3 }, { tSec: 12 }], s)).toEqual({ t0: 0, t1: 20 });
    expect(chartSpan([{ tSec: -2 }, { tSec: 31 }], s)).toEqual({ t0: -2, t1: 31 });
  });
  it("is the height's own span without an incline", () => {
    expect(chartSpan([{ tSec: 3 }, { tSec: 12 }], null)).toEqual({ t0: 3, t1: 12 });
  });
});

describe("inclineAt", () => {
  it("holds each value for its step and is null outside the series", () => {
    expect(inclineAt(s, 0)).toBe(0);
    expect(inclineAt(s, 5)).toBe(2);
    expect(inclineAt(s, 19.9)).toBe(7.5);
    expect(inclineAt(s, 20)).toBeNull();
    expect(inclineAt(s, -1)).toBeNull();
  });
});

describe("inclineStepPath", () => {
  it("draws steps, merging equal neighbours, to the series' end", () => {
    expect(inclineStepPath(s, (t) => t, (p) => p)).toBe("M0.0 0.0 H5.0 V2.0 H15.0 V7.5 H20.0");
  });
});
