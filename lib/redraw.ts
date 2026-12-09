/** Redraws every tracked run from its stored detail (owner only), e.g. after the line drawing improves. */
export async function redrawTrackedRuns(fetchImpl: typeof fetch = fetch): Promise<{ updated: number; skipped: number }> {
  let res: Response;
  try {
    res = await fetchImpl("/api/tracked-runs/rederive", { method: "POST" });
  } catch {
    throw new Error("Couldn't reach the server");
  }
  if (res.status === 401) throw new Error("Sign in again to redraw runs");
  const body = (await res.json().catch(() => null)) as { updated?: number; skipped?: string[]; error?: string } | null;
  if (!res.ok) throw new Error(body?.error ?? `Couldn't redraw runs (error ${res.status})`);
  return { updated: body?.updated ?? 0, skipped: body?.skipped?.length ?? 0 };
}

/** "Redrew 3 runs", or "Redrew 2 runs · 1 skipped" when some had no stored detail. */
export function redrawText({ updated, skipped }: { updated: number; skipped: number }): string {
  const text = `Redrew ${updated} ${updated === 1 ? "run" : "runs"}`;
  return skipped > 0 ? `${text} · ${skipped} skipped` : text;
}
