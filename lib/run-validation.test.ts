import { describe, expect, it } from "vitest";
import { RUN_COLORS, colorForIndex, nextRunColor } from "./run-colors";
import { validateRunInput } from "./run-validation";

const good = { date: "2026-12-04", stops: ["whiterun", "riverwood"], durationSec: 2890, distanceMi: 5.2 };

function errors(input: unknown) {
  const v = validateRunInput(input);
  if (v.ok) throw new Error("expected validation to fail");
  return v.errors;
}
function value(input: unknown) {
  const v = validateRunInput(input);
  if (!v.ok) throw new Error(`expected ok, got ${JSON.stringify(v.errors)}`);
  return v.value;
}

describe("validateRunInput", () => {
  it("accepts a good run as-is", () => {
    expect(validateRunInput(good)).toEqual({ ok: true, value: good });
  });

  it("accepts optional fields in range", () => {
    const full = { ...good, inclinePct: 2, calories: 610, notes: "Wolves near Helgen", color: "#1f4e9c" };
    expect(value(full)).toEqual(full);
  });

  it("drops heart rate: an old client's avgHr is accepted, even out of range, and not kept", () => {
    expect(value({ ...good, avgHr: 148 })).toEqual(good);
    expect(value({ ...good, avgHr: 400 })).toEqual(good);
  });

  it("needs at least two stops", () => {
    expect(errors({ ...good, stops: ["whiterun"] })).toHaveProperty("stops");
  });

  it("rejects the same stop twice in a row", () => {
    expect(errors({ ...good, stops: ["whiterun", "whiterun"] })).toHaveProperty("stops");
  });

  it("rejects an unknown place", () => {
    expect(errors({ ...good, stops: ["whiterun", "atlantis"] })).toHaveProperty("stops");
  });

  it("rejects stops that aren't a list of strings", () => {
    expect(errors({ ...good, stops: "whiterun" })).toHaveProperty("stops");
    expect(errors({ ...good, stops: ["whiterun", 7] })).toHaveProperty("stops");
  });

  it("rejects an impossible date", () => {
    expect(errors({ ...good, date: "2026-02-30" })).toHaveProperty("date");
    expect(errors({ ...good, date: "12/04/2026" })).toHaveProperty("date");
  });

  it("rejects zero or absurd distance", () => {
    expect(errors({ ...good, distanceMi: 0 })).toHaveProperty("distanceMi");
    expect(errors({ ...good, distanceMi: 101 })).toHaveProperty("distanceMi");
  });

  it("rejects a non-number or non-whole duration", () => {
    expect(errors({ ...good, durationSec: NaN })).toHaveProperty("durationSec");
    expect(errors({ ...good, durationSec: 12.5 })).toHaveProperty("durationSec");
    expect(errors({ ...good, durationSec: "2890" })).toHaveProperty("durationSec");
  });

  it("rejects out-of-range optional numbers", () => {
    expect(errors({ ...good, inclinePct: 50 })).toHaveProperty("inclinePct");
    expect(errors({ ...good, calories: -1 })).toHaveProperty("calories");
  });

  it("rejects a malformed color", () => {
    expect(errors({ ...good, color: "red" })).toHaveProperty("color");
  });

  it("drops blank notes and unknown fields", () => {
    expect(value({ ...good, notes: "   ", evil: 1 })).toEqual(good);
  });

  it("trims notes and caps their length", () => {
    expect(value({ ...good, notes: "  hi  " }).notes).toBe("hi");
    expect(errors({ ...good, notes: "x".repeat(1001) })).toHaveProperty("notes");
  });

  it("rejects something that isn't an object", () => {
    expect(validateRunInput(null).ok).toBe(false);
    expect(validateRunInput("run").ok).toBe(false);
  });
});

describe("run colors", () => {
  it("cycles through the palette", () => {
    expect(RUN_COLORS).toHaveLength(10);
    expect(colorForIndex(0)).toBe(RUN_COLORS[0]);
    expect(colorForIndex(10)).toBe(RUN_COLORS[0]);
    expect(colorForIndex(13)).toBe(RUN_COLORS[3]);
  });

  const at = (color: string, createdAt: string) => ({ color, createdAt });

  it("starts at the first color", () => {
    expect(nextRunColor([])).toBe(RUN_COLORS[0]);
  });

  it("takes the color after the newest run's, however many runs there are", () => {
    // The first run (RUN_COLORS[0]) was deleted: counting runs would give RUN_COLORS[2] again.
    const runs = [at(RUN_COLORS[2], "2026-12-10T04:30:51Z"), at(RUN_COLORS[1], "2026-12-08T23:42:49Z")];
    expect(nextRunColor(runs)).toBe(RUN_COLORS[3]);
    expect(nextRunColor([...runs].reverse())).toBe(RUN_COLORS[3]);
  });

  it("wraps from the last color to the first", () => {
    expect(nextRunColor([at(RUN_COLORS[9], "2026-12-10T00:00:00Z")])).toBe(RUN_COLORS[0]);
  });

  it("goes past a color picked by hand to the newest palette color", () => {
    const runs = [at("#abcdef", "2026-12-11T00:00:00Z"), at(RUN_COLORS[4], "2026-12-10T00:00:00Z")];
    expect(nextRunColor(runs)).toBe(RUN_COLORS[5]);
    expect(nextRunColor([at("#ABCDEF", "2026-12-11T00:00:00Z")])).toBe(RUN_COLORS[0]);
  });

  it("matches palette colors in any case", () => {
    expect(nextRunColor([at(RUN_COLORS[1].toUpperCase(), "2026-12-10T00:00:00Z")])).toBe(RUN_COLORS[2]);
  });
});
