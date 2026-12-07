# Skyrim Runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public site where Ryan logs treadmill runs as multi-stop journeys between Skyrim places; each run is drawn along the printed roads of the Skyrim paper map, next to training stats.

**Architecture:** Static map image in Leaflet `CRS.Simple`. Places and a road network (traced from the image by an offline Python script) live in JSON under `lib/`. Pure TS modules do routing (Dijkstra), Skyrim-miles scaling, metrics, stats and validation. Next.js route handlers serve runs publicly and gate writes with a passphrase-issued signed cookie; storage is Upstash Redis in production, a JSON file locally.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui, Leaflet 1.9 + react-leaflet 5, @upstash/redis, Vitest; Python 3 + Pillow + numpy + scipy for offline scripts.

**Spec:** `docs/superpowers/specs/2026-12-05-skyrim-runner-design.md`

## Global Constraints

- Base map: `public/skyrim-world-map.jpg`, 2048×1536. All coordinates are image pixels `[x, y]` from top-left. Leaflet: `pixelToLatLng(x, y) = [1536 - y, x]`.
- Units: miles and mph. Speed and pace are derived, never typed or stored.
- Places: exactly the 16 with printed icons. Capitals (9): `whiterun, solitude, windhelm, markarth, riften, falkreath, morthal, dawnstar, winterhold`. Towns (7): `riverwood, helgen, ivarstead, rorikstead, dragon-bridge, karthwasten, shors-stone`.
- No dots/diamonds on the map: the printed icons are the markers, layered above route lines.
- Route lines must sit on the printed roads (acceptance: no visible departure at normal zoom).
- Anyone can read; only the owner cookie can create/edit/delete.
- Env vars: `ADMIN_PASSPHRASE` (≥ 12 chars), `SESSION_SECRET`, and either `KV_REST_API_URL`+`KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN`.
- Theme: existing Skyrim theme in `app/globals.css` (`text-sky-gold`, `bg-sky-surface`, `border-sky-border`, `font-cinzel`, `font-fell`, …).
- Commits: only when Ryan asks (none are part of this plan).
- Tests: Vitest, `TZ=America/Los_Angeles`, run with `npm test`.

## Review Focus

1. **Run dates shown a day early** (parsing `"2026-12-04"` as UTC, then showing it in a US timezone) — dates must display and bucket into weeks by their calendar day. Pinned in Task 1 (`formatRunDate`) and Task 4 (`weeklyMiles`).
2. **Time typed in different shapes** (`"48:10"`, `"1:02:03"`, `"48"`, `"abc"`) — the first three parse; garbage gives a form error, never a NaN speed. Pinned in Task 1.
3. **Deployed to Vercel before the database is connected** — the API answers 503 "Database not configured" instead of crashing or silently losing a run. Pinned in Task 6.
4. **Bad stops from a tampered or stale request** (same stop twice in a row, unknown id, unconnected pair) — 400 with a message, never a crash or straight line. Pinned in Task 5; routing returns `null` for unknown ids (Task 3) and the UI skips such a route.
5. **Passphrase guessing on a public site** — wrong passphrase answers 401 only after a 1 s delay; an unset or < 12-char `ADMIN_PASSPHRASE` disables login (500). Pinned in Task 6.

---

### Task 1: Test tooling, core types, run metrics

**Files:**
- Modify: `package.json` (scripts `"test": "vitest run"`; devDeps `vitest`)
- Create: `vitest.config.mts` (node env, `@` → project root alias, `env: { TZ: "America/Los_Angeles" }`)
- Replace: `lib/types.ts`
- Create: `lib/run-metrics.ts`, `lib/run-metrics.test.ts`

