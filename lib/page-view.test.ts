import { describe, expect, it } from "vitest";
import { appendStop, highlightFor, mapRunsFor } from "./page-view";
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
const r3 = run("r3", ["whiterun", "ivarstead"]);
const runs = [r1, r2, r3];
const none = new Set<string>();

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
    expect(m[0].route.placeIds).toEqual(["whiterun", "riverwood"]);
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
