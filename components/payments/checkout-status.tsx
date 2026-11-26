import { Ban, CircleCheck, Clock3, Info, Timer } from "lucide-react";
import type { InvoiceStatus } from "@/lib/invoices/status";
import { checkout } from "@/lib/payments/adapter";

export function CheckoutStatus({ status }: { status: InvoiceStatus }) {
  const presentation = {
    pending: { icon: Info, title: "Online checkout unavailable", message: checkout.message },
    paid: { icon: CircleCheck, title: "Invoice paid", message: "Payment has been confirmed." },
    cancelled: { icon: Ban, title: "Invoice cancelled", message: "Contact the sender if you need a replacement." },
    expired: { icon: Timer, title: "Invoice expired", message: "Ask the sender for an updated invoice." },
    processing: { icon: Clock3, title: "Payment processing", message: "The payment is awaiting confirmation." },
    needs_review: { icon: Info, title: "Payment under review", message: "Contact the sender for an update." },
    draft: { icon: Info, title: "Invoice unavailable", message: "Ask the sender for a published invoice." },
  }[status];
  const Icon = presentation.icon;

  return <div className={"checkout-notice " + (status === "paid" ? "checkout-paid" : "")}>
    <Icon size={20} strokeWidth={1.75} /><div><h2>{presentation.title}</h2><p>{presentation.message}</p></div>
  </div>;
}
