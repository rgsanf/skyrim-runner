import { neon } from "@neondatabase/serverless";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import type { RunStore } from "./run-store";

/** Runs one parameterized statement ($1, $2, ...) and returns its rows. */
export type Query = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

/** Schema creation, once per query function, so concurrent first calls share it. */
const schemaReady = new WeakMap<Query, Promise<void>>();

/** Another instance created the table at the same moment: duplicate_table / unique_violation. */
function isCreateRace(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "42P07" || code === "23505";
}

async function createTable(query: Query, name: string): Promise<void> {
  try {
    await query(`CREATE TABLE IF NOT EXISTS ${name} (id text PRIMARY KEY, data jsonb NOT NULL)`, []);
  } catch (err) {
    if (!isCreateRace(err)) throw err;
  }
}

function ensureSchema(query: Query): Promise<void> {
  let ready = schemaReady.get(query);
  if (!ready) {
    ready = (async () => {
      await createTable(query, "runs");
      await createTable(query, "run_details");
    })();
    schemaReady.set(query, ready);
    // A failed creation (database briefly down) must not stick for the whole process.
    ready.catch(() => {
      if (schemaReady.get(query) === ready) schemaReady.delete(query);
    });
  }
  return ready;
}

export class PostgresRunStore implements RunStore {
  constructor(private readonly query: Query) {}

  private async q(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    await ensureSchema(this.query);
    return this.query(text, params);
  }

  async list(): Promise<Run[]> {
    const rows = await this.q("SELECT data FROM runs ORDER BY id");
    return rows.map((r) => r.data as Run);
  }

  async get(id: string): Promise<Run | null> {
    const rows = await this.q("SELECT data FROM runs WHERE id = $1", [id]);
    return rows.length ? (rows[0].data as Run) : null;
  }

  async put(run: Run): Promise<void> {
    await this.q(
      "INSERT INTO runs (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data",
      [run.id, JSON.stringify(run)],
    );
  }

  async remove(id: string): Promise<boolean> {
    // Run first: if the detail delete then fails, the leftover detail is invisible and harmless.
    const rows = await this.q("DELETE FROM runs WHERE id = $1 RETURNING id", [id]);
    await this.q("DELETE FROM run_details WHERE id = $1", [id]);
    return rows.length > 0;
  }

  async getDetail(id: string): Promise<TrackedDetail | null> {
    const rows = await this.q("SELECT data FROM run_details WHERE id = $1", [id]);
    return rows.length ? (rows[0].data as TrackedDetail) : null;
  }

  async putDetail(id: string, d: TrackedDetail): Promise<void> {
    await this.q(
      "INSERT INTO run_details (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data",
      [id, JSON.stringify(d)],
    );
  }
}

const neonQueries = new Map<string, Query>();

/**
 * Neon's HTTP driver: no pool to manage, one round trip per statement. One Query per URL for
 * the life of the process, so the schema is created once however many requests build a store.
 */
export function neonQuery(url: string): Query {
  let query = neonQueries.get(url);
  if (!query) {
    const sql = neon(url);
    query = async (text, params) => (await sql.query(text, params)) as Record<string, unknown>[];
    neonQueries.set(url, query);
  }
  return query;
}