**Interfaces:**
- Produces (`lib/types.ts`):
  ```ts
  export type PlaceKind = "capital" | "town";
  export interface Place { id: string; name: string; kind: PlaceKind; x: number; y: number; box: [number, number, number, number] } // box = icon bbox x0,y0,x1,y1
  export interface RoadNode { id: string; x: number; y: number }
  export interface RoadEdge { a: string; b: string; points: [number, number][] }
  export interface RoadNetwork { nodes: RoadNode[]; edges: RoadEdge[] }
  export interface RunInput { date: string; stops: string[]; durationSec: number; distanceMi: number; inclinePct?: number; calories?: number; avgHr?: number; notes?: string; color?: string }
  export interface Run extends Required<Pick<RunInput, "date" | "stops" | "durationSec" | "distanceMi">> { id: string; color: string; createdAt: string; inclinePct?: number; calories?: number; avgHr?: number; notes?: string }
  ```
- Produces (`lib/run-metrics.ts`): `speedMph(distanceMi: number, durationSec: number): number`, `paceSecPerMi(distanceMi: number, durationSec: number): number`, `formatDuration(sec: number): string`, `formatPace(secPerMi: number): string`, `parseDuration(text: string): number | null`, `formatRunDate(date: string): string`.

- [ ] **Step 1: Install Vitest, add config and `test` script.** Run: `npm i -D vitest` → exit 0.
- [ ] **Step 2: Write failing tests** in `lib/run-metrics.test.ts`:
  ```ts
  expect(speedMph(5.2, 2890)).toBeCloseTo(6.478, 3);
  expect(paceSecPerMi(5.2, 2890)).toBeCloseTo(555.77, 1);
  expect(formatDuration(2890)).toBe("48:10");
  expect(formatDuration(3723)).toBe("1:02:03");
  expect(formatPace(555.77)).toBe("9:16 /mi");
  expect(parseDuration("48:10")).toBe(2890);
  expect(parseDuration("1:02:03")).toBe(3723);
  expect(parseDuration("48")).toBe(2880);        // bare number = minutes
  expect(parseDuration(" 48:10 ")).toBe(2890);
  for (const bad of ["", "abc", "48:75", "1:60:00", "-5", "0", "0:00"]) expect(parseDuration(bad)).toBeNull();
  expect(formatRunDate("2026-12-04")).toBe("Dec 4, 2026");   // TZ is America/Los_Angeles: must not show Dec 3
  ```
- [ ] **Step 3: Run** `npm test` → FAIL (module not found).
- [ ] **Step 4: Implement** `lib/run-metrics.ts` and replace `lib/types.ts`. `formatRunDate` builds a local `Date(y, m-1, d)`, never `new Date("YYYY-MM-DD")`.
- [ ] **Step 5: Run** `npm test` → PASS.

---

### Task 2: Places, icon cut-outs, traced road network

**Files:**
- Create: `lib/places.json` (16 `Place` objects), `lib/places.ts` (typed export `PLACES: Place[]`, `PLACE_BY_ID: Record<string, Place>`, `CAPITAL_IDS: string[]`, `MAP_WIDTH = 2048`, `MAP_HEIGHT = 1536`)
- Create: `scripts/road-hints.json`, `scripts/trace_roads.py`, `scripts/extract_icons.py`
- Generate: `lib/road-network.json`, `public/icons/<placeId>.png`
- Create: `lib/road-network.ts` (typed export `ROAD_NETWORK: RoadNetwork`), `lib/road-network.test.ts`
- Delete: `lib/skyrim-data.ts` (superseded)

**Interfaces:**
- Consumes: `Place`, `RoadNetwork` types (Task 1).
- Produces: `PLACES`, `PLACE_BY_ID`, `CAPITAL_IDS`, `MAP_WIDTH`, `MAP_HEIGHT`, `ROAD_NETWORK`; icon files at `/icons/<id>.png` covering exactly `place.box`.

`scripts/road-hints.json` format:
```json
{ "junctions": [{ "id": "j-whiterun-south", "x": 0, "y": 0 }],
  "edges": [{ "a": "whiterun", "b": "j-whiterun-south", "hints": [[0, 0]] }] }
```
Place nodes use the place id and the place's `x, y` (icon center); junction ids start with `j-`.

