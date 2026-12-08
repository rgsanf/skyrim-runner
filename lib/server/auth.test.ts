import { describe, expect, it } from "vitest";
import { checkPassphrase, checkUploadKey, signSession, verifySession } from "./auth";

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

describe("checkUploadKey", () => {
  const key = "k".repeat(40);
  it("accepts the right Bearer key", () => expect(checkUploadKey(`Bearer ${key}`, key)).toBe("ok"));
  it("rejects wrong, missing and non-Bearer headers", () => {
    expect(checkUploadKey(`Bearer ${"j".repeat(40)}`, key)).toBe("bad");
    expect(checkUploadKey(null, key)).toBe("bad");
    expect(checkUploadKey(key, key)).toBe("bad");
    expect(checkUploadKey(`Basic ${key}`, key)).toBe("bad");
  });
  it("is unconfigured for a short or missing expected key", () => {
    expect(checkUploadKey("Bearer short", "short")).toBe("unconfigured");
    expect(checkUploadKey(`Bearer ${key}`, undefined)).toBe("unconfigured");
  });
});
