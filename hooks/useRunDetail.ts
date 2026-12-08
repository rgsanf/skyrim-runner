"use client";

import { useEffect, useReducer, useState } from "react";
import type { TrackedDetail } from "@/lib/tracked-types";

// A run's detail never changes once uploaded, so it is kept for the life of the page.
const cache = new Map<string, TrackedDetail>();

/**
 * The heavy detail of one tracked run. Pass null when nothing (or no tracked run) is selected and
 * nothing is fetched. A response for a run that is no longer selected is kept but not shown.
 */
export function useRunDetail(id: string | null): { detail: TrackedDetail | null; loading: boolean; error: boolean } {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [failedId, setFailedId] = useState<string | null>(null);

  useEffect(() => {
    if (!id || cache.has(id)) return;
    let live = true;
    fetch(`/api/runs/${encodeURIComponent(id)}/detail`)
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<TrackedDetail>;
      })
      .then((d) => {
        cache.set(id, d);
        if (live) rerender();
      })
      .catch(() => {
        if (live) setFailedId(id);
      });
    return () => {
      live = false;
    };
  }, [id]);

  const detail = id ? (cache.get(id) ?? null) : null;
  const error = Boolean(id) && !detail && failedId === id;
  return { detail, loading: Boolean(id) && !detail && !error, error };
}
