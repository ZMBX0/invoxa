import "server-only";
import { randomBytes } from "node:crypto";
import { nileId, type ChainId } from "@/lib/blockchain/networks";
import { paymentDb } from "@/lib/db/client";
import { AppError } from "@/lib/http";
import type { PaymentTerms, PaymentVerification } from "./adapter";
import { bindNileApproval, broadcastNile, buildNileTransaction, checkNileApproval, findRecentBasePayment, verifyDirectPayment } from "./verify";
import { baseReadiness, nileReadiness } from "./preflight";

type Attempt = {
  id: string; invoice_id: string; chain_id: ChainId; status: string; invoice_status: string;
  token: string; recipient: string; payer: string; amount_atomic: string; reference: string;
  provider_payment_id: string | null; candidate_hash: string | null;
  unsigned_transaction: Awaited<ReturnType<typeof buildNileTransaction>> | null;
  due_date: string | null; published_at: Date; created_at: Date; review_reason: string | null;
};

export function checkoutEnabled(chainId: ChainId) {
  return Boolean(process.env.PAYMENT_DATABASE_URL && process.env.CRON_SECRET)
    && (chainId === 84532 && process.env.ENABLE_BASE_SEPOLIA_PAYMENTS === "true"
      || chainId === nileId && process.env.ENABLE_TRON_NILE_PAYMENTS === "true");
}

const unavailable = () => new AppError(409, "checkout_unavailable", "Online checkout is unavailable for this invoice.");
const legacyBaseReview = "The transaction does not contain the exact invoice payment instructions.";
const legacyNileReview = "The Nile request expired without a solidified transaction. Check the explorer before retrying.";
const recheckable = (attempt: Attempt) => attempt.status === "needs_review" && (attempt.review_reason === legacyBaseReview || attempt.review_reason === legacyNileReview);
const outdated = () => new AppError(404, "attempt_not_found", "The payment attempt could not be found.");
const terms = (row: Attempt): PaymentTerms => ({
  reference: row.reference, chainId: row.chain_id, token: row.token, recipient: row.recipient,
  payer: row.payer, amountAtomic: row.amount_atomic,
});

export async function startAttempt(publicId: string, payer: string) {
  const [draft] = await paymentDb()<Attempt[]>`
    select id, chain_id, recipient, token, amount_atomic::text from invoxa.invoices
    where public_id = ${publicId} and status = 'pending' and published_at is not null
      and (due_date is null or due_date >= (now() at time zone 'UTC')::date)
  `;
  if (!draft || !checkoutEnabled(draft.chain_id)) throw unavailable();
  if (draft.recipient === payer) throw new AppError(400, "self_payment", "Use a different wallet to pay this invoice.");
  const intent = terms({ ...draft, payer, reference: randomBytes(32).toString("hex") });
  const unsigned = draft.chain_id === nileId ? await buildNileTransaction(intent) : null;
  const quote = unsigned ? await nileReadiness(intent, unsigned) : await baseReadiness(intent);

  return paymentDb().begin(async (sql) => {
    const [invoice] = await sql<Attempt[]>`
      select id, chain_id, recipient, token, amount_atomic::text from invoxa.invoices
      where public_id = ${publicId} and status = 'pending' and published_at is not null
        and (due_date is null or due_date >= (now() at time zone 'UTC')::date)
      for update
    `;
    if (!invoice || invoice.chain_id !== draft.chain_id || invoice.recipient !== draft.recipient
      || invoice.token !== draft.token || invoice.amount_atomic !== draft.amount_atomic) throw unavailable();
    const [active] = await sql`
      select id from invoxa.payment_attempts
      where invoice_id = ${invoice.id} and chain_id = ${invoice.chain_id} and payer = ${payer}
        and provider = 'direct-testnet' and status in ('created', 'submitted', 'needs_review') limit 1
    `;
    if (active) throw new AppError(409, "active_payment", "This wallet already has an open payment. Reopen the original checkout or contact the recipient before paying again.");
    const [attempt] = await sql`
    insert into invoxa.payment_attempts
        (invoice_id, chain_id, provider, reference, payer, provider_payment_id, unsigned_transaction, status)
      select i.id, i.chain_id, 'direct-testnet', ${intent.reference}, ${payer}, ${unsigned?.txID ?? null},
        ${unsigned ? sql.json(JSON.parse(JSON.stringify(unsigned))) : null}, ${"created"}
      from invoxa.invoices i where i.id = ${invoice.id} and i.status = 'pending'
        and (i.due_date is null or i.due_date >= (now() at time zone 'UTC')::date)
      returning id
    `;
    if (!attempt) throw unavailable();
    return {
      reference: intent.reference, token: intent.token,
      ...quote, ...(unsigned ? { transaction: unsigned, hash: unsigned.txID } : {}),
    };
  });
}

