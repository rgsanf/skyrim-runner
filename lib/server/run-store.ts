import path from "node:path";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import { FileRunStore } from "./run-store-file";
import { PostgresRunStore, neonQuery } from "./run-store-postgres";

export interface RunStore {
  list(): Promise<Run[]>;
  get(id: string): Promise<Run | null>;
  put(run: Run): Promise<void>;
  /** Also deletes the run's detail. */
  remove(id: string): Promise<boolean>;
  getDetail(id: string): Promise<TrackedDetail | null>;
  putDetail(id: string, d: TrackedDetail): Promise<void>;
}

export class StoreNotConfiguredError extends Error {
  constructor() {
    super("Database not configured");
    this.name = "StoreNotConfiguredError";
  }
}

/**
 * Postgres (Neon) when DATABASE_URL (or POSTGRES_URL) is set; Vercel's Neon integration sets
 * both. Otherwise a local JSON file — except on Vercel, whose filesystem doesn't keep writes,
 * so there it's an error instead.
 */
export function getRunStore(): RunStore {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) return new PostgresRunStore(neonQuery(url));
  if (process.env.VERCEL) throw new StoreNotConfiguredError();
  return new FileRunStore(process.env.RUNS_FILE || path.join(process.cwd(), "data", "runs.json"));
}
