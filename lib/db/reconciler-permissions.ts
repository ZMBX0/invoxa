import "server-only";
import { paymentDb } from "./client";

// Report each effective privilege separately. A checkout or job must fail closed.
export async function reconcilerPermissions() {
  const [row] = await paymentDb()<({ role: string; checks: Record<string, boolean> })[]>`
    select current_user::text as role, jsonb_build_object(
      'reconciler_member', pg_has_role(current_user, 'invoxa_reconciler', 'member'),
      'reconciler_inherited', pg_has_role(current_user, 'invoxa_reconciler', 'usage'),
      'outside_app_role', not pg_has_role(current_user, 'invoxa_app', 'member'),
      'unprivileged', not exists (select 1 from pg_catalog.pg_roles where rolname in (current_user, session_user)
        and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)),
      'no_users_read', not has_any_column_privilege(current_user, 'invoxa.users', 'SELECT'),
      'no_nonces_read', not has_any_column_privilege(current_user, 'invoxa.auth_nonces', 'SELECT'),
      'no_sessions_read', not has_any_column_privilege(current_user, 'invoxa.sessions', 'SELECT'),
      'payments_insert', has_table_privilege(current_user, 'invoxa.payments', 'INSERT'),
      'status_update', has_column_privilege(current_user, 'invoxa.invoices', 'status', 'UPDATE'),
      'no_recipient_update', not has_column_privilege(current_user, 'invoxa.invoices', 'recipient', 'UPDATE')
    ) as checks
  `;
  if (!row) throw new Error("Could not read reconciler permissions.");
  const failed = Object.keys(row.checks).filter((key) => row.checks[key] !== true);
  return { role: row.role, failed, safe: failed.length === 0 };
}
