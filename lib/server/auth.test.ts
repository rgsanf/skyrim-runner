import { describe, expect, it } from "vitest";
import { checkPassphrase, signSession, verifySession } from "./auth";

describe("owner session token", () => {
  const t = signSession("s3cret", 1_000);

  it("verifies with the same secret before it expires", () => {
    expect(verifySession(t, "s3cret", 2_000)).toBe(true);
  });

  it("fails with a different secret", () => {
    expect(verifySession(t, "other", 2_000)).toBe(false);
  });

  it("expires after a year", () => {
    expect(verifySession(t, "s3cret", 1_000 + 366 * 864e5)).toBe(false);
  });

  it("rejects garbage, a missing token, and a tampered expiry", () => {
    expect(verifySession("garbage", "s3cret", 0)).toBe(false);
    expect(verifySession(undefined, "s3cret", 0)).toBe(false);
    const [, mac] = t.split(".");
    expect(verifySession(`${Date.now() + 9e12}.${mac}`, "s3cret", 2_000)).toBe(false);
  });

  it("rejects everything when no secret is configured", () => {
    expect(verifySession(t, "", 2_000)).toBe(false);
  });
});

describe("checkPassphrase", () => {
  it("accepts the configured passphrase", () => {
    expect(checkPassphrase("correct horse battery", "correct horse battery")).toBe(true);
  });

  it("rejects a wrong one", () => {
    expect(checkPassphrase("correct horse batterx", "correct horse battery")).toBe(false);
  });

  it("refuses to work with a short or missing configured passphrase", () => {
    expect(checkPassphrase("short", "short")).toBe(false);
    expect(checkPassphrase("x", undefined)).toBe(false);
  });
});
