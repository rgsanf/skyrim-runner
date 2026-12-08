import { NextResponse } from "next/server";
import { withStore } from "@/lib/server/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  return withStore(async (store) => {
    const detail = await store.getDetail(id);
    return detail ? NextResponse.json(detail) : NextResponse.json({ error: "Run not found" }, { status: 404 });
  });
}
