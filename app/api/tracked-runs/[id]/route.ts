import { NextResponse, type NextRequest } from "next/server";
import { colorForIndex } from "@/lib/run-colors";
import { validateTrackedUpload } from "@/lib/tracked-validation";
import { UPLOAD_LIMITS } from "@/lib/tracked-types";
import { checkUploadKey } from "@/lib/server/auth";
import { withStore } from "@/lib/server/http";
import { buildTrackedRun } from "@/lib/server/tracked-derive";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tooLarge = () => NextResponse.json({ error: "Run too large" }, { status: 413 });

export async function PUT(req: NextRequest, { params }: Ctx) {
  const key = checkUploadKey(req.headers.get("authorization"), process.env.UPLOAD_TOKEN);
  if (key === "unconfigured") return NextResponse.json({ error: "Upload not configured" }, { status: 500 });
  if (key === "bad") return NextResponse.json({ error: "Bad upload key" }, { status: 401 });

  const { id } = await params;
  if (!UUID_V4.test(id)) return NextResponse.json({ errors: { id: "Expected a lowercase UUID v4" } }, { status: 400 });

  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > UPLOAD_LIMITS.bodyBytes) return tooLarge();
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > UPLOAD_LIMITS.bodyBytes) return tooLarge();

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ errors: { form: "Invalid request" } }, { status: 400 });
  }
  const v = validateTrackedUpload(body);
  if (!v.ok) {
    return v.tooLarge ? tooLarge() : NextResponse.json({ errors: v.errors }, { status: 400 });
  }
  const u = v.value;

  return withStore(async (store) => {
    const all = await store.list();
    const existing = all.find((r) => r.id === id);
    if (existing && existing.kind !== "tracked") {
      return NextResponse.json({ errors: { id: "This id belongs to a run logged by hand" } }, { status: 400 });
    }
    const { run, detail } = buildTrackedRun(u, {
      id,
      color: existing?.color ?? colorForIndex(all.length),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      notes: existing?.notes,
    });
    await store.putDetail(id, detail);
    await store.put(run);
    return NextResponse.json({ id });
  });
}
