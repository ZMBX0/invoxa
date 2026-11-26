"use client";

import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Ban, LoaderCircle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { mutate } from "@/lib/client-api";

export function CancelInvoice({ id, revision, published }: { id: string; revision: number; published: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      await mutate("/api/invoices/" + id + "/cancel", { revision });
      setOpen(false);
      toast.success("Invoice cancelled");
      router.refresh();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog.Root open={open} onOpenChange={(next) => {
    if (!busy) { setOpen(next); setError(""); }
  }}>
    <Dialog.Trigger className="button button-secondary button-destructive"><Ban size={16} /> Cancel invoice</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-card">
        <Dialog.Close className="icon-button dialog-close" aria-label="Close" disabled={busy}><X size={18} /></Dialog.Close>
        <div className="empty-icon danger-icon"><Ban size={21} /></div>
        <Dialog.Title>Cancel this invoice?</Dialog.Title>
        <Dialog.Description>{published ? "The shared link will show the invoice as cancelled." : "This draft will be closed permanently."}</Dialog.Description>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Dialog.Close className="button button-secondary" disabled={busy}>Keep invoice</Dialog.Close>
          <button className="button button-danger" type="button" onClick={cancel} disabled={busy}>
            {busy && <LoaderCircle size={16} className="spin" />} Cancel invoice
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
