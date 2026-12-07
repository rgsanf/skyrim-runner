import { describe, expect, it } from "vitest";
import { loginError } from "./login-error";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("loginError", () => {
  it("is null when sign-in succeeded", async () => {
    expect(await loginError(new Response(null, { status: 204 }))).toBeNull();
  });

  it("passes on the server's reason, so a misconfigured server isn't reported as a wrong passphrase", async () => {
    expect(await loginError(json(401, { error: "Wrong passphrase" }))).toBe("Wrong passphrase");
    expect(await loginError(json(500, { error: "Owner login not configured" }))).toBe("Owner login not configured");
  });

  it("falls back to the status when the body has no reason", async () => {
    expect(await loginError(new Response("Bad Gateway", { status: 502 }))).toBe("Couldn't sign in (error 502)");
  });
});
