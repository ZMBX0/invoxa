"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, FileText, LoaderCircle, LockKeyhole, Wallet } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { NetworkLabel } from "@/components/ui/brand";
import { FieldError } from "@/components/ui/primitives";
import { shortWallet } from "@/lib/blockchain/networks";
import { mutate, RequestError } from "@/lib/client-api";
import { invoiceFields } from "@/lib/validation/schemas";
import { formatUsdc, parseUsdc } from "@/lib/invoices/money";
import { displayDate, todayUtc } from "@/lib/invoices/status";

type Fields = { clientName: string; clientEmail: string; description: string; amount: string; dueDate: string };
type Draft = { id: string; revision: number; fields: Fields; number: string };

const empty: Fields = { clientName: "", clientEmail: "", description: "", amount: "", dueDate: "" };

function previewAmount(amount: string) {
  try { return formatUsdc(parseUsdc(amount.trim())); } catch { return "—"; }
}

export function InvoiceForm({ wallet, merchantName, network, currency, draft }: {
  wallet: string; merchantName: string; network: string; currency: string; draft?: Draft;
}) {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>(draft?.fields ?? empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"draft" | "publish" | null>(null);
  const requestId = useRef<string | null>(null);
  const sending = useRef(false);

  function field(name: keyof Fields) {
    return {
      id: name,
      name,
      value: fields[name],
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFields({ ...fields, [name]: event.target.value });
        setErrors({ ...errors, [name]: "" });
      },
      "aria-invalid": Boolean(errors[name]),
      "aria-describedby": errors[name] ? name + "-error" : undefined,
    };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const clicked = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent = clicked?.value === "publish" ? "publish" : "draft";
    const result = invoiceFields.safeParse(fields);
    const failures: Record<string, string> = result.success ? {} : Object.fromEntries(
      result.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
    );
    if (intent === "publish" && fields.dueDate && fields.dueDate < todayUtc()) failures.dueDate = "Choose today or a future date to publish.";
    setErrors(failures);
    const first = Object.keys(failures)[0];
    if (first) document.getElementById(first)?.focus();
    if (!result.success || first) return;

    sending.current = true;
    setBusy(intent);
    try {
      requestId.current ??= window.crypto.randomUUID();
      const created = await mutate<{ id: string }>(draft ? "/api/invoices/" + draft.id : "/api/invoices", {
        ...result.data,
        intent,
        ...(draft ? { revision: draft.revision } : { requestId: requestId.current }),
      }, draft ? "PATCH" : "POST");
      toast.success(intent === "publish" ? "Invoice published" : "Draft saved");
      router.push("/invoices/" + created.id);
      router.refresh();
    } catch (error) {
      if (error instanceof RequestError && error.field) {
        setErrors({ [error.field]: error.message });
        document.getElementById(error.field)?.focus();
      } else {
        setErrors({ form: (error as Error).message });
      }
      sending.current = false;
      setBusy(null);
    }
  }

  return <div className="invoice-editor">
    <form noValidate onSubmit={save} className="panel invoice-form">
      <div className="panel-heading"><h2>Invoice details</h2></div>
      <div className="form-body">
        <div className="field-row">
          <div className="field"><label htmlFor="clientName">Client name <span>Optional</span></label>
            <input {...field("clientName")} maxLength={100} placeholder="Client or company" />
            <FieldError id="clientName-error" message={errors.clientName} /></div>
          <div className="field"><label htmlFor="clientEmail">Client email <span>Optional</span></label>
            <input {...field("clientEmail")} type="email" maxLength={254} placeholder="name@example.com" />
            <FieldError id="clientEmail-error" message={errors.clientEmail} /></div>
        </div>
        <div className="field"><label htmlFor="description">Description</label>
          <textarea {...field("description")} required maxLength={1000} rows={4} placeholder="What is this invoice for?" />
          <FieldError id="description-error" message={errors.description} /></div>
        <div className="field-row">
          <div className="field"><label htmlFor="amount">Amount</label>
            <div className="input-with-suffix"><input {...field("amount")} required inputMode="decimal" maxLength={20} placeholder="0.00" />
              <span>{currency}</span></div><FieldError id="amount-error" message={errors.amount} /></div>
          <div className="field"><label htmlFor="dueDate">Due date <span>Optional · UTC</span></label>
            <input {...field("dueDate")} type="date" />
            <FieldError id="dueDate-error" message={errors.dueDate} /></div>
        </div>
        <div className="field"><span className="field-label">Recipient wallet</span>
          <div className="receiver"><Wallet size={17} /><span title={wallet}>{shortWallet(wallet)}</span><NetworkLabel label={network} /></div></div>
        <FieldError id="save-error" message={errors.form} />
      </div>
      <div className="form-actions">
        <button type="submit" name="intent" value="draft" className="button button-secondary" disabled={Boolean(busy)}>
          {busy === "draft" && <LoaderCircle size={16} className="spin" />} Save draft</button>
        <button type="submit" name="intent" value="publish" className="button button-primary" disabled={Boolean(busy)}>
          Publish invoice {busy === "publish" ? <LoaderCircle size={16} className="spin" /> : <ArrowUpRight size={16} />}</button>
      </div>
    </form>
    <aside className="editor-preview">
      <div className="panel">
        <div className="preview-heading"><span className="metric-icon blue"><FileText size={17} /></span>
          <div><h2>Invoice preview</h2>{draft && <p>{draft.number}</p>}</div></div>
        <div className="preview-body">
          <div className="preview-from"><span>From</span><strong>{merchantName}</strong></div>
          <div className="preview-amount"><span>Amount due</span><strong>{previewAmount(fields.amount)} <small>{currency}</small></strong></div>
          <div className="preview-description"><span>Description</span><p>{fields.description.trim() || "—"}</p></div>
          <div className="preview-due"><span>Due date</span><strong>{displayDate(fields.dueDate || null)}</strong></div>
        </div>
      </div>
      <p className="publish-note"><LockKeyhole size={15} /> Invoice terms are fixed once published.</p>
    </aside>
  </div>;
}
