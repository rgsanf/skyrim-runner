import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TrackedDetail } from "@/lib/tracked-types";
import type { Run } from "@/lib/types";
import type { RunStore } from "./run-store";

const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** Runs kept in a local JSON file (an array), for running the app without a database. */
export class FileRunStore implements RunStore {
  constructor(private readonly file: string) {}

  private async readAll(): Promise<Run[]> {
    try {
      return JSON.parse(await readFile(this.file, "utf-8")) as Run[];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  private async writeAll(runs: Run[]): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(runs, null, 2), "utf-8");
    await rename(tmp, this.file);
  }

  async list(): Promise<Run[]> {
    return this.readAll();
  }

  async get(id: string): Promise<Run | null> {
    return (await this.readAll()).find((r) => r.id === id) ?? null;
  }

  async put(run: Run): Promise<void> {
    const runs = await this.readAll();
    const i = runs.findIndex((r) => r.id === run.id);
    if (i >= 0) runs[i] = run;
    else runs.push(run);
    await this.writeAll(runs);
  }

  async remove(id: string): Promise<boolean> {
    const runs = await this.readAll();
    const kept = runs.filter((r) => r.id !== id);
    if (SAFE_ID.test(id)) await rm(this.detailFile(id), { force: true });
    if (kept.length === runs.length) return false;
    await this.writeAll(kept);
    return true;
  }

  private detailFile(id: string): string {
    return path.join(path.dirname(this.file), "run-details", `${id}.json`);
  }

  async getDetail(id: string): Promise<TrackedDetail | null> {
    if (!SAFE_ID.test(id)) return null;
    try {
      return JSON.parse(await readFile(this.detailFile(id), "utf-8")) as TrackedDetail;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async putDetail(id: string, d: TrackedDetail): Promise<void> {
    if (!SAFE_ID.test(id)) throw new Error(`Invalid run id: ${id}`);
    const file = this.detailFile(id);
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(d), "utf-8");
    await rename(tmp, file);
  }
}
