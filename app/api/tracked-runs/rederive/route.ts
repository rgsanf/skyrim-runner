import { NextResponse, type NextRequest } from "next/server";
import { isOwner } from "@/lib/server/auth";
import { unauthorized, withStore } from "@/lib/server/http";
import { buildTrackedRun, uploadFromStored } from "@/lib/server/tracked-derive";

export const dynamic = "force-dynamic";

/** Owner only: redraws every tracked run from its stored detail, so a better map fit applies to old runs. */
export async function POST(req: NextRequest) {
  if (!isOwner(req)) return unauthorized();
  return withStore(async (store) => {
    let updated = 0;
    const skipped: string[] = [];
    for (const run of await store.list()) {
      if (run.kind !== "tracked" || !run.tracked) continue;
      const detail = await store.getDetail(run.id);
      if (!detail) {
        skipped.push(run.id);
        continue;
      }
      const rebuilt = buildTrackedRun(uploadFromStored({ ...run, tracked: run.tracked }, detail), run);
      await store.putDetail(run.id, rebuilt.detail);
      await store.put(rebuilt.run);
      updated++;
    }
    return NextResponse.json({ updated, skipped });
  });
}
