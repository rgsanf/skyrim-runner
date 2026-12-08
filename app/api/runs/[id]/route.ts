import { NextResponse, type NextRequest } from "next/server";
import { validateRunInput, validateTrackedEdit } from "@/lib/run-validation";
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
  return withStore(async (store) => {
    const existing = await store.get(id);
    if (!existing) {
      const missing = validateRunInput(body); // as before, a bad body is a 400 even for an unknown id
      return missing.ok ? notFound() : NextResponse.json({ errors: missing.errors }, { status: 400 });
    }
    if (existing.kind === "tracked") {
      const t = validateTrackedEdit(body);
      if (!t.ok) return NextResponse.json({ errors: t.errors }, { status: 400 });
      const rest: Run = { ...existing };
      delete rest.notes;
      const edited: Run = { ...rest, color: t.value.color ?? existing.color, ...(t.value.notes && { notes: t.value.notes }) };
      await store.put(edited);
      return NextResponse.json(edited);
    }
    const v = validateRunInput(body);
    if (!v.ok) return NextResponse.json({ errors: v.errors }, { status: 400 });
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