const attemptColumns = () => paymentDb()`
  a.id, a.invoice_id, a.chain_id, a.status, a.reference, a.payer, a.provider_payment_id, a.candidate_hash,
  a.unsigned_transaction, a.review_reason, a.created_at, i.token, i.recipient, i.amount_atomic::text,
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

export async function resumeAttempt(attempt: Attempt) {
  const status = await reconcileAttempt(attempt);
  const { chain_id: chainId, payer, reference, token, unsigned_transaction: transaction } = attempt;
  if (attempt.invoice_status !== "pending" || (attempt.due_date && attempt.due_date < new Date().toISOString().slice(0, 10))) return status;
  if (chainId === nileId && transaction && status.observed === "not_seen"
    && ["created", "submitted"].includes(status.status) && transaction.raw_data.expiration > Date.now()) {
    return { ...status, ...await nileReadiness(terms(attempt), transaction), payer, reference, token, transaction };
  }
  if (chainId === 84532 && status.status === "created" && !status.hash) {
    return { ...status, ...await baseReadiness(terms(attempt)), reference, payer, token };
  }
  return status;
}

export async function submitNile(attempt: Attempt, hash: string, signature: string, feeLimit?: number) {
  if (attempt.chain_id !== nileId || !attempt.unsigned_transaction) {
    throw new AppError(400, "invalid_transaction", "The transaction is not bound to this payment attempt.");
  }
  if (attempt.status === "created" || attempt.status === "submitted") {
    if (attempt.unsigned_transaction.raw_data.expiration <= Date.now()) return reconcileAttempt(attempt);
    const signed = bindNileApproval(attempt.unsigned_transaction, hash, signature, feeLimit);
    const alternateFee = hash !== attempt.provider_payment_id;
    if (alternateFee && attempt.status !== "created") {
      throw new AppError(409, "attempt_locked", "This payment is already bound to an approved transaction.");
    }
    if (alternateFee) await nileReadiness(terms(attempt), signed);
    await checkNileApproval(signed);
    const unsigned = { ...attempt.unsigned_transaction, txID: signed.txID,
      raw_data: { ...attempt.unsigned_transaction.raw_data, fee_limit: signed.raw_data.fee_limit }, raw_data_hex: signed.raw_data_hex };
    const sql = paymentDb();
    const [ready] = await sql`
      update invoxa.payment_attempts set status = 'submitted', updated_at = now(),
        provider_payment_id = ${hash},
        unsigned_transaction = ${sql.json(JSON.parse(JSON.stringify(unsigned)))}
      where id = ${attempt.id} and provider_payment_id = ${attempt.provider_payment_id}
        and (status = 'created' or (status = 'submitted' and not ${alternateFee}))
        and exists (select 1 from invoxa.invoices where id = ${attempt.invoice_id} and status = 'pending'
          and (due_date is null or due_date >= (now() at time zone 'UTC')::date))
      returning id
    `;
    if (!ready) throw new AppError(409, "attempt_locked", "A wallet approval is already being processed. Reopen the invoice to check it.");
    await broadcastNile(signed, terms(attempt), hash);
    return reconcileAttempt({ ...attempt, status: "submitted", provider_payment_id: hash, unsigned_transaction: unsigned });
  }
  return reconcileAttempt(attempt);
}

function response(attempt: Attempt, observed?: "not_seen" | "included") {
  const expires = attempt.unsigned_transaction?.raw_data.expiration;
  return { status: attempt.status, observed, reason: attempt.review_reason, hash: attempt.provider_payment_id ?? attempt.candidate_hash,
    resumable: observed === "not_seen" && !!expires && expires > Date.now() };
}

async function storeVerification(attempt: Attempt, verdict: Exclude<PaymentVerification, { status: "pending" }>) {
  return paymentDb().begin(async (tx) => {
    const [current] = await tx<Attempt[]>`
      select ${attemptColumns()} from invoxa.payment_attempts a join invoxa.invoices i
        on i.id = a.invoice_id and i.chain_id = a.chain_id
      where a.id = ${attempt.id} for update of a, i
    `;
    if (!current || (!["created", "submitted"].includes(current.status) && !recheckable(current))) return current ?? attempt;
    if (current.provider_payment_id !== attempt.provider_payment_id
      || (recheckable(current) && verdict.status === "needs_review")) return current;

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
    const boundHash = current.chain_id === nileId && verdict.status === "verified" ? verdict.hash : current.provider_payment_id;
    const [updated] = await tx<{ status: string }[]>`
      update invoxa.payment_attempts set status = ${status}, review_reason = ${reason}, provider_payment_id = ${boundHash}, updated_at = now()
      where id = ${current.id} returning status
    `;
    return { ...current, status: updated.status, review_reason: reason, provider_payment_id: boundHash };
  });
}

export async function reconcileAttempt(attempt: Attempt, discoverBase = false): Promise<ReturnType<typeof response>> {
  if (discoverBase && attempt.chain_id === 84532 && attempt.status === "created" && !attempt.candidate_hash) {
    const proof = await findRecentBasePayment(terms(attempt), attempt.created_at);
    if (proof.status === "verified") return submitBase(attempt, proof.hash);
    if (proof.status === "pending" && proof.hash) return submitBase(attempt, proof.hash);
    if (proof.status !== "pending") return response(await storeVerification(attempt, proof));
    return response(attempt, proof.observed);
  }
  const hash = attempt.provider_payment_id ?? attempt.candidate_hash;
  if (!hash || (!["created", "submitted"].includes(attempt.status) && !recheckable(attempt))) return response(attempt);
  const raw = attempt.unsigned_transaction?.raw_data;
  const proof = await verifyDirectPayment(hash, terms(attempt), raw?.expiration, raw?.timestamp);
  if (proof.status !== "pending") return response(await storeVerification(attempt, proof));
  if (attempt.status === "submitted") await paymentDb()`update invoxa.payment_attempts set updated_at = now()
    where id = ${attempt.id} and status = 'submitted'`;
  return response(attempt, proof.observed);
}

export async function reconcileBatch() {
  const sql = paymentDb();
  const attempts = await sql<Attempt[]>`
    select ${attemptColumns()} from invoxa.payment_attempts a join invoxa.invoices i
      on i.id = a.invoice_id and i.chain_id = a.chain_id
    where a.provider = 'direct-testnet' and (a.status = 'submitted'
      or (a.status = 'created' and (a.chain_id = ${nileId} or (a.chain_id = 84532
        and a.created_at > now() - interval '60 minutes' and a.created_at < now() - interval '90 seconds'
        and a.updated_at < now() - interval '4 minutes' and i.status = 'pending')))
      or (a.status = 'needs_review' and a.review_reason in (${legacyBaseReview}, ${legacyNileReview})))
    order by (a.status <> 'submitted'), a.updated_at limit 20
  `;
  return Promise.allSettled(attempts.map(async (attempt) => {
    try {
      await reconcileAttempt(attempt, true);
      if (attempt.chain_id === 84532 && attempt.status === "created") await sql`update invoxa.payment_attempts
        set updated_at = now() where id = ${attempt.id} and status = 'created'`;
    }
    catch (error) {
      await sql`update invoxa.payment_attempts set updated_at = now() where id = ${attempt.id} and status = 'submitted'`;
      throw error;
    }
  }));
}
