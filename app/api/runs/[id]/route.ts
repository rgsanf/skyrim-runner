import { NextResponse, type NextRequest } from "next/server";
import { validateRunInput } from "@/lib/run-validation";
import type { Run } from "@/lib/types";
import { isOwner } from "@/lib/server/auth";
import { INVALID_JSON, badJson, readJson, unauthorized, withStore } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Run not found" }, { status: 404 });

export async function PUT(req: NextRequest, { params }: Ctx) {
  if (!isOwner(req)) return unauthorized();
  const { id } = await params;
  const body = await readJson(req);
  if (body === INVALID_JSON) return badJson();
  const v = validateRunInput(body);
  if (!v.ok) return NextResponse.json({ errors: v.errors }, { status: 400 });
  return withStore(async (store) => {
    const existing = await store.get(id);
    if (!existing) return notFound();
    const run: Run = { ...v.value, id, createdAt: existing.createdAt, color: v.value.color ?? existing.color };
    await store.put(run);
    return NextResponse.json(run);
  });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  if (!isOwner(req)) return unauthorized();
  const { id } = await params;
  return withStore(async (store) => ((await store.remove(id)) ? new NextResponse(null, { status: 204 }) : notFound()));
}
