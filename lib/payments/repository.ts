import "server-only";
import type { Merchant } from "@/lib/auth/session";
import type { ChainId } from "@/lib/blockchain/networks";
import { db } from "@/lib/db/client";

export type Payment = {
  id: string;
  invoice_id: string;
  invoice_number: string;
  chain_id: ChainId;
  amount_atomic: string;
  payer: string;
  transaction_hash: string;
  confirmed_at: Date;
};

export async function listPayments(merchant: Merchant, options: { invoiceId?: string; page?: number } = {}) {
  const sql = db();
  const size = 20;
  const id = options.invoiceId ?? null;
  const rows = await sql<Payment[]>`
    select p.id, p.invoice_id, i.invoice_number, p.chain_id, p.amount_atomic::text, p.payer,
      p.transaction_hash, p.confirmed_at
    from invoxa.payments p join invoxa.invoices i on i.id = p.invoice_id and i.chain_id = p.chain_id
    where i.user_id = ${merchant.id} and p.chain_id = ${merchant.chain_id}
      and (${id}::uuid is null or p.invoice_id = ${id})
    order by p.confirmed_at desc, p.id desc
    limit ${size + 1} offset ${((options.page ?? 1) - 1) * size}
  `;
  return { payments: rows.slice(0, size), hasMore: rows.length > size };
}
