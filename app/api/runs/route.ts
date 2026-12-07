import { NextResponse, type NextRequest } from "next/server";
import { colorForIndex } from "@/lib/run-colors";
import { validateRunInput } from "@/lib/run-validation";
import type { Run } from "@/lib/types";
import { isOwner } from "@/lib/server/auth";
import { INVALID_JSON, badJson, readJson, sortRuns, unauthorized, withStore } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  return withStore(async (store) => NextResponse.json(sortRuns(await store.list())));
}

export async function POST(req: NextRequest) {
  if (!isOwner(req)) return unauthorized();
  const body = await readJson(req);
  if (body === INVALID_JSON) return badJson();
  const v = validateRunInput(body);
  if (!v.ok) return NextResponse.json({ errors: v.errors }, { status: 400 });
  return withStore(async (store) => {
    const existing = await store.list();
    const run: Run = {
      ...v.value,
      id: crypto.randomUUID(),
      color: v.value.color ?? colorForIndex(existing.length),
      createdAt: new Date().toISOString(),
    };
    await store.put(run);
    return NextResponse.json(run, { status: 201 });
  });
}
