import "server-only";
import { randomBytes } from "node:crypto";
import { nileId, type ChainId } from "@/lib/blockchain/networks";
import { paymentDb } from "@/lib/db/client";
import { AppError } from "@/lib/http";
import type { PaymentTerms, PaymentVerification } from "./adapter";
import { baseData, broadcastNile, buildNileTransaction, verifyDirectPayment } from "./verify";

type Attempt = {
  id: string; invoice_id: string; chain_id: ChainId; status: string; invoice_status: string;
  token: string; recipient: string; payer: string; amount_atomic: string; reference: string;
  provider_payment_id: string | null; candidate_hash: string | null;
  unsigned_transaction: Awaited<ReturnType<typeof buildNileTransaction>> | null;
  due_date: string | null; published_at: Date; review_reason: string | null;
};

export function checkoutEnabled(chainId: ChainId, previewAccess = false) {
  return Boolean(process.env.PAYMENT_DATABASE_URL && process.env.CRON_SECRET)
    && (chainId === 84532 && (previewAccess || process.env.ENABLE_BASE_SEPOLIA_PAYMENTS === "true")
      || chainId === nileId && (previewAccess || process.env.ENABLE_TRON_NILE_PAYMENTS === "true"));
}

const unavailable = () => new AppError(409, "checkout_unavailable", "Online checkout is unavailable for this invoice.");
const outdated = () => new AppError(404, "attempt_not_found", "The payment attempt could not be found.");
const terms = (row: Attempt): PaymentTerms => ({
  reference: row.reference, chainId: row.chain_id, token: row.token, recipient: row.recipient,
  payer: row.payer, amountAtomic: row.amount_atomic,
});

export async function startAttempt(publicId: string, payer: string, previewAccess: boolean) {
  const sql = paymentDb();
  const [invoice] = await sql<Attempt[]>`
    select id, chain_id, recipient, token, amount_atomic::text from invoxa.invoices
    where public_id = ${publicId} and status = 'pending' and published_at is not null
      and (due_date is null or due_date >= (now() at time zone 'UTC')::date)
  `;
  if (!invoice || !checkoutEnabled(invoice.chain_id, previewAccess)) throw unavailable();
  if (invoice.recipient === payer) throw new AppError(400, "self_payment", "Use a different wallet to pay this invoice.");
  const intent = terms({ ...invoice, payer, reference: randomBytes(32).toString("hex") });
  const unsigned = invoice.chain_id === nileId ? await buildNileTransaction(intent) : null;
  const [attempt] = await sql`
    insert into invoxa.payment_attempts
      (invoice_id, chain_id, provider, reference, payer, provider_payment_id, unsigned_transaction, status)
    select i.id, i.chain_id, 'direct-testnet', ${intent.reference}, ${payer}, ${unsigned?.txID ?? null},
      ${unsigned ? sql.json(JSON.parse(JSON.stringify(unsigned))) : null}, ${unsigned ? "submitted" : "created"}
    from invoxa.invoices i where i.id = ${invoice.id} and i.status = 'pending'
      and (i.due_date is null or i.due_date >= (now() at time zone 'UTC')::date)
    returning id
  `;
  if (!attempt) throw unavailable();
  return {
    reference: intent.reference, token: intent.token,
    ...(unsigned ? { transaction: unsigned, hash: unsigned.txID } : { data: baseData(intent) }),
  };
}

const attemptColumns = () => paymentDb()`
  a.id, a.invoice_id, a.chain_id, a.status, a.reference, a.payer, a.provider_payment_id, a.candidate_hash,
  a.unsigned_transaction, a.review_reason, i.token, i.recipient, i.amount_atomic::text,
  i.status as invoice_status, i.due_date::text, i.published_at
`;

export async function getAttempt(publicId: string, reference: string) {
  const sql = paymentDb();
  const [attempt] = await sql<Attempt[]>`
    select ${attemptColumns()} from invoxa.payment_attempts a join invoxa.invoices i
      on i.id = a.invoice_id and i.chain_id = a.chain_id
    where i.public_id = ${publicId} and a.reference = ${reference} and a.provider = 'direct-testnet'
  `;
  if (!attempt) throw outdated();
  return attempt;
}

export async function submitBase(attempt: Attempt, hash: string) {
  if (attempt.chain_id !== 84532 || !/^0x[0-9a-f]{64}$/.test(hash)) {
    throw new AppError(400, "invalid_transaction", "Enter a valid Base Sepolia transaction ID.");
  }
  const [updated] = await paymentDb()<Attempt[]>`
    update invoxa.payment_attempts set candidate_hash = ${hash}, status = 'submitted', updated_at = now()
    where id = ${attempt.id} and status in ('created', 'submitted')
      and (candidate_hash is null or candidate_hash = ${hash})
    returning candidate_hash
  `;
  if (!updated && attempt.candidate_hash !== hash) throw new AppError(409, "attempt_locked", "This attempt already has a transaction ID.");
  return reconcileAttempt({ ...attempt, candidate_hash: hash, status: updated ? "submitted" : attempt.status });
}

