import "server-only";
import { randomBytes } from "node:crypto";
import { type z } from "zod";
import type { Merchant } from "@/lib/auth/session";
import type { ChainId } from "@/lib/blockchain/networks";
import { shortWallet } from "@/lib/blockchain/networks";
import { db } from "@/lib/db/client";
import { AppError } from "@/lib/http";
import type { createSchema, editSchema } from "@/lib/validation/schemas";
import { parseUsdc } from "./money";
import { todayUtc, type InvoiceStatus } from "./status";

export type Invoice = {
  id: string;
  invoice_number: string;
  public_id: string | null;
  merchant_name: string | null;
  client_name: string | null;
  client_email: string | null;
  description: string;
  recipient: string;
  chain_id: ChainId;
  amount_atomic: string;
  due_date: string | null;
  status: InvoiceStatus;
  revision: number;
  created_at: Date;
  published_at: Date | null;
};

export type PublicInvoice = Pick<Invoice,
  "invoice_number" | "description" | "recipient" | "chain_id" | "amount_atomic" | "due_date" |
  "status" | "created_at" | "published_at"> & { merchant_name: string };

const invoiceColumns = () => db()`
  id, invoice_number, public_id, merchant_name, client_name, client_email, description, recipient, chain_id,
  amount_atomic::text, due_date::text, effective_status as status, revision, created_at, published_at
`;

export async function getInvoice(merchant: Merchant, id: string) {
  const sql = db();
  const [invoice] = await sql<Invoice[]>`
    select ${invoiceColumns()} from invoxa.invoice_read
    where id = ${id} and user_id = ${merchant.id} and chain_id = ${merchant.chain_id}
  `;
  return invoice ?? null;
}

export async function getPublicInvoice(publicId: string, chainId: ChainId) {
  const sql = db();
  const [invoice] = await sql<PublicInvoice[]>`
    select invoice_number, merchant_name, description, recipient, chain_id, amount_atomic::text,
      due_date::text, effective_status as status, created_at, published_at
    from invoxa.invoice_read
    where public_id = ${publicId} and chain_id = ${chainId} and published_at is not null
  `;
  return invoice ?? null;
}

export async function listInvoices(merchant: Merchant, filter: {
  search?: string; status?: InvoiceStatus; page?: number; pageSize?: number;
} = {}) {
  const sql = db();
  const page = filter.page ?? 1;
  const size = filter.pageSize ?? 12;
  const search = filter.search ?? "";
  const status = filter.status ?? null;
  const invoices = await sql<Invoice[]>`
    select ${invoiceColumns()} from invoxa.invoice_read
    where user_id = ${merchant.id} and chain_id = ${merchant.chain_id}
      and (${status}::invoxa.invoice_status is null or effective_status = ${status})
      and (${search} = '' or position(lower(${search}) in lower(concat_ws(' ', invoice_number, client_name, description))) > 0)
    order by created_at desc, id desc limit ${size + 1} offset ${(page - 1) * size}
  `;
  return { invoices: invoices.slice(0, size), hasMore: invoices.length > size };
}

export async function overview(merchant: Merchant) {
  const sql = db();
  const [metrics, recent] = await Promise.all([
    sql<{ received: string; outstanding: string; paid: string }[]>`
      select
        (select coalesce(sum(p.amount_atomic), 0)::text from invoxa.payments p
          join invoxa.invoices i on i.id = p.invoice_id and i.chain_id = p.chain_id
          where i.user_id = ${merchant.id} and p.chain_id = ${merchant.chain_id}) as received,
        coalesce(sum(amount_atomic) filter (where effective_status in ('pending', 'processing', 'needs_review')), 0)::text as outstanding,
        count(*) filter (where effective_status = 'paid')::text as paid
      from invoxa.invoice_read where user_id = ${merchant.id} and chain_id = ${merchant.chain_id}
    `,
    listInvoices(merchant, { pageSize: 5 }),
  ]);
  return { ...metrics[0], recent: recent.invoices };
}

