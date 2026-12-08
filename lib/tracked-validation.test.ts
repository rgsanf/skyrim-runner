import { describe, expect, it } from "vitest";
import sample from "../fixtures/tracked-run.sample.json";
import { validateTrackedUpload } from "./tracked-validation";

interface Loose {
  [key: string]: unknown;
  series: { speedMph: unknown[]; stepSec: unknown };
  fights: Record<string, unknown>[];
}
const base = () => structuredClone(sample) as unknown as Loose;
const errorsFor = (input: unknown) => {
  const r = validateTrackedUpload(input);
  if (r.ok) throw new Error("expected failure");
  return r.errors;
};

describe("validateTrackedUpload", () => {
  it("accepts the sample upload", () => {
    expect(validateTrackedUpload(sample).ok).toBe(true);
  });

  it("rejects a non-object", () => {
    expect(errorsFor(null).form).toBeDefined();
  });

  it("rejects a wrong version", () => {
    expect(errorsFor({ ...base(), v: 2 }).v).toBeDefined();
  });

  it("rejects bad dates and times", () => {
    expect(errorsFor({ ...base(), date: "2026-13-01" }).date).toBeDefined();
    const s = base();
    s.startedAt = "2026-12-07T19:00:00Z";
    s.endedAt = "2026-12-07T18:00:00Z";
    expect(errorsFor(s).endedAt).toBeDefined();
    expect(errorsFor({ ...base(), startedAt: "yesterday" }).startedAt).toBeDefined();
  });

  it("rejects out-of-range numbers", () => {
    expect(errorsFor({ ...base(), distanceMi: 0 }).distanceMi).toBeDefined();
    expect(errorsFor({ ...base(), inclinePct: 16 }).inclinePct).toBeDefined();
    expect(errorsFor({ ...base(), durationSec: 1.5 }).durationSec).toBeDefined();
    expect(errorsFor({ ...base(), climbFt: -1 }).climbFt).toBeDefined();
    expect(errorsFor({ ...base(), calories: 1.5 }).calories).toBeDefined();
    expect(errorsFor({ ...base(), avgHr: 20 }).avgHr).toBeDefined();
  });

  it("rejects malformed track points", () => {
    for (const bad of [[0, "x", 1, 2], [0, 1, 2], [0, 1.5, 2, 3]]) {
      const s = base();
      s.track = [[bad]];
      expect(errorsFor(s).track).toBeDefined();
    }
    const s = base();
    s.track = [[[5, 1, 2, 3], [4, 1, 2, 3]]];
    expect(errorsFor(s).track).toBeDefined();
  });

  it("rejects series of unequal length or wrong step", () => {
    const a = base();
    a.series.speedMph = a.series.speedMph.slice(1);
    expect(errorsFor(a).series).toBeDefined();
    const b = base();
    b.series.stepSec = 10;
    expect(errorsFor(b).series).toBeDefined();
  });

  it("rejects malformed fights", () => {
    const s = base();
    s.fights[0].onMap = "yes";
    expect(errorsFor(s).fights).toBeDefined();
  });

  it("rejects too many points", () => {
    const s = base();
    s.track = [Array.from({ length: 30001 }, (_, i) => [i, 0, 0, 0])];
    expect(errorsFor(s).track).toBe("Too many points");
  });

  it("drops unknown fields", () => {
    const r = validateTrackedUpload({ ...base(), extra: 1 });
    expect(r.ok && "extra" in r.value).toBe(false);
  });
});
