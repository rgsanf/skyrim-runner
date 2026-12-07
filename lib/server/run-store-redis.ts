import { Redis } from "@upstash/redis";
import type { Run } from "@/lib/types";
import type { RunStore } from "./run-store";

const KEY = "runs"; // one hash: field = run id, value = run JSON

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
    return (await this.redis.hdel(KEY, id)) > 0;
  }
}
