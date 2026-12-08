# Postgres run store and local run archive — design

**Date:** 2026-12-08. Follows the game-plugin plan; implements the follow-up recorded in the in-game run
tracker work ("switch the site to Postgres (Neon), and have the helper keep a local archive").

## Why

- The live site has no working store: `/api/runs` answers 503 "Database not configured", so neither the
  run form nor the tracker can save anything. The owner chose Postgres on Neon (Vercel Marketplace) over
  Upstash Redis because Redis felt like data could clear or be flaky. Neon is connected to the Vercel
  project for Production and Preview; it sets `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` and the
  `POSTGRES_*`/`PG*` set.
- The owner also wants every run the helper posts kept on the PC, independent of the site.

## Goals

1. The site stores runs and tracked-run details in Postgres whenever `DATABASE_URL` (or `POSTGRES_URL`)
   is set. Everything above the `RunStore` interface (`lib/server/run-store.ts`) is unchanged.
2. No migration step: the store creates its tables on first use (`CREATE TABLE IF NOT EXISTS`), once per
   server process.
3. Local development without a database keeps using the JSON file store (`RUNS_FILE` or
   `data/runs.json`); on Vercel without a database the API keeps answering 503.
4. The helper writes each run's upload payload to `<tracker dir>\archive\<run id>.json` before its first
   upload attempt, whether or not the upload then succeeds, and never deletes archive files.

## Non-goals

- Migrating data: nothing was ever stored (no database existed), so there's nothing to move.
- Keeping Redis as an option. The Redis store and `@upstash/redis` are removed; the owner doesn't want it.
- An archive viewer or re-upload tool. The archive is plain JSON a person (or a later tool) can read;
  the outbox already handles re-sending.

## Approaches considered

- **Store driver.** (a) `@neondatabase/serverless` `neon()` over HTTP: no connection pool to manage in
  serverless functions, one round trip per query — the standard for Neon on Vercel. (b) `pg` with a Pool:
  needs pool lifecycle care in serverless and the pooled URL. (c) An ORM (Drizzle/Prisma): more machinery
  than two key/JSON tables need. **Chosen: (a).**
- **Schema.** (a) Two tables, `runs(id text primary key, data jsonb not null)` and
  `run_details(id text primary key, data jsonb not null)` — a direct mirror of the two Redis hashes, so
  the store stays a thin key/value layer and the run shapes stay owned by `lib/types.ts` /
  `lib/tracked-types.ts`. (b) Normalized columns per run field: a migration every time a field changes,
  for no query the app needs. **Chosen: (a).**
- **Tests.** The store takes a small query function, so tests run the real SQL against PGlite
  (`@electric-sql/pglite`, Postgres compiled to WASM, in-process) and production passes Neon's. No
  network in tests, no mocks of SQL.
- **Archive timing.** Before the first upload attempt (chosen) vs after a successful upload: before means
  the archive also holds runs that never reach the site (key refused, site down), which is the point of a
  local copy.

## Decided details

- Store selection in `getRunStore()`: `DATABASE_URL || POSTGRES_URL` → Postgres; else on Vercel → 503
  (`StoreNotConfiguredError`); else the file store.
- `list()` returns runs ordered by id (callers already sort for display).
- `remove(id)` deletes the run and its detail; returns whether the run existed.
- Upserts: `INSERT … ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`.
- Archive file content is the exact payload dict the helper uploads, UTF-8 JSON (`ensure_ascii=False`).
  If writing it fails, the helper logs the error and carries on with the upload (the archive must never
  cost a run).
- The archive folder is documented in mod/README.md next to the other tracker-dir folders.

## Left to the builder

Exact SQL text, file and test names, and how the PGlite-backed contract tests are shared with the file
store's tests.

## Owner actions (outside code)

- Reset the Neon role password (it was pasted into a chat) and confirm Vercel's env vars follow, before
  real runs land.
