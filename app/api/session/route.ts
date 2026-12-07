import { NextResponse, type NextRequest } from "next/server";
import { isOwner } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return NextResponse.json({ owner: isOwner(req) });
}
