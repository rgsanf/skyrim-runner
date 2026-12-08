# Postgres Run Store and Local Run Archive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Runs and tracked-run details persist in Neon Postgres on the live site, and the helper keeps a local JSON copy of every run it uploads.

**Architecture:** A `PostgresRunStore` implements the existing `RunStore` interface over two key/JSONB tables, talking to Postgres through an injected query function (Neon's HTTP driver in production, PGlite in tests). The helper writes the upload payload to `archive/` in its tracker folder before the first upload attempt.

**Tech Stack:** Next.js 16 route handlers, TypeScript, vitest, `@neondatabase/serverless`, `@electric-sql/pglite` (dev); Python 3 helper with pytest.

**Spec:** docs/superpowers/specs/2026-12-08-postgres-store-and-archive-design.md

## Global Constraints

- Store selection: `DATABASE_URL || POSTGRES_URL` → Postgres; else `process.env.VERCEL` → throw `StoreNotConfiguredError`; else `FileRunStore(process.env.RUNS_FILE || data/runs.json)`.
- Tables: `runs(id text primary key, data jsonb not null)`, `run_details(id text primary key, data jsonb not null)`, created with `CREATE TABLE IF NOT EXISTS` once per process, before the first query.
- Remove `lib/server/run-store-redis.ts` and the `@upstash/redis` dependency; no Redis env var is read anywhere.
- No secrets in code, tests, logs or commits. Tests never touch the network or a real database.
- Archive: `<tracker dir>/archive/<run id>.json`, the exact upload payload, written before the first upload attempt; a failed write is logged and never stops the upload; archive files are never deleted.

## Review Focus

1. A run JSON with nested arrays/objects and floats (a tracked run's detail can hold thousands of points) round-trips through JSONB unchanged.
2. Two requests in one process both reach the store before the schema exists: tables are created once, neither request fails.
3. `remove` of a missing id returns false and doesn't throw; removing a run also removes its detail.
4. The helper's archive folder can't be created (e.g. a file named `archive` exists): the run still uploads and stays in the outbox as before.
5. A run id that is unsafe as a filename can't reach the archive (ids come from the helper's own generator — confirm and test).

---

### Task 1: Postgres run store (site)

**Files:**
- Create: `lib/server/run-store-postgres.ts`
- Modify: `lib/server/run-store.ts` (selection), `package.json`/`package-lock.json` (deps), `README.md` (Storage row and any Upstash/Redis setup text), `lib/server/run-store.test.ts`
- Delete: `lib/server/run-store-redis.ts`

**Interfaces:**
- Consumes: `RunStore`, `StoreNotConfiguredError` (lib/server/run-store.ts); `Run` (lib/types.ts); `TrackedDetail` (lib/tracked-types.ts).
- Produces: `type Query = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>`; `class PostgresRunStore implements RunStore { constructor(query: Query) }`; `function neonQuery(url: string): Query`.

- [ ] **Step 1:** `npm i @neondatabase/serverless` and `npm i -D @electric-sql/pglite`; `npm uninstall @upstash/redis`. Read the installed type definitions to confirm the parameterized-query call (`neon(url).query(text, params)` in v1.x) and PGlite's `db.query(text, params) → { rows }`.
- [ ] **Step 2: Write the failing tests** in `lib/server/run-store.test.ts`: one shared contract (`describe.each` over FileRunStore and PostgresRunStore backed by a fresh in-memory PGlite per test) covering: empty list; put/get/list round-trip; put replaces; remove returns true then false, and removes the detail; getDetail null when absent; putDetail/getDetail round-trip of a detail with a few thousand nested points and float values; list ordered by id. Postgres-only: two concurrent first calls (`Promise.all([store.list(), store.put(run)])`) on a fresh database both succeed. Selection: `DATABASE_URL` set → `PostgresRunStore`; `POSTGRES_URL` alone → `PostgresRunStore`; neither + `VERCEL` → throws `StoreNotConfiguredError`; neither → `FileRunStore`. Remove the Redis-selection tests.
- [ ] **Step 3:** Run `npx vitest run lib/server/run-store.test.ts` — expect failures (module missing).
- [ ] **Step 4: Implement** `run-store-postgres.ts`: schema creation memoized per query function (a module-level `WeakMap<Query, Promise<void>>`), so concurrent first calls share one creation; upserts with `ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`, data passed as `JSON.stringify(...)` with a `$2::jsonb` cast; `list` `ORDER BY id`; `remove` deletes from both tables and returns whether the run existed (`RETURNING id`). `neonQuery(url)` wraps the Neon HTTP driver. Update `getRunStore()` and its doc comment.
- [ ] **Step 5:** Run the store tests, then the full suite (`npm test`), `npx tsc --noEmit`, `npx eslint .`, and `npx next build` — all clean.
- [ ] **Step 6:** Update README (storage row: "Postgres (Neon) tables `runs` and `run_details`, or a JSON file locally"; replace any Upstash/Redis setup steps with: connect Neon from the Vercel Marketplace, which sets `DATABASE_URL`; tables are created on first use).
- [ ] **Step 7: Commit** (path-limited to the files above).

### Task 2: Local run archive (helper)

**Files:**
- Modify: `mod/helper/srhelper/uploads.py` (write the archive in `Uploads.finish` once the payload is built and not None, before the outbox add/upload), `mod/README.md` (tracker-dir folders: `archive\` — every run the helper built, kept forever)
- Test: `mod/helper/tests/test_app.py` or a new `mod/helper/tests/test_archive.py` (follow the existing test style)

**Interfaces:**
- Consumes: `Uploads.finish(run_id, run)`, `self.d.tracker_dir`, `self._log_error(where, exc)`.
- Produces: files `<tracker_dir>/archive/<run_id>.json`.

- [ ] **Step 1: Write the failing tests:** a finished run produces `archive/<run_id>.json` equal (as parsed JSON) to the payload that was uploaded; the file exists even when the upload fails (site down) and when the key is refused (401); a run whose payload is None (no distance/time) writes no archive file; when `archive` exists as a regular file, the run is still added to the outbox and uploaded, and the error is logged once via `_log_error`; existing archive files are never removed by later runs or by outbox sends. Confirm where run ids come from and add a test that a run id is a safe filename (or document why it always is).
- [ ] **Step 2:** Run `python -m pytest -q` from `mod/helper` — the new tests fail.
- [ ] **Step 3: Implement** `_archive(run_id, payload)` (mkdir parents, write UTF-8 JSON with `ensure_ascii=False`, via a temp file + replace so a crash never leaves half a file; errors go to `_log_error("archiving a run", e)`), called once in `finish` before the outbox add.
- [ ] **Step 4:** Full helper suite green (`python -m pytest -q`), including `test_read_only.py` (Bluetooth stays read-only).
- [ ] **Step 5:** Update mod/README.md; rebuild the mod zip with `mod/build-mod.ps1` (runs the plugin tests and the helper `--selftest`).
- [ ] **Step 6: Commit** (path-limited to mod/helper and mod/README.md).
