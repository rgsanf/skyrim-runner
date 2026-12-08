import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const DIRS = ["app", "components", "lib", "hooks", "fixtures", "public/icons"];
const TEXT = /\.(ts|tsx|js|mjs|json|svg|css|md)$/;
const SKIP = new Set(["node_modules", ".next"]);

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (TEXT.test(e.name)) yield full;
  }
}

describe("source encoding", () => {
  it("every text file is valid UTF-8", () => {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const bad: string[] = [];
    for (const d of DIRS) {
      for (const file of walk(path.join(ROOT, d))) {
        try {
          decoder.decode(readFileSync(file));
        } catch {
          bad.push(path.relative(ROOT, file));
        }
      }
    }
    expect(bad, `Not valid UTF-8: ${bad.join(", ")}`).toEqual([]);
  });
});
