"use client";

import { useCallback, useEffect, useState } from "react";
import { loginError } from "@/lib/login-error";

/** Whether this browser holds the owner cookie, plus sign-in and sign-out. */
export function useOwner() {
  const [isOwner, setIsOwner] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { owner: false }))
      .then((b: { owner?: unknown }) => {
        if (live) setIsOwner(b.owner === true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  /** Resolves to null once signed in, otherwise to the reason to show (wrong passphrase, server not set up, …). */
  const login = useCallback(async (passphrase: string): Promise<string | null> => {
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passphrase }),
      });
      const error = await loginError(res);
      setIsOwner(error === null);
      return error;
    } catch {
      return "Couldn't reach the server";
    }
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    setIsOwner(false);
  }, []);

  return { isOwner, login, logout };
}
