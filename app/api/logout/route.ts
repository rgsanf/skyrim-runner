import { NextResponse } from "next/server";
import { OWNER_COOKIE } from "@/lib/server/auth";

export async function POST() {
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(OWNER_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
