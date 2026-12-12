import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run } from "@/lib/types";
import { RUN_COLORS } from "@/lib/run-colors";
import { POST as loginPOST } from "./login/route";
import { POST as logoutPOST } from "./logout/route";
import { DELETE, PUT } from "./runs/[id]/route";
import { GET, POST } from "./runs/route";
import { GET as sessionGET } from "./session/route";
import { GET as detailGET } from "./runs/[id]/detail/route";
import { PUT as uploadPUT } from "./tracked-runs/[id]/route";
import { POST as rederivePOST } from "./tracked-runs/rederive/route";
import { getRunStore } from "@/lib/server/run-store";
import { UPLOAD_LIMITS } from "@/lib/tracked-types";
import { deriveTrackedInfo, heightProfile, townsPassed } from "@/lib/track";
import type { TrackedRunUpload } from "@/lib/tracked-types";
import sample from "@/fixtures/tracked-run.sample.json";

const PASS = "correct horse battery staple";
const KEY = "u".repeat(40);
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
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("POSTGRES_URL", "");
  vi.stubEnv("ADMIN_PASSPHRASE", PASS);
  vi.stubEnv("SESSION_SECRET", "test-secret");
  vi.stubEnv("UPLOAD_TOKEN", KEY);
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

  it("gives a new run the color after the newest run's, even after a deletion", async () => {
    const cookie = await signIn();
    vi.useFakeTimers({ toFake: ["Date"] });
    let minute = 0;
    const post = async () => {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 11, 12, minute++)));
      return (await (await POST(req("POST", good, cookie))).json()) as Run;
    };
    const first = await post();
    const second = await post();
    const third = await post();
    expect([first.color, second.color, third.color]).toEqual(RUN_COLORS.slice(0, 3));

    expect((await DELETE(req("DELETE", undefined, cookie), ctx(first.id))).status).toBe(204);
    expect((await post()).color).toBe(RUN_COLORS[3]); // counting the 2 left would repeat third's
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

const STOPS_LITERAL = ["whiterun"]; // pinned: what the sample fixture truly passes