function assertPublishDate(values: z.infer<typeof createSchema> | z.infer<typeof editSchema>) {
  if (values.intent === "publish" && values.dueDate && values.dueDate < todayUtc()) {
    throw new AppError(400, "invalid_due_date", "Choose today or a future date to publish.", "dueDate");
  }
}

export async function createInvoice(merchant: Merchant, values: z.infer<typeof createSchema>) {
  const sql = db();
  const publish = values.intent === "publish";
  const existingQuery = () => sql<{ id: string }[]>`
    select id from invoxa.invoices where user_id = ${merchant.id}
      and chain_id = ${merchant.chain_id} and request_id = ${values.requestId}
  `;
  const [existing] = await existingQuery();
  if (existing) return existing;
  assertPublishDate(values);

  const [created] = await sql<{ id: string }[]>`
    insert into invoxa.invoices (
      request_id, user_id, invoice_number, public_id, merchant_name, recipient, chain_id,
      client_name, client_email, description, amount_atomic, due_date, status, published_at
    )
    select ${values.requestId}, u.id, ${"INV-" + randomBytes(6).toString("hex").toUpperCase()},
      ${publish ? randomBytes(24).toString("base64url") : null},
      case when ${publish} then coalesce(u.display_name, ${shortWallet(merchant.wallet)}) else null end,
      u.wallet, ${merchant.chain_id}, ${values.clientName || null}, ${values.clientEmail || null},
      ${values.description}, ${parseUsdc(values.amount).toString()}, ${values.dueDate || null},
      ${publish ? "pending" : "draft"}, case when ${publish} then now() else null end
    from invoxa.users u where u.id = ${merchant.id}
    on conflict (user_id, chain_id, request_id) do nothing returning id
  `;
  if (created) return created;
  const [retry] = await existingQuery();
  if (!retry) throw new AppError(409, "invoice_conflict", "The invoice could not be created. Try again.");
  return retry;
}

async function invoiceConflict(merchant: Merchant, id: string): Promise<never> {
  if (!(await getInvoice(merchant, id))) throw new AppError(404, "not_found", "Invoice not found.");
  throw new AppError(409, "invoice_changed", "This invoice changed or can no longer be edited. Reload to see its current status.");
}

export async function updateDraft(merchant: Merchant, id: string, values: z.infer<typeof editSchema>) {
  assertPublishDate(values);
  const sql = db();
  const publish = values.intent === "publish";
  const [updated] = await sql<{ id: string }[]>`
    update invoxa.invoices i set
      client_name = ${values.clientName || null}, client_email = ${values.clientEmail || null},
      description = ${values.description}, amount_atomic = ${parseUsdc(values.amount).toString()},
      due_date = ${values.dueDate || null}, status = ${publish ? "pending" : "draft"},
      public_id = ${publish ? randomBytes(24).toString("base64url") : null},
      merchant_name = case when ${publish} then coalesce(u.display_name, ${shortWallet(merchant.wallet)}) else null end,
      published_at = case when ${publish} then now() else null end, updated_at = now(), revision = i.revision + 1
    from invoxa.users u where i.user_id = u.id and i.id = ${id} and i.user_id = ${merchant.id}
      and i.chain_id = ${merchant.chain_id} and i.status = 'draft' and i.revision = ${values.revision}
    returning i.id
  `;
  return updated ?? invoiceConflict(merchant, id);
}

export async function cancelInvoice(merchant: Merchant, id: string, revision: number) {
  const sql = db();
  const [updated] = await sql<{ id: string }[]>`
    update invoxa.invoices set status = 'cancelled', updated_at = now(), revision = revision + 1
    where id = ${id} and user_id = ${merchant.id} and chain_id = ${merchant.chain_id} and revision = ${revision}
      and (status = 'draft' or (status = 'pending' and (due_date is null or due_date >= (now() at time zone 'UTC')::date)))
    returning id
  `;
  if (updated) return updated;
  const current = await getInvoice(merchant, id);
  if (current?.status === "cancelled") return { id: current.id };
  return invoiceConflict(merchant, id);
}
