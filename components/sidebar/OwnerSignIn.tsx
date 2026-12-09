"use client";

import Image from "next/image";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePassphraseListener } from "@/hooks/usePassphraseListener";

interface Props {
  isOwner: boolean;
  login: (passphrase: string) => Promise<string | null>; // null = signed in, else the reason
  logout: () => Promise<void>;
  /** Shown above "Signed in as owner" while signed in. */
  ownerTools?: React.ReactNode;
}

/**
 * Owner sign-in, kept out of sight. With a mouse and keyboard there is no control at all: typing
 * the passphrase anywhere on the page signs in. On a touch screen, a faint Winterhold crest at the
 * foot of the sidebar opens a passphrase field.
 */
export function OwnerSignIn({ isOwner, login, logout, ownerTools }: Props) {
  usePassphraseListener(!isOwner, login);
  const [open, setOpen] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const linkClass = "font-cinzel text-[10px] uppercase tracking-[0.2em] text-sky-muted hover:text-sky-gold";

  if (isOwner) {
    return (
      <footer className="mt-auto border-t border-sky-border px-4 py-2">
        {ownerTools}
        <div className="flex items-center justify-between">
          <span className="font-fell text-xs text-sky-muted">Signed in as owner</span>
          <button type="button" className={linkClass} onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </footer>
    );
  }

  if (!open) {
    return (
      <footer className="mt-auto hidden justify-end px-4 py-3 pointer-coarse:flex">
        <button type="button" aria-label="Owner sign-in" onClick={() => setOpen(true)} className="opacity-35 active:opacity-70">
          <Image src="/icons/winterhold.webp" alt="" width={115} height={164} className="h-7 w-auto" />
        </button>
      </footer>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase) return;
    setBusy(true);
    setError(null);
    const failure = await login(passphrase);
    setBusy(false);
    if (failure === null) {
      setPassphrase("");
      setOpen(false);
    } else {
      setError(failure);
    }
  };

  return (
    <footer className="mt-auto border-t border-sky-border px-4 py-3">
      <form onSubmit={submit} className="flex gap-2">
        <Input
          type="password"
          autoComplete="current-password"
          placeholder="Passphrase"
          aria-label="Owner passphrase"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          autoFocus
        />
        <Button type="submit" size="sm" disabled={busy || !passphrase} className="h-9">
          {busy ? "…" : "Sign in"}
        </Button>
      </form>
      <div className="mt-1 flex justify-between">
        <span className="font-fell text-xs text-red-300" role="alert">
          {error}
        </span>
        <button type="button" className={linkClass} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </footer>
  );
}
