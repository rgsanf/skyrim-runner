import { describe, expect, it } from "vitest";
import sample from "@/fixtures/tracked-run.sample.json";
import type { TrackedRunUpload } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import { buildTrackedRun, uploadFromStored } from "./tracked-derive";

const kept = { id: "r1", color: "#1f4e9c", createdAt: "2026-12-08T00:00:00.000Z", notes: "Windy" };
// An upload from the 0.1.0 helper still carries avgHr.
const oldUpload = { ...sample, avgHr: 128 } as unknown as TrackedRunUpload;

describe("buildTrackedRun", () => {
  it("drops heart rate from an old helper's upload", () => {
    expect(oldUpload).toHaveProperty("avgHr", 128);
    const { run } = buildTrackedRun(oldUpload, kept);
    expect(run).not.toHaveProperty("avgHr");
    expect(run.calories).toBe(95);
    expect(run.notes).toBe("Windy");
  });
});

describe("uploadFromStored", () => {
  it("leaves heart rate out when a stored run still has one", () => {
    const { run, detail } = buildTrackedRun(oldUpload, kept);
    const stored = { ...run, avgHr: 128 } as Run & { tracked: NonNullable<Run["tracked"]> };
    expect(uploadFromStored(stored, detail)).not.toHaveProperty("avgHr");
  });
});
