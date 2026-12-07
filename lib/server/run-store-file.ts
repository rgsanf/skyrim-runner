import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Run } from "@/lib/types";
import type { RunStore } from "./run-store";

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
    if (kept.length === runs.length) return false;
    await this.writeAll(kept);
    return true;
  }
}
