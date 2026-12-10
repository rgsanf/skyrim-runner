import { describe, expect, it } from "vitest";
import {
  DEFAULT_UNIT,
  distanceFieldText,
  distanceIn,
  formatHeight,
  formatPace,
  formatSpeed,
  heightIn,
  parseStoredUnit,
  SPEED_UNIT,
  speedIn,
  toMiles,
  UNIT_TEXT,
} from "./units";

describe("parseStoredUnit", () => {
  it("keeps km and mi, and falls back to km for anything else", () => {
    expect(parseStoredUnit("mi")).toBe("mi");
    expect(parseStoredUnit("km")).toBe("km");
    for (const v of [null, "", "miles", "KM", " km"]) expect(parseStoredUnit(v)).toBe("km");
    expect(DEFAULT_UNIT).toBe("km");
  });
});

describe("conversions", () => {
  it("converts miles and feet", () => {
    expect(distanceIn(5.2, "mi")).toBe(5.2);
    expect(distanceIn(5.2, "km")).toBeCloseTo(8.3685888, 6);
    expect(toMiles(8.3685888, "km")).toBeCloseTo(5.2, 6);
    expect(toMiles(5.2, "mi")).toBe(5.2);
    expect(heightIn(1000, "km")).toBeCloseTo(304.8, 6);
    expect(heightIn(1000, "mi")).toBe(1000);
  });
  it("converts speed, mph as stored to km/h", () => {
    expect(speedIn(5, "mi")).toBe(5);
    expect(speedIn(5, "km")).toBeCloseTo(8.04672, 6);
    expect(SPEED_UNIT.km).toBe("km/h");
    expect(SPEED_UNIT.mi).toBe("mph");
  });
});

describe("formatting", () => {
  it("formats heights", () => {
    expect(formatHeight(884, "mi")).toBe("884 ft");
    expect(formatHeight(884, "km")).toBe("269 m");
    expect(formatHeight(3281, "km")).toBe("1,000 m");
  });
  it("formats speed", () => {
    expect(formatSpeed(5, 3600, "mi")).toBe("5.0 mph");
    expect(formatSpeed(5, 3600, "km")).toBe("8.0 km/h");
    expect(formatSpeed(5.2, 2890, "mi")).toBe("6.5 mph");
  });
  it("formats pace per unit", () => {
    expect(formatPace(1, 480, "mi")).toBe("8:00 /mi");
    expect(formatPace(1, 480, "km")).toBe("4:58 /km");
    expect(formatPace(5.2, 2890, "mi")).toBe("9:16 /mi");
  });
  it("writes a distance for the form field", () => {
    expect(distanceFieldText(5.2, "mi")).toBe("5.2");
    expect(distanceFieldText(5.2, "km")).toBe("8.37");
    expect(distanceFieldText(3.10686, "km")).toBe("5");
  });
  it("names things in the unit", () => {
    expect(UNIT_TEXT.km).toEqual({
      distance: "km",
      runTotal: "Km run",
      perWeek: "Km per week",
      climbed: "Meters climbed",
      formDistance: "Distance (km)",
    });
    expect(UNIT_TEXT.mi).toEqual({
      distance: "mi",
      runTotal: "Miles run",
      perWeek: "Miles per week",
      climbed: "Feet climbed",
      formDistance: "Distance (mi)",
    });
  });
});
