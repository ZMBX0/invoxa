import { createHash, timingSafeEqual } from "node:crypto";
import { paymentDb } from "@/lib/db/client";
import { json } from "@/lib/http";
import { reconcileBatch } from "@/lib/payments/direct";

export const maxDuration = 60;
const digest = (value: string) => createHash("sha256").update(value).digest();

async function restrictedConnection() {
  const [permissions] = await paymentDb()<{ safe: boolean }[]>`
    select pg_has_role(current_user, 'invoxa_reconciler', 'member')
      and not pg_has_role(current_user, 'invoxa_app', 'member')
      and not exists (select 1 from pg_catalog.pg_roles where rolname = current_user
        and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb))
      and not has_table_privilege(current_user, 'invoxa.users', 'SELECT')
      and not has_table_privilege(current_user, 'invoxa.auth_nonces', 'SELECT')
      and not has_table_privilege(current_user, 'invoxa.sessions', 'SELECT')
      and has_table_privilege(current_user, 'invoxa.payments', 'INSERT')
      and has_column_privilege(current_user, 'invoxa.invoices', 'status', 'UPDATE')
      and not has_column_privilege(current_user, 'invoxa.invoices', 'recipient', 'UPDATE')
      as safe
  `;
  return permissions?.safe === true;
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret))) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (!process.env.PAYMENT_DATABASE_URL) return json({ healthy: false, reason: "payment_database_not_configured" }, 503);
  try {
    if (!await restrictedConnection()) return json({ healthy: false, reason: "reconciler_permissions" }, 503);
    const processed = await reconcileBatch();
    const rpcErrors = processed.filter((item) => item.status === "rejected").length;
    return json({ healthy: rpcErrors === 0, examined: processed.length, rpcErrors }, rpcErrors ? 503 : 200);
  } catch (error) {
    console.error("INVOXA reconciliation unavailable", error instanceof Error ? error.name : "UnknownError");
    return json({ healthy: false, reason: "reconciler_unavailable" }, 503);
  }
}
