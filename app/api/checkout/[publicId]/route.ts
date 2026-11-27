import { z } from "zod";
import { reconcilerPermissions } from "@/lib/db/reconciler-permissions";
import { getPublicInvoice } from "@/lib/invoices/repository";
import { AppError, endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";
import { addressSchema, publicIdSchema } from "@/lib/validation/schemas";
import { nileId } from "@/lib/blockchain/networks";
import { tronAddress } from "@/lib/blockchain/tron-address";
import { nileFields } from "@/lib/payments/nile-approval";
import { checkoutEnabled, getAttempt, reconcileAttempt, resumeAttempt, startAttempt, submitBase, submitNile } from "@/lib/payments/direct";

type Context = { params: Promise<{ publicId: string }> };
const reference = z.string().regex(/^[0-9a-f]{64}$/);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), payer: z.string().max(42) }),
  z.object({ action: z.literal("status"), reference, discover: z.boolean().optional() }),
  z.object({ action: z.literal("resume"), reference }),
  z.object({ action: z.literal("submit-base"), reference, hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }),
  z.object({ action: z.literal("submit-nile"), reference,
    hash: z.string().regex(/^[0-9a-f]{64}$/), signature: z.string().regex(/^[0-9a-fA-F]{130}$/), feeLimit: z.number().int().positive().max(50_000_000).optional() }),
  z.object({ action: z.literal("diagnose-nile"), reference,
    wallet: z.enum(["tronlink", "tokenpocket", "walletconnect"]), fields: z.array(z.enum(nileFields)).max(nileFields.length) }),
]);

export const POST = endpoint<Context>(async (request, context) => {
  const publicId = publicIdSchema.safeParse((await context.params).publicId);
  if (!publicId.success) throw new AppError(404, "not_found", "Invoice not found.");
  const data = await readJson(request, input);
  const bucket = requestBucket(request);
  await throttle("checkout-" + data.action, bucket, bucket === "shared" ? 300 : 90);
  if (data.action === "start") {
    const invoice = await getPublicInvoice(publicId.data);
    if (!invoice || !checkoutEnabled(invoice.chain_id)) throw new AppError(404, "not_available", "Online checkout is unavailable.");
    let payer: string;
    try { payer = invoice.chain_id === nileId ? tronAddress(data.payer) : addressSchema.parse(data.payer).toLowerCase(); }
    catch { throw new AppError(400, "invalid_payer", "Enter a wallet address for this invoice’s network."); }
    await throttle("checkout-invoice", publicId.data, 25);
    if (!(await reconcilerPermissions()).safe) throw new AppError(503, "checkout_unavailable", "Online checkout is unavailable.");
    return json(await startAttempt(publicId.data, payer));
  }
  if (!process.env.PAYMENT_DATABASE_URL) throw new AppError(404, "not_available", "Online checkout is unavailable.");
  if (!(await reconcilerPermissions()).safe) throw new AppError(503, "checkout_unavailable", "Online checkout is unavailable.");
  const attempt = await getAttempt(publicId.data, data.reference);
  // A Base hash may arrive after checkout is paused. Reporting it never broadcasts a transaction.
  if ((data.action === "submit-nile" || data.action === "resume") && !checkoutEnabled(attempt.chain_id)) {
    throw new AppError(409, "checkout_unavailable", "Online checkout is unavailable. A previously sent payment can still be checked.");
  }
  if (data.action === "diagnose-nile") {
    if (attempt.chain_id !== nileId) throw new AppError(400, "invalid_network", "Nile wallet details require a Nile payment.");
    console.info("INVOXA Nile wallet response", data.wallet, [...new Set(data.fields)].join(","));
    return json({ ok: true });
  }
  if (data.action === "resume") return json(await resumeAttempt(attempt));
  if (data.action === "submit-base") return json(await submitBase(attempt, data.hash.toLowerCase()));
  if (data.action === "submit-nile") return json(await submitNile(attempt, data.hash, data.signature, data.feeLimit));
  return json(await reconcileAttempt(attempt, data.discover));
});
