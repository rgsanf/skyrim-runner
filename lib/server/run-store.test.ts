import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import { PGlite } from "@electric-sql/pglite";
import { FileRunStore } from "./run-store-file";
import { PostgresRunStore, neonQuery, type Query } from "./run-store-postgres";
import { StoreNotConfiguredError, getRunStore, type RunStore } from "./run-store";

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

function pgliteQuery(db: PGlite): Query {
  return async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows;
}

const bigDetail = (): TrackedDetail => ({
  track: [
    Array.from({ length: 4000 }, (_, i) => [i, i * 0.1 + 0.30000000000000004, -(i + 1) / 7, 1e-7 * i]),
    [[1.5, 2.25, 3.125, 4.0625]],
  ],
  series: { stepSec: 5, speedMph: [5.1, 6.2], inclinePct: [1.5, -2.5] },
  fights: [{ startSec: 1, endSec: 2, x: 1.5, y: 2.5, z: 3.5, onMap: true, kills: 1, hits: 2 }],
  heightProfile: [{ tSec: 0, ft: 100.25 }],
});

type Factory = () => Promise<{ store: RunStore; close: () => Promise<void> }>;
const factories: [string, Factory][] = [
  [
    "FileRunStore",
    async () => ({ store: new FileRunStore(path.join(dir, "runs.json")), close: async () => {} }),
  ],
  [
    "PostgresRunStore",
    async () => {
      const db = new PGlite();
      return { store: new PostgresRunStore(pgliteQuery(db)), close: () => db.close() };
    },
  ],
];

describe.each(factories)("%s contract", (_name, make) => {
  let store: RunStore;
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ store, close } = await make());
  });
  afterEach(async () => {
    await close();
  });

  it("lists nothing when empty", async () => {
    expect(await store.list()).toEqual([]);
  });

  it("round-trips a run and replaces on put", async () => {
    await store.put(run1);
    expect(await store.get(run1.id)).toEqual(run1);
    expect(await store.list()).toEqual([run1]);
    await store.put({ ...run1, distanceMi: 6 });
    expect(await store.list()).toEqual([{ ...run1, distanceMi: 6 }]);
  });

  it("get of an unknown id is null", async () => {
    expect(await store.get("missing")).toBeNull();
  });

  it("remove returns true then false, and removes the detail", async () => {
    await store.put(run1);
    await store.putDetail(run1.id, bigDetail());
    expect(await store.remove(run1.id)).toBe(true);
    expect(await store.remove(run1.id)).toBe(false);
    expect(await store.get(run1.id)).toBeNull();
    expect(await store.getDetail(run1.id)).toBeNull();
  });

  it("getDetail is null when absent", async () => {
    expect(await store.getDetail("nope")).toBeNull();
  });

  it("round-trips a large detail with floats unchanged", async () => {
    const d = bigDetail();
    await store.putDetail("big-1", d);
    expect(await store.getDetail("big-1")).toEqual(d);
    await store.putDetail("big-1", { ...d, heightProfile: [] });
    expect((await store.getDetail("big-1"))?.heightProfile).toEqual([]);
  });
});

describe("PostgresRunStore ordering", () => {
  it("lists in id order", async () => {
    const db = new PGlite();
    const store = new PostgresRunStore(pgliteQuery(db));
    await store.put({ ...run1, id: "c3" });
    await store.put({ ...run1, id: "a1" });
    await store.put({ ...run1, id: "b2" });
    expect((await store.list()).map((r) => r.id)).toEqual(["a1", "b2", "c3"]);
    await db.close();
  });
});

describe("PostgresRunStore first use", () => {
  it("concurrent first calls both succeed and create the schema once", async () => {
    const db = new PGlite();
    const calls: string[] = [];
    const query: Query = async (text, params) => {
      calls.push(text);
      return pgliteQuery(db)(text, params);
    };
    const store = new PostgresRunStore(query);
    const [list] = await Promise.all([store.list(), store.put(run1)]);
    expect(Array.isArray(list)).toBe(true);
    expect(await store.get(run1.id)).toEqual(run1);
    expect(calls.filter((t) => /create table/i.test(t))).toHaveLength(2);
    await db.close();
  });
});

describe("PostgresRunStore schema creation", () => {
  const isDdl = (t: string) => /create table/i.test(t);

  it("neonQuery returns one query function per URL", () => {
    const url = "postgres://u:p@localhost/db";
    expect(neonQuery(url)).toBe(neonQuery(url));
    expect(neonQuery(url)).not.toBe(neonQuery("postgres://u:p@localhost/other"));
  });

  it("stores built on the same query function create the schema once", async () => {
    const db = new PGlite();
    let ddl = 0;
    const query: Query = async (text, params) => {
      if (isDdl(text)) ddl++;
      return pgliteQuery(db)(text, params);
    };
    await new PostgresRunStore(query).list();
    await new PostgresRunStore(query).list();
    expect(ddl).toBe(2);
    await db.close();
  });

  it("treats a duplicate_table failure as the table existing", async () => {
    const db = new PGlite();
    let first = true;
    const query: Query = async (text, params) => {
      if (isDdl(text) && first) {
        first = false;
        await pgliteQuery(db)(text, params); // the other instance got there first
        throw Object.assign(new Error("already exists"), { code: "42P07" });
      }
      return pgliteQuery(db)(text, params);
    };
    const store = new PostgresRunStore(query);
    await store.put(run1);
    expect(await store.get(run1.id)).toEqual(run1);
    await db.close();
  });

  it("treats a unique_violation during creation as the table existing", async () => {
    const db = new PGlite();
    let first = true;
    const query: Query = async (text, params) => {
      if (isDdl(text) && first) {
        first = false;
        await pgliteQuery(db)(text, params); // the other instance got there first
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
      }
      return pgliteQuery(db)(text, params);
    };
    const store = new PostgresRunStore(query);
    await store.put(run1);
    expect(await store.list()).toEqual([run1]);
    await db.close();
  });

  it("does not cache another kind of failure forever", async () => {
    const db = new PGlite();
    let fail = true;
    const query: Query = async (text, params) => {
      if (fail) {
        fail = false;
        throw new Error("connection reset");
      }
      return pgliteQuery(db)(text, params);
    };
    const store = new PostgresRunStore(query);
    await expect(store.list()).rejects.toThrow("connection reset");
    expect(await store.list()).toEqual([]);
    await db.close();
  });
});

describe("getRunStore", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_URL", "");
  });

  it("uses Postgres when DATABASE_URL is set", () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/db");
    expect(getRunStore()).toBeInstanceOf(PostgresRunStore);
  });

  it("uses Postgres when only POSTGRES_URL is set", () => {
    vi.stubEnv("POSTGRES_URL", "postgres://u:p@localhost/db");
    expect(getRunStore()).toBeInstanceOf(PostgresRunStore);
  });

  it("refuses to fall back to a file on Vercel", () => {
    vi.stubEnv("VERCEL", "1");
    expect(() => getRunStore()).toThrow(StoreNotConfiguredError);
  });

  it("uses the file store locally", () => {
    expect(getRunStore()).toBeInstanceOf(FileRunStore);
  });
});
