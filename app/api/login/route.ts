import { NextResponse, type NextRequest } from "next/server";
import { MIN_PASSPHRASE_LENGTH, OWNER_COOKIE, SESSION_MAX_AGE_SEC, checkPassphrase, signSession } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";

const FAILED_LOGIN_DELAY_MS = 1000; // slows down guessing on a public site

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function POST(req: NextRequest) {
  const expected = process.env.ADMIN_PASSPHRASE;
  const secret = process.env.SESSION_SECRET;
  if (!expected || expected.length < MIN_PASSPHRASE_LENGTH || !secret) {
    return NextResponse.json({ error: "Owner login not configured" }, { status: 500 });
  }
  const body = (await readJson(req)) as { passphrase?: unknown } | symbol;
  const passphrase = typeof body === "object" && body && typeof body.passphrase === "string" ? body.passphrase : "";
  if (!checkPassphrase(passphrase, expected)) {
    await delay(FAILED_LOGIN_DELAY_MS);
    return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  }
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(OWNER_COOKIE, signSession(secret, Date.now()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
  return res;
}
