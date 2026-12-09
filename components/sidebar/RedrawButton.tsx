"use client";

import { useState } from "react";
import { redrawText, redrawTrackedRuns } from "@/lib/redraw";

/** Owner only: redraws every tracked run from its stored detail, then reloads the list. */
export function RedrawButton({ onDone }: { onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);

  const redraw = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const result = await redrawTrackedRuns();
      setStatus({ text: redrawText(result), failed: false });
      await onDone();
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : "Couldn't redraw runs", failed: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-baseline justify-between gap-3 pb-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => void redraw()}
        className="font-cinzel text-[10px] uppercase tracking-[0.2em] text-sky-muted hover:text-sky-gold disabled:opacity-50"
      >
        {busy ? "Redrawing…" : "Redraw tracked runs"}
      </button>
      {status && (
        <span role={status.failed ? "alert" : "status"} className={`font-fell text-xs ${status.failed ? "text-red-300" : "text-sky-muted"}`}>
          {status.text}
        </span>
      )}
    </div>
  );
}
