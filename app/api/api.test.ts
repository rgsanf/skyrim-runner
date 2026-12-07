import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run } from "@/lib/types";
import { POST as loginPOST } from "./login/route";
import { POST as logoutPOST } from "./logout/route";
import { DELETE, PUT } from "./runs/[id]/route";
import { GET, POST } from "./runs/route";
import { GET as sessionGET } from "./session/route";

const PASS = "correct horse battery staple";
const good = { date: "2026-12-04", stops: ["whiterun", "riverwood"], durationSec: 2890, distanceMi: 5.2 };

function req(method: string, body?: unknown, cookie?: string, url = "http://localhost/api/runs") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = `sr_owner=${cookie}`;
  return new NextRequest(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function signIn(): Promise<string> {
  const res = await loginPOST(req("POST", { passphrase: PASS }, undefined, "http://localhost/api/login"));
  expect(res.status).toBe(204);
  return res.cookies.get("sr_owner")!.value;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "api-"));
  vi.stubEnv("RUNS_FILE", path.join(dir, "runs.json"));
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("ADMIN_PASSPHRASE", PASS);
  vi.stubEnv("SESSION_SECRET", "test-secret");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("runs API", () => {
  it("lets anyone read runs", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it("refuses writes without the owner cookie", async () => {
    expect((await POST(req("POST", good))).status).toBe(401);
    expect((await POST(req("POST", good, "forged.cookie"))).status).toBe(401);
  });

  it("refuses edits and deletes without the owner cookie, leaving the run as it was", async () => {
    const run = (await (await POST(req("POST", good, await signIn()))).json()) as Run;
    for (const cookie of [undefined, "forged.cookie", `${Date.now() + 1e9}.${"0".repeat(64)}`]) {
      const url = `http://localhost/api/runs/${run.id}`;
      expect((await PUT(req("PUT", { ...good, distanceMi: 9 }, cookie, url), ctx(run.id))).status).toBe(401);
      expect((await DELETE(req("DELETE", undefined, cookie, url), ctx(run.id))).status).toBe(401);
    }
    expect(await (await GET()).json()).toEqual([run]);
  });

  it("creates, lists newest first, updates and deletes for the owner", async () => {
    const cookie = await signIn();

    const created = await POST(req("POST", good, cookie));
    expect(created.status).toBe(201);
    const run1 = (await created.json()) as Run;
    expect(run1).toMatchObject({ ...good, color: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
    expect(run1.id).toBeTruthy();

    const later = (await (await POST(req("POST", { ...good, date: "2026-12-05" }, cookie))).json()) as Run;
    expect(later.color).not.toBe(run1.color); // next palette color

    const list = (await (await GET()).json()) as Run[];
    expect(list.map((r) => r.id)).toEqual([later.id, run1.id]);

    const updated = await PUT(req("PUT", { ...good, distanceMi: 6 }, cookie), ctx(run1.id));
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ id: run1.id, createdAt: run1.createdAt, distanceMi: 6, color: run1.color });

    expect((await DELETE(req("DELETE", undefined, cookie), ctx(run1.id))).status).toBe(204);
    expect((await (await GET()).json()) as Run[]).toHaveLength(1);
  });

  it("answers 400 with field errors for a bad run", async () => {
    const cookie = await signIn();
    const res = await POST(req("POST", { ...good, stops: ["whiterun", "whiterun"] }, cookie));
    expect(res.status).toBe(400);
    expect((await res.json()).errors).toHaveProperty("stops");
  });

  it("answers 400 for a body that isn't JSON", async () => {
    const cookie = await signIn();
    const bad = new NextRequest("http://localhost/api/runs", {
      method: "POST",
      headers: { cookie: `sr_owner=${cookie}` },
      body: "{not json",
    });
    expect((await POST(bad)).status).toBe(400);
  });

  it("answers 404 for a run that doesn't exist", async () => {
    const cookie = await signIn();
    expect((await PUT(req("PUT", good, cookie), ctx("missing"))).status).toBe(404);
    expect((await DELETE(req("DELETE", undefined, cookie), ctx("missing"))).status).toBe(404);
  });

  it("answers 503 when deployed without a database", async () => {
    vi.stubEnv("VERCEL", "1");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Database not configured" });
  });
});

describe("owner sign-in", () => {
  it("reports whether you're signed in", async () => {
    expect(await (await sessionGET(req("GET"))).json()).toEqual({ owner: false });
    const cookie = await signIn();
    expect(await (await sessionGET(req("GET", undefined, cookie))).json()).toEqual({ owner: true });
  });

  it("sets a long-lived httpOnly cookie", async () => {
    const res = await loginPOST(req("POST", { passphrase: PASS }, undefined, "http://localhost/api/login"));
    const c = res.cookies.get("sr_owner")!;
    expect(c.httpOnly).toBe(true);
    expect(c.maxAge).toBe(365 * 24 * 60 * 60);
  });

  it("answers a wrong passphrase only after a one-second delay", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    let settled = false;
    const p = loginPOST(req("POST", { passphrase: "wrong wrong wrong" }, undefined, "http://localhost/api/login")).then((r) => {
      settled = true;
      return r;
    });
    // let the handler read its body (real I/O) and reach its delay before moving the clock
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await p).status).toBe(401);
  });

  it("is disabled when the passphrase isn't configured", async () => {
    vi.stubEnv("ADMIN_PASSPHRASE", "");
    const res = await loginPOST(req("POST", { passphrase: "" }, undefined, "http://localhost/api/login"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Owner login not configured" });
  });

  it("signs out by clearing the cookie", async () => {
    const res = await logoutPOST();
    expect(res.status).toBe(204);
    expect(res.cookies.get("sr_owner")?.value).toBe("");
  });
});
