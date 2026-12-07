"use client";

import { useEffect } from "react";
import { applyKey, attemptOnPause, isTextEntry } from "@/lib/passphrase-keys";

const PAUSE_MS = 1200;

/**
 * While signed out, listens for the owner passphrase typed anywhere on the page (not in a field).
 * It's sent when typing pauses or on Enter; the server decides. A wrong guess changes nothing.
 */
export function usePassphraseListener(enabled: boolean, login: (passphrase: string) => Promise<unknown>) {
  useEffect(() => {
    if (!enabled) return;
    let buffer = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = (attempt: string | null) => {
      if (attempt) void login(attempt);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || isTextEntry(e.target as HTMLElement | null)) return;
      const wasTyping = buffer.length > 0;
      const next = applyKey(buffer, e);
      buffer = next.buffer;
      clearTimeout(timer);
      // Mid-passphrase, Enter and Space mustn't press a focused button or scroll the page.
      if (wasTyping && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      if (next.attempt) return send(next.attempt);
      if (buffer) {
        timer = setTimeout(() => {
          send(attemptOnPause(buffer));
          buffer = "";
        }, PAUSE_MS);
      }
    };
    // Capture phase: the focused map (Leaflet) stops - = + _ 6 for zooming before they'd bubble up.
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      clearTimeout(timer);
    };
  }, [enabled, login]);
}
