import { describe, expect, it } from "vitest";
import { redrawText, redrawTrackedRuns } from "./redraw";

const answer = (status: number, body: unknown): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;

describe("redrawTrackedRuns", () => {
  it("posts to rederive and counts what was redrawn and skipped", async () => {
    let called: [string, RequestInit | undefined] | null = null;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      called = [url, init];
      return new Response(JSON.stringify({ updated: 2, skipped: ["x"] }), { status: 200 });
    }) as typeof fetch;
    await expect(redrawTrackedRuns(fetchImpl)).resolves.toEqual({ updated: 2, skipped: 1 });
    expect(called).toEqual(["/api/tracked-runs/rederive", { method: "POST" }]);
  });

  it("asks the owner to sign in again on 401", async () => {
    await expect(redrawTrackedRuns(answer(401, { error: "Not signed in" }))).rejects.toThrow("Sign in again to redraw runs");
  });

  it("passes on the server's reason for other failures", async () => {
    await expect(redrawTrackedRuns(answer(503, { error: "No database configured" }))).rejects.toThrow("No database configured");
    await expect(redrawTrackedRuns(answer(500, null))).rejects.toThrow("Couldn't redraw runs (error 500)");
  });

  it("rejects when the server can't be reached", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await expect(redrawTrackedRuns(down)).rejects.toThrow("Couldn't reach the server");
  });
});

describe("redrawText", () => {
  it("counts the runs, with skipped ones only when there are any", () => {
    expect(redrawText({ updated: 3, skipped: 0 })).toBe("Redrew 3 runs");
    expect(redrawText({ updated: 1, skipped: 0 })).toBe("Redrew 1 run");
    expect(redrawText({ updated: 2, skipped: 1 })).toBe("Redrew 2 runs · 1 skipped");
  });
});
