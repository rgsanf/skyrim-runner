"use client";

import { useCallback, useEffect, useState } from "react";
import type { Run, RunInput } from "@/lib/types";

export type SaveResult = { errors?: Record<string, string> };

async function readBody(res: Response): Promise<{ errors?: Record<string, string>; error?: string } | null> {
  return res.json().catch(() => null);
}

/** Per-field errors from a failed save; anything that isn't about a field goes under `form`. */
async function errorsFrom(res: Response): Promise<Record<string, string>> {
  const body = await readBody(res);
  if (body?.errors) return body.errors;
  if (res.status === 401) return { form: "You're signed out. Sign in again to save." };
  return { form: body?.error ?? `Couldn't save (error ${res.status})` };
}

/** All runs, newest first, from the public API; saving needs the owner cookie. */
export function useRuns() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/runs", { cache: "no-store" });
      if (!res.ok) {
        setError((await readBody(res))?.error ?? `Couldn't load runs (error ${res.status})`);
        return;
      }
      setRuns((await res.json()) as Run[]);
      setError(null);
    } catch {
      setError("Couldn't reach the server");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = useCallback(
    async (url: string, method: "POST" | "PUT", input: RunInput): Promise<SaveResult> => {
      let res: Response;
      try {
        res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      } catch {
        return { errors: { form: "Couldn't reach the server" } };
      }
      if (!res.ok) return { errors: await errorsFrom(res) };
      await reload(); // the server's order (date, then logged time) is the list order
      return {};
    },
    [reload],
  );

  const createRun = useCallback((input: RunInput) => save("/api/runs", "POST", input), [save]);

  const updateRun = useCallback(
    (id: string, input: RunInput) => save(`/api/runs/${encodeURIComponent(id)}`, "PUT", input),
    [save],
  );

  /** Throws with a readable message if the server refuses; a run that's already gone just disappears. */
  const deleteRun = useCallback(async (id: string) => {
    const res = await fetch(`/api/runs/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error((await errorsFrom(res)).form ?? "Couldn't delete the run");
    setRuns((rs) => rs.filter((r) => r.id !== id));
  }, []);

  return { runs, loading, error, reload, createRun, updateRun, deleteRun };
}
