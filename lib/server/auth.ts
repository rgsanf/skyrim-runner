import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { MIN_PASSPHRASE_LENGTH } from "../passphrase-keys";

export const OWNER_COOKIE = "sr_owner";
export const SESSION_MAX_AGE_SEC = 365 * 24 * 60 * 60;
export { MIN_PASSPHRASE_LENGTH };

const mac = (secret: string, exp: number) => createHmac("sha256", secret).update(`owner.${exp}`).digest("hex");

/** Token "<expMs>.<hex HMAC-SHA256 of 'owner.<expMs>'>", valid for a year. */
export function signSession(secret: string, nowMs: number): string {
  const exp = nowMs + SESSION_MAX_AGE_SEC * 1000;
  return `${exp}.${mac(secret, exp)}`;
}

export function verifySession(token: string | undefined, secret: string, nowMs: number): boolean {
  if (!token || !secret) return false;
  const m = /^(\d+)\.([0-9a-f]{64})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]);
  if (!(exp > nowMs)) return false;
  const expected = Buffer.from(mac(secret, exp), "hex");
  const got = Buffer.from(m[2], "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** False when the configured passphrase is missing or too short, so a weak setup can't be used. */
export function checkPassphrase(input: string, expected: string | undefined): boolean {
  if (!expected || expected.length < MIN_PASSPHRASE_LENGTH) return false;
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Checks "Bearer <key>" against the configured upload key; a key under 32 chars counts as unconfigured. */
export function checkUploadKey(authHeader: string | null, expected: string | undefined): "ok" | "bad" | "unconfigured" {
  if (!expected || expected.length < 32) return "unconfigured";
  const m = /^Bearer (.+)$/.exec(authHeader ?? "");
  if (!m) return "bad";
  const a = createHash("sha256").update(m[1]).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b) ? "ok" : "bad";
}

export function isOwner(req: NextRequest): boolean {
  return verifySession(req.cookies.get(OWNER_COOKIE)?.value, process.env.SESSION_SECRET ?? "", Date.now());
}
