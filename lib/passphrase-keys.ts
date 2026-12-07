/**
 * Typing the owner passphrase anywhere on the page (outside a text field) signs in on desktop.
 * The browser never knows the passphrase: what was typed is sent to /api/login, which checks it.
 */

/** Shortest passphrase the server accepts; shorter typing is never sent. */
export const MIN_PASSPHRASE_LENGTH = 12;

const MAX_BUFFER = 200;

export interface KeyPress {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/** The typed text after this key, and what to send if this key submits it (Enter). */
export function applyKey(buffer: string, k: KeyPress): { buffer: string; attempt: string | null } {
  if (k.key === "Enter") return { buffer: "", attempt: attemptOnPause(buffer) };
  if (k.key === "Escape") return { buffer: "", attempt: null };
  if (k.key === "Backspace") return { buffer: buffer.slice(0, -1), attempt: null };
  const altGr = Boolean(k.ctrlKey && k.altKey); // how Windows reports AltGr characters such as @ on some layouts
  const shortcut = k.metaKey || ((k.ctrlKey || k.altKey) && !altGr);
  if (k.key.length !== 1 || shortcut) return { buffer, attempt: null };
  return { buffer: (buffer + k.key).slice(-MAX_BUFFER), attempt: null };
}

/** What to send when typing stops: the typed text, if it could be a passphrase. */
export function attemptOnPause(buffer: string): string | null {
  return buffer.length >= MIN_PASSPHRASE_LENGTH ? buffer : null;
}

/** Keys typed into a field belong to that field, not to the passphrase listener. */
export function isTextEntry(el: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  return el.isContentEditable === true || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName ?? "");
}
