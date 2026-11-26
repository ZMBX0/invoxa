"use client";

import { useState } from "react";
import { Check, Copy, LoaderCircle, LogOut } from "lucide-react";
import { toast } from "sonner";
import { mutate } from "@/lib/client-api";

export function CopyButton({ value, label, feedback, compact = false }: {
  value: string; label: string; feedback: string; compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(feedback);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not access the clipboard.");
    }
  }
  const Icon = copied ? Check : Copy;
  return <button type="button" onClick={copy} className={compact ? "icon-button" : "button button-secondary"}
    title={label} aria-label={label}><Icon size={16} />{compact ? null : copied ? "Copied" : label}</button>;
}

export function SignOut({ sidebar = false }: { sidebar?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try {
      await mutate("/api/auth/sign-out");
      window.location.replace("/");
    } catch (error) {
      toast.error((error as Error).message);
      setBusy(false);
    }
  }
  return <button type="button" onClick={signOut} disabled={busy}
    className={sidebar ? "sidebar-link sidebar-signout" : "button button-secondary"}>
    {busy ? <LoaderCircle size={16} className="spin" /> : <LogOut size={16} />} Sign out
  </button>;
}
