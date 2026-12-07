import { describe, expect, it } from "vitest";
import {
  formatDuration,
  formatPace,
  formatRunDate,
  paceSecPerMi,
  parseDuration,
  speedMph,
} from "./run-metrics";

describe("speed and pace", () => {
  it("works out speed in mph from miles and seconds", () => {
    expect(speedMph(5.2, 2890)).toBeCloseTo(6.478, 3);
  });

  it("works out pace in seconds per mile", () => {
    expect(paceSecPerMi(5.2, 2890)).toBeCloseTo(555.77, 1);
  });

  it("formats pace as m:ss /mi", () => {
    expect(formatPace(555.77)).toBe("9:16 /mi");
  });
});

describe("formatDuration", () => {
  it("shows m:ss under an hour", () => {
    expect(formatDuration(2890)).toBe("48:10");
  });

  it("shows h:mm:ss from an hour up", () => {
    expect(formatDuration(3723)).toBe("1:02:03");
  });
});

describe("parseDuration", () => {
  it("parses mm:ss", () => {
    expect(parseDuration("48:10")).toBe(2890);
  });

  it("parses h:mm:ss", () => {
    expect(parseDuration("1:02:03")).toBe(3723);
  });

  it("treats a bare number as minutes", () => {
    expect(parseDuration("48")).toBe(2880);
  });

  it("ignores surrounding spaces", () => {
    expect(parseDuration(" 48:10 ")).toBe(2890);
  });

  it.each(["", "abc", "48:75", "1:60:00", "-5", "0", "0:00"])(
    "rejects %j",
    (bad) => {
      expect(parseDuration(bad)).toBeNull();
    },
  );
});

describe("formatRunDate", () => {
  it("shows the calendar day as typed, not shifted by timezone", () => {
    // vitest runs with TZ=America/Los_Angeles: a UTC parse would show Dec 3
    expect(formatRunDate("2026-12-04")).toBe("Dec 4, 2026");
  });
});
