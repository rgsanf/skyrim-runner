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

  it("rejects too many points and flags it as too large", () => {
    const s = base();
    s.track = [Array.from({ length: 30001 }, (_, i) => [i, 0, 0, 0])];
    const r = validateTrackedUpload(s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.track).toBe("Too many points");
      expect(r.tooLarge).toBe(true);
    }
  });

  it("flags a too-long series and too many fights as too large, other errors not", () => {
    const a = base();
    a.series = { stepSec: 5, speedMph: new Array(30001).fill(5), inclinePct: new Array(30001).fill(1) } as Loose["series"];
    const ra = validateTrackedUpload(a);
    expect(!ra.ok && ra.tooLarge).toBe(true);
    const b = base();
    b.fights = Array.from({ length: 501 }, () => ({ ...sample.fights[0] }));
    const rb = validateTrackedUpload(b);
    expect(!rb.ok && rb.tooLarge).toBe(true);
    const rc = validateTrackedUpload({ ...base(), distanceMi: -1 });
    expect(!rc.ok && rc.tooLarge).toBeUndefined();
  });

  it("rejects track coordinates outside the world", () => {
    for (const pt of [[0, 2147483647, 0, 0], [0, 1e200, 0, 0], [0, 0, -400001, 0], [0, 0, 0, 100001], [0, 400001, 0, 0]]) {
      const s = base();
      s.track = [[pt]];
      expect(errorsFor(s).track).toBeDefined();
    }
    const ok = base();
    ok.track = [[[0, 400000, -400000, -100000]]];
    expect(validateTrackedUpload(ok).ok).toBe(true);
  });

  it("rejects a run longer than two days or with no length", () => {
    expect(errorsFor({ ...base(), startedAt: "2026-12-01T00:00:00Z", endedAt: "2026-12-03T00:00:01Z" }).endedAt).toBeDefined();
    expect(errorsFor({ ...base(), startedAt: "2026-12-01T00:00:00Z", endedAt: "2099-12-03T00:00:00Z" }).endedAt).toBeDefined();
    expect(errorsFor({ ...base(), startedAt: "2026-12-01T00:00:00Z", endedAt: "2026-12-01T00:00:00Z" }).endedAt).toBeDefined();
    expect(validateTrackedUpload({ ...base(), startedAt: "2026-12-01T00:00:00Z", endedAt: "2026-12-03T00:00:00Z" }).ok).toBe(true);
  });

  it("rejects times beyond the run's span plus a minute", () => {
    const span = 600; // the sample runs 600 s
    const s = base();
    s.track = [[[span + 61, 0, 0, 0]]];
    expect(errorsFor(s).track).toBeDefined();
    const ok = base();
    ok.track = [[[span + 60, 0, 0, 0]]];
    expect(validateTrackedUpload(ok).ok).toBe(true);
    for (const patch of [{ startSec: 9_000_000_000_000_000, endSec: 9_000_000_000_000_001 }, { endSec: span + 61 }, { startSec: -1 }]) {
      const f = base();
      f.fights[0] = { ...f.fights[0], ...patch };
      expect(errorsFor(f).fights).toBeDefined();
    }
  });

  it("rejects fights outside the world or with silly counts", () => {
    for (const patch of [{ x: 400001 }, { y: -400001 }, { z: 100001 }, { x: 1e200 }, { kills: 10001 }, { hits: 9e15 }, { kills: -1 }, { hits: 1.5 }]) {
      const f = base();
      f.fights[0] = { ...f.fights[0], ...patch };
      expect(errorsFor(f).fights).toBeDefined();
    }
    const ok = base();
    ok.fights[0] = { ...ok.fights[0], x: -400000, z: 100000, kills: 10000, hits: 10000 };
    expect(validateTrackedUpload(ok).ok).toBe(true);
  });

  it("rejects series values out of range", () => {
    for (const [key, v] of [["speedMph", 31], ["speedMph", -1], ["inclinePct", 16], ["inclinePct", -1]] as const) {
      const s = base();
      (s.series as unknown as Record<string, number[]>)[key][0] = v;
      expect(errorsFor(s).series).toBeDefined();
    }
  });

  it("accepts an old helper's heart rate, even out of range, and drops it", () => {
    for (const avgHr of [78, 20]) {
      const r = validateTrackedUpload({ ...base(), avgHr });
      expect(r.ok).toBe(true);
      expect(r.ok && "avgHr" in r.value).toBe(false);
    }
  });

  it("drops unknown fields", () => {
    const r = validateTrackedUpload({ ...base(), extra: 1 });
    expect(r.ok && "extra" in r.value).toBe(false);
  });
});