`trace_roads.py` algorithm (the part a signature doesn't determine):
```
gray = image as float 0..255
cost = 1 + 50 * (gray / 255) ** 2          # dark printed lines cheap, parchment ~30x dearer (tune exponent/scale if paths stray)
for each edge: seq = [node(a), *hints, node(b)]
  for each consecutive (p, q): Dijkstra on 8-connected pixel grid inside bbox(p, q) padded 40px,
      step cost = cost[dest pixel] * (sqrt(2) if diagonal else 1); join legs without duplicate joints
  simplify with Douglas–Peucker, tolerance 1.0 px; force first/last point = node coords exactly
write lib/road-network.json {nodes, edges}
--preview OUTDIR: draw all edges (red, 2px) + node ids on the map; save full image and 3x3 zoomed crops at 2x
```
`extract_icons.py`: for each place, crop `box`; pixels with gray > 170 that connect (4-connectivity, `scipy.ndimage.label`) to the crop border become transparent; save RGBA PNG to `public/icons/<id>.png`.

- [ ] **Step 1: Measure places.** Overlay a labeled pixel grid on the map, view zoomed crops, record each icon's bbox and center in `lib/places.json`.
- [ ] **Step 2: Write failing network tests** in `lib/road-network.test.ts`:
  ```ts
  // every place is a node at its icon center
  for (const p of PLACES) expect(nodeById[p.id]).toMatchObject({ x: p.x, y: p.y });
  expect(PLACES).toHaveLength(16);
  // edges start/end exactly at their nodes, and reference known nodes
  for (const e of ROAD_NETWORK.edges) { expect(e.points[0]).toEqual([nodeById[e.a].x, nodeById[e.a].y]); expect(e.points.at(-1)).toEqual([nodeById[e.b].x, nodeById[e.b].y]); }
  // every node reachable from whiterun (BFS over edges)
  expect(reachableFrom("whiterun").size).toBe(ROAD_NETWORK.nodes.length);
  ```
- [ ] **Step 3: Run** `npm test` → FAIL (files missing).
- [ ] **Step 4: Write hints** for every main road printed on the map (GameBanshee reference only for which places connect); add hints wherever a road runs beside a river or mountain stroke.
- [ ] **Step 5: Trace.** Run: `python scripts/trace_roads.py --preview <scratch>/preview` → writes `lib/road-network.json`, prints edge count.
- [ ] **Step 6: Visual check.** View every preview crop; any segment off its printed road → add hints, re-run Step 5. Done when no segment visibly leaves its road.
- [ ] **Step 7: Cut icons.** Run: `python scripts/extract_icons.py` → 16 PNGs in `public/icons/`; view several to confirm transparent background, emblem intact.
- [ ] **Step 8: Run** `npm test` → PASS.

---

### Task 3: Routing

**Files:**
- Create: `lib/routing.ts`, `lib/routing.test.ts`

**Interfaces:**
- Consumes: `RoadNetwork`, `ROAD_NETWORK`, `PLACE_BY_ID`.
- Produces:
  ```ts
  export interface Route { points: [number, number][]; lengthPx: number; placeIds: string[] } // placeIds: places on the path in order, consecutive duplicates removed
  export function shortestPath(net: RoadNetwork, from: string, to: string): Route | null;
  export function routeForStops(net: RoadNetwork, stops: string[]): Route | null; // null if < 2 stops, unknown id, or any leg unreachable
  ```
  Edge length = sum of segment lengths of its `points`; traversing b→a uses reversed points. A module-level `WeakMap` cache of the adjacency per network is fine.

- [ ] **Step 1: Write failing tests** using a fixture network (A–B–C in a line plus a long A–C detour; D isolated):
  ```ts
  expect(shortestPath(fx, "A", "C")!.placeIds).toEqual(["A", "B", "C"]);
  expect(shortestPath(fx, "C", "A")!.points[0]).toEqual(nodeC);     // reversed traversal
  expect(shortestPath(fx, "A", "D")).toBeNull();
  expect(shortestPath(fx, "A", "nope")).toBeNull();
  const r = routeForStops(fx, ["A", "C", "B"]); expect(r!.lengthPx).toBeCloseTo(lenAB + lenBC + lenBC);
  expect(r!.points.length).toBe(uniqueJoinedCount);                 // no duplicated joint points
  expect(routeForStops(fx, ["A"])).toBeNull();
  // real network
  expect(routeForStops(ROAD_NETWORK, ["whiterun", "riverwood", "helgen", "falkreath"])).not.toBeNull();
  ```
  (Placeholders like `lenAB` are values the test computes from the fixture.) For fixture place-id detection, `placeIds` includes any node id that is in the supplied `placeIds` set — make `shortestPath`/`routeForStops` treat a node as a place when it's not prefixed `j-`.
- [ ] **Step 2: Run** `npm test -- routing` → FAIL.
- [ ] **Step 3: Implement** Dijkstra with a binary heap or simple array scan (≤ ~100 nodes).
- [ ] **Step 4: Run** `npm test -- routing` → PASS.

---

### Task 4: Skyrim miles and stats

**Files:**
- Create: `lib/skyrim-miles.ts`, `lib/skyrim-miles.test.ts`, `lib/stats.ts`, `lib/stats.test.ts`

**Interfaces:**
- Consumes: `shortestPath`, `routeForStops`, `ROAD_NETWORK`, `CAPITAL_IDS`, `Run`.
- Produces:
  ```ts
  export const CAPITAL_ROAD_MILES: [string, string, number][]; // 36 pairs, below
  export function fitMilesPerPixel(net: RoadNetwork, pairs: [string, string, number][]): number; // least squares through origin: Σ(m·p)/Σ(p²)
  export function milesPerPixel(): number;                    // memoized fit on ROAD_NETWORK
  export function skyrimMiles(lengthPx: number): number;
  export interface Summary { runs: number; distanceMi: number; durationSec: number; paceSecPerMi: number | null; skyrimMi: number; holdsVisited: number }
  export function summarize(runs: Run[]): Summary;            // holdsVisited = distinct capitals on any run's route placeIds; runs with null routes still count toward distance/time
  export function weeklyMiles(runs: Run[], today: Date, weeks?: number): { weekStart: string; miles: number }[]; // default 8, weeks start Monday, oldest first, by run.date calendar day
  ```
  `CAPITAL_ROAD_MILES` (road miles from the travel-times post):
  ```
  whiterun: markarth 49, solitude 60.9, morthal 62.67, dawnstar 39.1, winterhold 48.3, windhelm 40.17, falkreath 36.63, riften 65.02
  solitude: markarth 50.18, falkreath 96.24, morthal 26.26, dawnstar 47.59, winterhold 88.58, windhelm 84.34, riften 110.97
  markarth: morthal 59.49, dawnstar 76.09, winterhold 121.8, windhelm 87.88, riften 97.42, falkreath 41.23
  morthal: dawnstar 16.6, winterhold 62.31, windhelm 53.72, riften 131.11, falkreath 60.2
  dawnstar: winterhold 40.99, windhelm 38.29, riften 74.92, falkreath 63.26
  winterhold: windhelm 28.5, riften 59.84, falkreath 76.33
  windhelm: riften 27.8, falkreath 74.09
  riften: falkreath 51.95
  ```

- [ ] **Step 1: Write failing tests:**
  ```ts
  expect(CAPITAL_ROAD_MILES).toHaveLength(36);
  expect(fitMilesPerPixel(fx, [["A","B", 2*lenAB], ["B","C", 2*lenBC]])).toBeCloseTo(2);
  // real network sanity: the traced roads agree with the post
  const errs = CAPITAL_ROAD_MILES.map(([a,b,m]) => Math.abs(skyrimMiles(shortestPath(ROAD_NETWORK,a,b)!.lengthPx) - m) / m);
  expect(median(errs)).toBeLessThan(0.2);
  // stats
  const s = summarize([run({distanceMi: 3, durationSec: 1800, stops:["whiterun","riverwood"]}), run({distanceMi: 2, durationSec: 1200, stops:["whiterun","windhelm"]})]);
  expect(s).toMatchObject({ runs: 2, distanceMi: 5, durationSec: 3000, paceSecPerMi: 600, holdsVisited: 2 });
  expect(summarize([]).paceSecPerMi).toBeNull();
  expect(summarize([run({stops:["whiterun","gone-place"]})]).runs).toBe(1);          // stale stop doesn't crash
  const w = weeklyMiles([run({date:"2026-11-30", distanceMi: 4}), run({date:"2026-12-06", distanceMi: 1})], new Date(2026, 11, 6));
  expect(w).toHaveLength(8); expect(w.at(-1)).toEqual({ weekStart: "2026-11-30", miles: 5 }); // Mon Nov 30 – Sun Dec 6
  ```
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement** both modules.
- [ ] **Step 4: Run** `npm test` → PASS. If the median-error test fails, the network is missing or misrouting main roads: fix hints in Task 2, re-trace, re-run.

---

### Task 5: Run validation and colors

**Files:**
- Create: `lib/run-validation.ts`, `lib/run-validation.test.ts`
- Replace: `lib/run-colors.ts`

**Interfaces:**
- Consumes: `RunInput`, `PLACE_BY_ID`, `routeForStops`, `ROAD_NETWORK`.
- Produces:
  ```ts
  export type Validation = { ok: true; value: RunInput } | { ok: false; errors: Record<string, string> };
  export function validateRunInput(input: unknown): Validation;
  export const RUN_COLORS: string[];                 // replaces DEFAULT_COLORS
  export function colorForIndex(i: number): string;  // RUN_COLORS[i % length]
  ```
  Rules (field → message key): `date` valid `YYYY-MM-DD`; `stops` ≥ 2 known ids, no two consecutive equal, route exists; `durationSec` integer 1–86400; `distanceMi` > 0 and ≤ 100; `inclinePct` −5..40; `calories` integer 0..10000; `avgHr` integer 30..250; `notes` ≤ 1000 chars (trimmed; empty → omitted); `color` `#rrggbb` if present. Unknown keys dropped.
  `RUN_COLORS` (dark, saturated, readable on parchment): `#9b1c1c, #1f4e9c, #1d6b3a, #5b2a86, #b5530f, #0f6e6e, #8e1b5c, #3b2412, #a07a00, #2f5d8a`.

- [ ] **Step 1: Write failing tests:**
  ```ts
  const good = { date: "2026-12-04", stops: ["whiterun","riverwood"], durationSec: 2890, distanceMi: 5.2 };
  expect(validateRunInput(good)).toEqual({ ok: true, value: good });
  expect(err({ ...good, stops: ["whiterun"] })).toHaveProperty("stops");
  expect(err({ ...good, stops: ["whiterun","whiterun"] })).toHaveProperty("stops");
  expect(err({ ...good, stops: ["whiterun","atlantis"] })).toHaveProperty("stops");
  expect(err({ ...good, date: "2026-02-30" })).toHaveProperty("date");
  expect(err({ ...good, distanceMi: 0 })).toHaveProperty("distanceMi");
  expect(err({ ...good, durationSec: NaN })).toHaveProperty("durationSec");
  expect(err({ ...good, avgHr: 400 })).toHaveProperty("avgHr");
  expect(ok({ ...good, notes: "   ", evil: 1 })).toEqual(good);
  expect(err(null)).toBeTruthy();
  expect(colorForIndex(10)).toBe(RUN_COLORS[0]);
  ```
- [ ] **Step 2: Run** `npm test -- run-validation` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -- run-validation` → PASS.

---

### Task 6: Owner auth, run storage, API routes

**Files:**
- Create: `lib/server/auth.ts`, `lib/server/auth.test.ts`
- Create: `lib/server/run-store.ts` (interface + `getRunStore()`), `lib/server/run-store-file.ts`, `lib/server/run-store-redis.ts`, `lib/server/run-store.test.ts`
- Create: `app/api/runs/route.ts`, `app/api/runs/[id]/route.ts`, `app/api/login/route.ts`, `app/api/logout/route.ts`, `app/api/session/route.ts`, `app/api/api.test.ts`
- Modify: `package.json` (dep `@upstash/redis`), `.gitignore` (`/data/`)
- Create: `.env.example`

**Interfaces:**
- Produces (`auth.ts`): `OWNER_COOKIE = "sr_owner"`, `signSession(secret: string, nowMs: number): string` (token `"<expMs>.<hex HMAC-SHA256 of 'owner.<expMs>'>"`, exp = now + 365 days), `verifySession(token: string | undefined, secret: string, nowMs: number): boolean` (timing-safe), `checkPassphrase(input: string, expected: string | undefined): boolean` (false if expected unset or < 12 chars; compares SHA-256 digests timing-safely), `isOwner(req: NextRequest): boolean`.
- Produces (`run-store.ts`): `interface RunStore { list(): Promise<Run[]>; get(id: string): Promise<Run | null>; put(run: Run): Promise<void>; remove(id: string): Promise<boolean> }`, `class StoreNotConfiguredError extends Error`, `getRunStore(): RunStore` — Redis when either env pair is set; else if `process.env.VERCEL` throw `StoreNotConfiguredError`; else `FileRunStore(process.env.RUNS_FILE ?? "data/runs.json")`. Redis layout: hash `runs`, field = id, value = JSON.
- Produces (HTTP):
  - `GET /api/runs` → 200 `Run[]` sorted by `date` desc, then `createdAt` desc.
  - `POST /api/runs` (owner) → 201 `Run` (id = `crypto.randomUUID()`, `createdAt` now, `color` = input color or `colorForIndex(existingCount)`); 400 `{ errors }`; 401 `{ error: "Not signed in" }`.
  - `PUT /api/runs/[id]` (owner) → 200 `Run` (keeps id, createdAt); 404; 400; 401. Next 16 signature: `(req: NextRequest, { params }: { params: Promise<{ id: string }> })`.
  - `DELETE /api/runs/[id]` (owner) → 204; 404; 401.
  - `POST /api/login` `{ passphrase }` → 204 + `Set-Cookie sr_owner` (httpOnly, `secure` in production, sameSite lax, path `/`, maxAge 1 year); wrong → 401 after `await delay(1000)`; passphrase not configured → 500 `{ error: "Owner login not configured" }`.
  - `POST /api/logout` → 204, cookie cleared. `GET /api/session` → `{ owner: boolean }`.
  - Any `StoreNotConfiguredError` → 503 `{ error: "Database not configured" }`.

- [ ] **Step 1: Write failing tests:**
  ```ts
  // auth
  const t = signSession("s3cret", 1_000); expect(verifySession(t, "s3cret", 2_000)).toBe(true);
  expect(verifySession(t, "other", 2_000)).toBe(false);
  expect(verifySession(t, "s3cret", 1_000 + 366 * 864e5)).toBe(false);
  expect(verifySession("garbage", "s3cret", 0)).toBe(false); expect(verifySession(undefined, "s3cret", 0)).toBe(false);
  expect(checkPassphrase("correct horse battery", "correct horse battery")).toBe(true);
  expect(checkPassphrase("short", "short")).toBe(false);             // < 12 chars disabled
  expect(checkPassphrase("x", undefined)).toBe(false);
  // file store round trip (RUNS_FILE in a temp dir)
  await store.put(run1); expect(await store.get(run1.id)).toEqual(run1); expect(await store.remove(run1.id)).toBe(true); expect(await store.list()).toEqual([]);
  // not configured on Vercel
  vi.stubEnv("VERCEL", "1"); expect(() => getRunStore()).toThrow(StoreNotConfiguredError);
  // API (RUNS_FILE temp, ADMIN_PASSPHRASE/SESSION_SECRET stubbed); call exported handlers with new NextRequest(...)
  expect((await GET()).status).toBe(200);
  expect((await POST(req("POST", good))).status).toBe(401);
  const login = await loginPOST(req("POST", { passphrase: PASS })); expect(login.status).toBe(204); const cookie = login.cookies.get("sr_owner")!.value;
  const created = await POST(req("POST", good, cookie)); expect(created.status).toBe(201);
  expect((await POST(req("POST", { ...good, stops: ["whiterun","whiterun"] }, cookie))).status).toBe(400);
  expect((await PUT(req("PUT", { ...good, distanceMi: 6 }, cookie), ctx(id))).status).toBe(200);
  expect((await DELETE(req("DELETE", null, cookie), ctx("missing"))).status).toBe(404);
  // slow failure (fake timers): wrong passphrase resolves only after 1000 ms
  vi.useFakeTimers(); const p = loginPOST(req("POST", { passphrase: "wrong wrong wrong" })); await vi.advanceTimersByTimeAsync(999); /* still pending */ await vi.advanceTimersByTimeAsync(1); expect((await p).status).toBe(401);
  // 503 when store not configured
  vi.stubEnv("VERCEL", "1"); vi.stubEnv("RUNS_FILE", ""); expect((await GET()).status).toBe(503);
  ```
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Install** `npm i @upstash/redis` → exit 0. **Implement** auth, stores, routes; `.env.example` lists the env vars with comments; `.gitignore` adds `/data/`.
- [ ] **Step 4: Run** `npm test` → PASS.

---

### Task 7: Map

**Files:**
- Create: `lib/coords.ts` (`pixelToLatLng(x: number, y: number): [number, number]`, `IMAGE_BOUNDS: [[number, number], [number, number]] = [[0, 0], [1536, 2048]]`)
- Create: `components/map/SkyrimMap.tsx` (`next/dynamic(() => import("./SkyrimMapInner"), { ssr: false })`), `components/map/SkyrimMapInner.tsx`, `components/map/RunRoute.tsx`, `components/map/PlaceIcons.tsx`
- Modify: `app/globals.css` (map/icon/route styles; remove leftover Leaflet rules that conflict)

**Interfaces:**
- Consumes: `PLACES`, `ROAD_NETWORK`, `routeForStops`, `Run`, `Route`.
- Produces:
  ```ts
  export interface MapRun { id: string; color: string; route: Route; emphasis: "newest" | "normal" | "dim" | "selected" }
  export interface SkyrimMapProps {
    runs: MapRun[];
    previewRoute?: Route | null;        // run form preview, drawn dashed
    highlightPlaceIds: string[];        // icons that glow
    onPlaceClick?: (placeId: string) => void;
    focusRoute?: Route | null;          // fit map to this route when it changes
  }
  ```
  Behavior: `CRS.Simple`, base `ImageOverlay` `/skyrim-world-map.jpg` on `IMAGE_BOUNDS`, `fitBounds` on load, `maxBounds` = image bounds, `zoomSnap: 0.25`, maxZoom = fit zoom + 2. Routes: per run a halo polyline (`#f3e6c4`, weight 9, opacity 0.7) under a core polyline (run color, weight 5); `normal` opacity 0.6, `dim` 0.25, `newest`/`selected` 1. Icons: custom pane `icons` (zIndex 450, above routes); each place is `L.imageOverlay("/icons/<id>.png", box bounds, { interactive: true, className })` with a tooltip of the place name; class `place-icon`, plus `is-lit` when in `highlightPlaceIds` (CSS `filter: drop-shadow(0 0 3px #e8c96a) drop-shadow(0 0 8px rgba(232,201,106,.7))`), hover brightens and shows pointer.

- [ ] **Step 1: Implement** the files above, with a temporary page rendering two sample routes (`["whiterun","riverwood","helgen","falkreath"]`, `["whiterun","windhelm"]`).
- [ ] **Step 2: Verify build:** `npm run build` → succeeds; `npm run lint` → no errors.
- [ ] **Step 3: Verify visually:** `npm run dev`, headless Edge screenshot (`msedge --headless=new --screenshot=<scratch>/map.png --window-size=1600,1000 http://localhost:3000`), view it: icons sit over printed icons exactly (no offset ghosting), routes run under icons and along roads, glow visible on stops.

---

### Task 8: Data hooks, sidebar, run form, owner sign-in, page

**Files:**
- Create: `hooks/useRuns.ts`, `hooks/useOwner.ts`
- Create: `components/layout/AppHeader.tsx`, `components/sidebar/StatsPanel.tsx`, `components/sidebar/WeeklyChart.tsx`, `components/sidebar/RunList.tsx`, `components/sidebar/OwnerSignIn.tsx`, `components/forms/RunForm.tsx`
- Add shadcn: `npx shadcn@latest add button input label select textarea` → `components/ui/*`
- Replace: `app/page.tsx`
- Modify: `app/layout.tsx` (only if fonts/metadata need it)

**Interfaces:**
- Consumes: everything above; HTTP API from Task 6.
- Produces:
  ```ts
  useRuns(): { runs: Run[]; loading: boolean; error: string | null; createRun(i: RunInput): Promise<{ errors?: Record<string, string> }>; updateRun(id: string, i: RunInput): Promise<{ errors?: Record<string, string> }>; deleteRun(id: string): Promise<void> }
  useOwner(): { isOwner: boolean; login(passphrase: string): Promise<boolean>; logout(): Promise<void> }
  RunForm props: { initial?: Run; stops: string[]; onStopsChange(stops: string[]): void; onSubmit(i: RunInput): Promise<{ errors?: Record<string, string> }>; onCancel(): void }
  ```
  Page state: `hiddenIds: Set<string>`, `selectedRunId: string | null`, `form: { mode: "closed" } | { mode: "create" } | { mode: "edit"; runId: string }`, `formStops: string[]` (lifted so map clicks append: ignore a click equal to the last stop). Map runs = visible runs with non-null routes; newest (first in list) gets `newest`; when a run is selected, it's `selected` and the rest `dim`. `highlightPlaceIds` = form open ? `formStops` : union of visible runs' stops.
  Layout: header (title "Skyrim Runner", headline `N runs · X mi · Y Skyrim miles`, "+ Log Run" only when owner); map fills left; right sidebar 320px (stacks under the map below `md`): StatsPanel tiles (miles run, time, avg pace, holds visited `n / 9`, Skyrim miles), WeeklyChart (8 bars, CSS), RunList (swatch, stops joined with " → ", `formatRunDate`, distance, `formatDuration`, speed `x.x mph`, incline if set; eye toggle; click selects and focuses; owner: edit, delete with `confirm()`; a run whose route is null shows "route unavailable" and is skipped on the map). When the form is open it replaces StatsPanel/RunList. RunForm: stop rows (select + remove), "+ stop" select, hint "or click icons on the map", date (default today, local), time text parsed by `parseDuration` (error "Use mm:ss or h:mm:ss"), distance, incline, calories, avg HR, notes, color swatches from `RUN_COLORS`; live readouts speed, pace, Skyrim miles of the preview route; server `errors` shown per field. OwnerSignIn at the sidebar bottom: "Owner" link → passphrase field + "Sign in"; signed in → "Sign out".

- [ ] **Step 1: Implement** hooks, components, page.
- [ ] **Step 2: Verify:** `npm test` → PASS; `npm run build` → succeeds; `npm run lint` → no errors.
- [ ] **Step 3: End-to-end check** against `npm run dev` with `.env.local` (`ADMIN_PASSPHRASE`, `SESSION_SECRET`, no Redis → file store): sign in via `curl` POST `/api/login`, POST a 4-stop run and a 2-stop run, GET `/api/runs` returns both; headless Edge screenshot shows both routes, stats and list; view it.

---

### Task 9: Cleanup and docs

**Files:**
- Replace: `README.md` (what it is; `npm i`, `.env.local`, `npm run dev`; deploy: Vercel project → Storage → Upstash Redis → set `ADMIN_PASSPHRASE`, `SESSION_SECRET`; how to re-trace roads with the scripts)
- Delete: leftover references to `hooks/useRunStore`, `lib/skyrim-data.ts`, old `DEFAULT_COLORS`

- [ ] **Step 1:** `grep -r "skyrim-data\|useRunStore\|DEFAULT_COLORS" app components hooks lib` → no matches.
- [ ] **Step 2:** `npm test && npm run build && npm run lint` → all succeed.
