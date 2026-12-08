import path from "node:path";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import { FileRunStore } from "./run-store-file";
import { RedisRunStore } from "./run-store-redis";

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
 * Upstash Redis when its env vars are set (Vercel's integration sets KV_REST_API_*; a
 * direct Upstash setup uses UPSTASH_REDIS_REST_*). Otherwise a local JSON file — except on
 * Vercel, whose filesystem doesn't keep writes, so there it's an error instead.
 */
export function getRunStore(): RunStore {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new RedisRunStore(url, token);
  if (process.env.VERCEL) throw new StoreNotConfiguredError();
  return new FileRunStore(process.env.RUNS_FILE || path.join(process.cwd(), "data", "runs.json"));
}