describe("tracked upload API", () => {
  const ID = "3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b";
  const url = (id = ID) => `http://localhost/api/tracked-runs/${id}`;
  const upload = (body: unknown, key: string | null = KEY, id = ID, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { "content-type": "application/json", ...headers };
    if (key !== null) h.authorization = `Bearer ${key}`;
    return uploadPUT(
      new NextRequest(url(id), { method: "PUT", headers: h, body: typeof body === "string" ? body : JSON.stringify(body) }),
      ctx(id),
    );
  };
  const detail = (id: string) => detailGET(req("GET", undefined, undefined, `http://localhost/api/runs/${id}/detail`), ctx(id));

  it("answers 401 without or with a wrong key", async () => {
    for (const key of [null, "x".repeat(40)]) {
      const res = await upload(sample, key);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Bad upload key" });
    }
  });

  it("answers 500 when the upload key isn't configured", async () => {
    vi.stubEnv("UPLOAD_TOKEN", "");
    const res = await upload(sample);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Upload not configured" });
  });

  it("answers 400 for an id that isn't a lowercase UUID v4", async () => {
    for (const id of ["not-a-uuid", ID.toUpperCase(), "3f2b8c1e-5a4d-1e6f-8a9b-0c1d2e3f4a5b"]) {
      const res = await upload(sample, KEY, id);
      expect(res.status).toBe(400);
      expect((await res.json()).errors).toHaveProperty("id");
    }
  });

  it("answers 400 with errors for an invalid body", async () => {
    const res = await upload({ ...sample, distanceMi: -1 });
    expect(res.status).toBe(400);
    expect((await res.json()).errors).toHaveProperty("distanceMi");
    expect((await upload("{not json")).status).toBe(400);
  });

  it("answers 413 for a body that is too large", async () => {
    const byHeader = await upload(sample, KEY, ID, { "content-length": String(UPLOAD_LIMITS.bodyBytes + 1) });
    expect(byHeader.status).toBe(413);
    expect(await byHeader.json()).toEqual({ error: "Run too large" });
    const big = JSON.stringify({ pad: "é".repeat(UPLOAD_LIMITS.bodyBytes / 2 + 1) }); // under 2M chars, over 2M bytes
    expect(big.length).toBeLessThan(UPLOAD_LIMITS.bodyBytes);
    expect((await upload(big)).status).toBe(413);
  });

  it("stores a run and lists it without the heavy fields", async () => {
    const res = await upload(sample);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: ID });
    const list = (await (await GET()).json()) as Run[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: ID, kind: "tracked", date: sample.date, distanceMi: sample.distanceMi });
    const info = deriveTrackedInfo(sample as unknown as TrackedRunUpload);
    expect(list[0].tracked).toEqual(info);
    expect(list[0].stops).toEqual(townsPassed(info.pathGame!));
    expect(list[0].stops).toEqual(STOPS_LITERAL);
    expect(list[0]).not.toHaveProperty("track");
    expect(list[0]).not.toHaveProperty("series");
    expect(list[0].tracked).not.toHaveProperty("track");
    expect(JSON.stringify(list)).not.toContain(KEY);
  });

  it("keeps the owner's color, notes and createdAt on re-upload", async () => {
    const cookie = await signIn();
    await upload(sample);
    const first = ((await (await GET()).json()) as Run[])[0];
    const edit = await PUT(req("PUT", { color: "#123456", notes: "felt good" }, cookie), ctx(ID));
    expect(edit.status).toBe(200);
    await upload({ ...sample, distanceMi: sample.distanceMi + 1 });
    const list = (await (await GET()).json()) as Run[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      color: "#123456",
      notes: "felt good",
      createdAt: first.createdAt,
      distanceMi: sample.distanceMi + 1,
    });
  });

  it("serves the detail publicly, 404 for unknown", async () => {
    await upload(sample);
    const res = await detail(ID);
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d).toMatchObject({ track: sample.track, series: sample.series, fights: sample.fights });
    expect(d).toEqual({
      track: sample.track,
      series: sample.series,
      fights: sample.fights,
      heightProfile: heightProfile(sample.track as TrackedRunUpload["track"]),
    });
    expect((await detail("3f2b8c1e-5a4d-4e6f-8a9b-000000000000")).status).toBe(404);
  });

  it("lets the owner edit only notes and color of a tracked run", async () => {
    const cookie = await signIn();
    await upload(sample);
    const before = ((await (await GET()).json()) as Run[])[0];
    const res = await PUT(req("PUT", { stops: ["whiterun", "riverwood"], distanceMi: 99, notes: "n", color: "#abcdef" }, cookie), ctx(ID));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...before, notes: "n", color: "#abcdef" });
    expect((await PUT(req("PUT", { color: "red" }, cookie), ctx(ID))).status).toBe(400);
    expect((await PUT(req("PUT", { notes: "x" }, undefined), ctx(ID))).status).toBe(401);
    const cleared = (await (await PUT(req("PUT", {}, cookie), ctx(ID))).json()) as Run;
    expect(cleared.notes).toBeUndefined();
    expect(cleared.color).toBe("#abcdef");
  });

  it("deletes the run and its detail", async () => {
    const cookie = await signIn();
    await upload(sample);
    expect((await DELETE(req("DELETE", undefined, cookie), ctx(ID))).status).toBe(204);
    expect(await (await GET()).json()).toEqual([]);
    expect((await detail(ID)).status).toBe(404);
  });

  it("answers 503 without a database", async () => {
    vi.stubEnv("VERCEL", "1");
    expect((await upload(sample)).status).toBe(503);
  });

  it("refuses an id that belongs to a hand-logged run and leaves it alone", async () => {
    const cookie = await signIn();
    const made = await POST(req("POST", good, cookie));
    const manual = (await made.json()) as Run;
    const res = await upload(sample, KEY, manual.id);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ errors: { id: "This id belongs to a run logged by hand" } });
    const list = (await (await GET()).json()) as Run[];
    expect(list).toEqual([manual]);
    expect((await detail(manual.id)).status).toBe(404);
  });

  it("answers 413 when a count limit is exceeded", async () => {
    const points = { ...sample, track: [Array.from({ length: UPLOAD_LIMITS.trackPoints + 1 }, (_, i) => [i % 600, 19855, -7422, -3583])] };
    for (const body of [
      points,
      { ...sample, series: { stepSec: 5, speedMph: new Array(UPLOAD_LIMITS.seriesLength + 1).fill(5), inclinePct: new Array(UPLOAD_LIMITS.seriesLength + 1).fill(1) } },
      { ...sample, fights: Array.from({ length: UPLOAD_LIMITS.fights + 1 }, () => sample.fights[0]) },
    ]) {
      const res = await upload(body);
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: "Run too large" });
    }
    expect(await (await GET()).json()).toEqual([]);
  });

  it("accepts a three-hour run within the body limit", async () => {
    const n = 10800;
    const body = {
      ...sample,
      startedAt: "2026-12-07T10:00:00Z",
      endedAt: "2026-12-07T13:00:00Z",
      durationSec: n,
      distanceMi: 20,
      series: { stepSec: 5, speedMph: new Array(2160).fill(6), inclinePct: new Array(2160).fill(2) },
      track: [Array.from({ length: n }, (_, t) => [t, 19855 + (t % 400) * 3, -7422 - (t % 400) * 5, -3583])],
      fights: [],
    };
    expect(Buffer.byteLength(JSON.stringify(body), "utf8")).toBeLessThan(UPLOAD_LIMITS.bodyBytes);
    const res = await upload(body);
    expect(res.status).toBe(200);
    expect(((await (await GET()).json()) as Run[])[0].tracked?.pathGame?.length).toBeGreaterThan(0);
    expect((await detail(ID)).status).toBe(200);
  });

  it("stores an off-map run with an empty path and no stops", async () => {
    const offFight = { ...sample.fights[0], onMap: false };
    const res = await upload({ ...sample, track: [], fights: [offFight] });
    expect(res.status).toBe(200);
    const run = ((await (await GET()).json()) as Run[])[0];
    expect(run.tracked?.pathGame).toEqual([]);
    expect(run.stops).toEqual([]);
    expect(run.tracked?.fights[0].game).toBeNull();
    const d = await detail(ID);
    expect(d.status).toBe(200);
    expect((await d.json()).track).toEqual([]);
  });

  it("rounds the incline to one decimal", async () => {
    await upload({ ...sample, inclinePct: 3.0416666666666665 });
    expect(((await (await GET()).json()) as Run[])[0].inclinePct).toBe(3);
    await upload({ ...sample, inclinePct: 3.26 });
    expect(((await (await GET()).json()) as Run[])[0].inclinePct).toBe(3.3);
  });

  describe("rederive", () => {
    const rederive = (cookie?: string) => rederivePOST(req("POST", undefined, cookie, "http://localhost/api/tracked-runs/rederive"));

    it("restores derived values after they were corrupted, keeping the owner's edits", async () => {
      const cookie = await signIn();
      await upload(sample);
      await PUT(req("PUT", { color: "#123456", notes: "felt good" }, cookie), ctx(ID));
      const store = getRunStore();
      const good1 = (await store.get(ID))!;
      const goodDetail = (await store.getDetail(ID))!;
      await store.put({ ...good1, stops: ["markarth"], tracked: { ...good1.tracked!, pathGame: [[[1, 1], [2, 2]]], storyMi: 99 } });
      await store.putDetail(ID, { ...goodDetail, heightProfile: [] });

      const res = await rederive(cookie);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ updated: 1, skipped: [] });
      expect(await store.get(ID)).toEqual(good1);
      expect(await store.getDetail(ID)).toEqual(goodDetail);
    });

    it("skips tracked runs without detail and ignores manual runs", async () => {
      const cookie = await signIn();
      await upload(sample);
      const manual = (await (await POST(req("POST", good, cookie))).json()) as Run;
      const store = getRunStore();
      const run = (await store.get(ID))!;
      const orphan = "3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5c";
      await store.put({ ...run, id: orphan });
      const res = await rederive(cookie);
      expect(await res.json()).toEqual({ updated: 1, skipped: [orphan] });
      expect(await store.get(manual.id)).toEqual(manual);
    });

    it("brings an older run up to date, keeping notes and colour", async () => {
      const cookie = await signIn();
      const noKill = { ...sample.fights[0], startSec: 400, endSec: 420, kills: 0, hits: 3 };
      await upload({ ...sample, fights: [...sample.fights, noKill] });
      await PUT(req("PUT", { color: "#123456", notes: "felt good" }, cookie), ctx(ID));
      const store = getRunStore();
      const now = (await store.get(ID))!;
      // As a run uploaded before this change was stored: heart rate, in-game miles, every fight shown,
      // and its paper-map path and fight positions (the Canvas map's).
      const old = {
        ...now,
        avgHr: 128,
        tracked: {
          ...now.tracked!,
          inGameMi: 0.4,
          pathPx: [[[1, 1], [2, 2]]],
          fights: [...now.tracked!.fights.map((f) => ({ ...f, px: [1, 1] })), { startSec: 400, endSec: 420, px: null, kills: 0, hits: 3 }],
        },
      } as Run;
      await store.put(old);

      const res = await rederive(cookie);
      expect(await res.json()).toEqual({ updated: 1, skipped: [] });
      const after = (await store.get(ID))!;
      expect(after).toMatchObject({ color: "#123456", notes: "felt good" });
      expect(after).not.toHaveProperty("avgHr");
      expect(after.tracked).not.toHaveProperty("inGameMi");
      expect(after.tracked).not.toHaveProperty("pathPx");
      expect(after.tracked!.fights.map((f) => f.kills)).toEqual([2]);
      expect(after.tracked!.fights[0]).not.toHaveProperty("px");
      // The stored detail still keeps every fight that was uploaded.
      expect((await store.getDetail(ID))!.fights).toHaveLength(2);
    });

    it("answers 401 for anyone but the owner", async () => {
      await upload(sample);
      const res = await rederive();
      expect(res.status).toBe(401);
    });

    it("answers 503 without a database", async () => {
      const cookie = await signIn();
      vi.stubEnv("VERCEL", "1");
      expect((await rederive(cookie)).status).toBe(503);
    });
  });
});
