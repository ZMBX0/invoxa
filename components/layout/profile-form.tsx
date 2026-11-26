"use client";

import { useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FieldError } from "@/components/ui/primitives";
import { mutate } from "@/lib/client-api";
import { profileSchema } from "@/lib/validation/schemas";

export function ProfileForm({ displayName }: { displayName: string }) {
  const router = useRouter();
  const [name, setName] = useState(displayName);
  const [saved, setSaved] = useState(displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const result = profileSchema.safeParse({ displayName: name });
    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      const profile = await mutate<{ displayName: string }>("/api/profile", result.data);
      setSaved(profile.displayName);
      setName(profile.displayName);
      toast.success("Display name saved");
      router.refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={save} className="panel">
    <div className="panel-heading"><h2>Merchant profile</h2></div>
    <div className="form-body">
      <div className="field"><label htmlFor="merchant-name">Display name</label>
        <input id="merchant-name" value={name} autoComplete="organization" maxLength={80} placeholder="Your name or business"
          onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(error)}
          aria-describedby={"merchant-name-help" + (error ? " merchant-name-error" : "")} />
        <p className="field-help" id="merchant-name-help">Appears on invoices you publish after saving. If blank, invoices show your shortened wallet address.</p>
        <FieldError id="merchant-name-error" message={error} /></div>
    </div>
    <div className="form-actions"><button type="submit" className="button button-primary" disabled={busy || name.trim() === saved}>
      {busy && <LoaderCircle size={16} className="spin" />} Save changes
    </button></div>
  </form>;
}
