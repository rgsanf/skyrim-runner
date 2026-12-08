import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import { FileRunStore } from "./run-store-file";
import { StoreNotConfiguredError, getRunStore } from "./run-store";

const run1: Run = {
  id: "a1",
  date: "2026-12-04",
  stops: ["whiterun", "riverwood"],
  durationSec: 2890,
  distanceMi: 5.2,
  color: "#9b1c1c",
  createdAt: "2026-12-04T20:00:00.000Z",
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "runs-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("FileRunStore", () => {
  it("starts empty when the file doesn't exist", async () => {
    expect(await new FileRunStore(path.join(dir, "nested", "runs.json")).list()).toEqual([]);
  });

  it("round-trips a run", async () => {
    const store = new FileRunStore(path.join(dir, "runs.json"));
    await store.put(run1);
    expect(await store.get(run1.id)).toEqual(run1);
    expect(await store.list()).toEqual([run1]);
    await store.put({ ...run1, distanceMi: 6 });
    expect(await store.list()).toEqual([{ ...run1, distanceMi: 6 }]);
    expect(await store.remove(run1.id)).toBe(true);
    expect(await store.remove(run1.id)).toBe(false);
    expect(await store.list()).toEqual([]);
    expect(await store.get("missing")).toBeNull();
  });
});

describe("FileRunStore details", () => {
  const detail: TrackedDetail = {
    track: [[[0, 1, 2, 3], [5, 4, 5, 6]]],
    series: { stepSec: 5, speedMph: [5, 6], inclinePct: [1, 2] },
    fights: [{ startSec: 1, endSec: 2, x: 1, y: 2, z: 3, onMap: true, kills: 1, hits: 2 }],
    heightProfile: [{ tSec: 0, ft: 100 }],
  };

  it("putDetail then getDetail round-trips", async () => {
    const store = new FileRunStore(path.join(dir, "runs.json"));
    await store.putDetail("abc-123", detail);
    expect(await store.getDetail("abc-123")).toEqual(detail);
  });

  it("getDetail of unknown id is null", async () => {
    const store = new FileRunStore(path.join(dir, "runs.json"));
    expect(await store.getDetail("nope")).toBeNull();
  });

  it("remove deletes the detail too", async () => {
    const store = new FileRunStore(path.join(dir, "runs.json"));
    await store.put(run1);
    await store.putDetail(run1.id, detail);
    expect(await store.remove(run1.id)).toBe(true);
    expect(await store.getDetail(run1.id)).toBeNull();
  });

  it("rejects ids that could escape the details directory", async () => {
    const store = new FileRunStore(path.join(dir, "runs.json"));
    await expect(store.putDetail("../evil", detail)).rejects.toThrow();
    expect(await store.getDetail("../evil")).toBeNull();
  });
});

describe("getRunStore", () => {
  it("uses the file store locally", () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    expect(getRunStore()).toBeInstanceOf(FileRunStore);
  });

  it("refuses to fall back to a file on Vercel", () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    expect(() => getRunStore()).toThrow(StoreNotConfiguredError);
  });
});
