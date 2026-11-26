"use client";

import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, Ellipsis, Pencil, X } from "lucide-react";
import { CopyButton } from "@/components/ui/client-controls";
import { CancelInvoice } from "./cancel-invoice";
import { canCancel, type InvoiceStatus } from "@/lib/invoices/status";

export function InvoiceRecordActions({ id, number, revision, status, url }: {
  id: string; number: string; revision: number; status: InvoiceStatus; url: string | null;
}) {
  const detail = "/invoices/" + id;
  return <Dialog.Root>
    <Dialog.Trigger className="icon-button" aria-label={"Actions for " + number}><Ellipsis size={19} /></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-card" aria-describedby={undefined}>
        <Dialog.Close className="icon-button dialog-close" aria-label="Close"><X size={18} /></Dialog.Close>
        <Dialog.Title>{number}</Dialog.Title>
        <div className="wallet-options">
          <Dialog.Close asChild>
            <Link className="button button-secondary wallet-option" href={detail}><ArrowUpRight size={16} /> Open invoice</Link>
          </Dialog.Close>
          {status === "draft" && <Dialog.Close asChild>
            <Link className="button button-secondary wallet-option" href={detail + "/edit"}><Pencil size={16} /> Edit draft</Link>
          </Dialog.Close>}
          {url && <CopyButton value={url} label="Copy link" feedback="Invoice link copied" />}
          {canCancel(status) && <CancelInvoice id={id} revision={revision} published={Boolean(url)} />}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
