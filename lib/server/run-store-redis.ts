import { Redis } from "@upstash/redis";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import type { RunStore } from "./run-store";

const KEY = "runs"; // one hash: field = run id, value = run JSON
const DETAIL_KEY = "run-details"; // one hash: field = run id, value = TrackedDetail JSON

export class RedisRunStore implements RunStore {
  private readonly redis: Redis;

  constructor(url: string, token: string) {
    this.redis = new Redis({ url, token });
  }

  async list(): Promise<Run[]> {
    const all = await this.redis.hgetall<Record<string, Run>>(KEY);
    return all ? Object.values(all) : [];
  }

  async get(id: string): Promise<Run | null> {
    return (await this.redis.hget<Run>(KEY, id)) ?? null;
  }

  async put(run: Run): Promise<void> {
    await this.redis.hset(KEY, { [run.id]: run });
  }

  async remove(id: string): Promise<boolean> {
    const removed = (await this.redis.hdel(KEY, id)) > 0;
    await this.redis.hdel(DETAIL_KEY, id);
    return removed;
  }

  async getDetail(id: string): Promise<TrackedDetail | null> {
    return (await this.redis.hget<TrackedDetail>(DETAIL_KEY, id)) ?? null;
  }

  async putDetail(id: string, d: TrackedDetail): Promise<void> {
    await this.redis.hset(DETAIL_KEY, { [id]: d });
  }
}