export async function submitNile(attempt: Attempt, hash: string, signature: string) {
  if (attempt.chain_id !== nileId || hash !== attempt.provider_payment_id || !attempt.unsigned_transaction) {
    throw new AppError(400, "invalid_transaction", "The transaction is not bound to this payment attempt.");
  }
  if (attempt.status === "submitted") {
    await broadcastNile({ ...attempt.unsigned_transaction, signature: [signature] } as Parameters<typeof broadcastNile>[0],
      terms(attempt), hash);
  }
  return reconcileAttempt(attempt);
}

function response(attempt: Attempt) {
  return { status: attempt.status, reason: attempt.review_reason, hash: attempt.provider_payment_id ?? attempt.candidate_hash };
}

async function storeVerification(attempt: Attempt, verdict: Exclude<PaymentVerification, { status: "pending" }>) {
  return paymentDb().begin(async (tx) => {
    const [current] = await tx<Attempt[]>`
      select ${attemptColumns()} from invoxa.payment_attempts a join invoxa.invoices i
        on i.id = a.invoice_id and i.chain_id = a.chain_id
      where a.id = ${attempt.id} for update of a, i
    `;
    if (!current || current.status !== "submitted") return current ?? attempt;

    // Broadcasts after cancellation, expiration or another settlement require review.
    const timely = verdict.status === "verified" && verdict.confirmedAt.getTime() >= Math.floor(current.published_at.getTime() / 1000) * 1000
      && (!current.due_date || verdict.confirmedAt.toISOString().slice(0, 10) <= current.due_date);
    const isPayable = current.invoice_status === "pending" || current.invoice_status === "processing";
    let status = verdict.status as string;
    let reason = verdict.status === "verified" ? null : verdict.reason;
    if (verdict.status === "verified") {
      if (timely && isPayable) {
        const [payment] = await tx`
          insert into invoxa.payments
            (invoice_id, chain_id, attempt_id, transaction_hash, log_index, block_number,
             payer, recipient, token, amount_atomic, confirmed_at)
          values (${current.invoice_id}, ${current.chain_id}, ${current.id}, ${verdict.hash}, ${verdict.logIndex},
            ${verdict.block}, ${current.payer}, ${current.recipient}, ${current.token}, ${current.amount_atomic},
            ${verdict.confirmedAt})
          on conflict do nothing returning id
        `;
        if (payment) {
          if (current.invoice_status === "pending") await tx`update invoxa.invoices set status = 'processing' where id = ${current.invoice_id}`;
          await tx`update invoxa.invoices set status = 'paid', revision = revision + 1, updated_at = now() where id = ${current.invoice_id}`;
        } else {
          status = "needs_review";
          reason = "This transaction was already claimed.";
        }
      } else {
        status = "needs_review";
        reason = "A matching payment arrived outside the invoice’s payable state.";
      }
    }
    if (status === "needs_review" && (verdict.status === "verified" || verdict.associated)
      && ["pending", "processing", "expired", "cancelled"].includes(current.invoice_status)) {
      await tx`update invoxa.invoices set status = 'needs_review', revision = revision + 1, updated_at = now()
        where id = ${current.invoice_id}`;
    }
    const [updated] = await tx<{ status: string }[]>`
      update invoxa.payment_attempts set status = ${status}, review_reason = ${reason}, updated_at = now()
      where id = ${current.id} returning status
    `;
    return { ...current, status: updated.status, review_reason: reason };
  });
}

export async function reconcileAttempt(attempt: Attempt) {
  const hash = attempt.provider_payment_id ?? attempt.candidate_hash;
  if (!hash || attempt.status !== "submitted") return response(attempt);
  const proof = await verifyDirectPayment(hash, terms(attempt));
  if (proof.status !== "pending") return response(await storeVerification(attempt, proof));
  const expiry = attempt.unsigned_transaction?.raw_data.expiration;
  if (expiry && expiry < Date.now() - 5 * 60 * 1000) {
    return response(await storeVerification(attempt, { status: "needs_review",
      reason: "The Nile request expired without a solidified transaction. Check the explorer before retrying.", associated: false }));
  }
  await paymentDb()`update invoxa.payment_attempts set updated_at = now()
    where id = ${attempt.id} and status = 'submitted'`;
  return response(attempt);
}

export async function reconcileBatch() {
  const sql = paymentDb();
  const attempts = await sql<Attempt[]>`
    select ${attemptColumns()} from invoxa.payment_attempts a join invoxa.invoices i
      on i.id = a.invoice_id and i.chain_id = a.chain_id
    where a.status = 'submitted' and a.provider = 'direct-testnet'
    order by a.updated_at limit 20
  `;
  return Promise.allSettled(attempts.map(async (attempt) => {
    try { await reconcileAttempt(attempt); }
    catch (error) {
      await sql`update invoxa.payment_attempts set updated_at = now() where id = ${attempt.id} and status = 'submitted'`;
      throw error;
    }
  }));
}
