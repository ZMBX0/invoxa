import { createHash, timingSafeEqual } from "node:crypto";
import { reconcilerPermissions } from "@/lib/db/reconciler-permissions";
import { json } from "@/lib/http";
import { reconcileBatch } from "@/lib/payments/direct";

export const maxDuration = 60;
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret))) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (!process.env.PAYMENT_DATABASE_URL) return json({ healthy: false, reason: "payment_database_not_configured" }, 503);
  try {
    const permissions = await reconcilerPermissions();
    if (!permissions.safe) return json({ healthy: false, reason: "reconciler_permissions",
      role: permissions.role, failed: permissions.failed }, 503);
    const processed = await reconcileBatch();
    const rpcErrors = processed.filter((item) => item.status === "rejected").length;
    return json({ healthy: rpcErrors === 0, examined: processed.length, rpcErrors }, rpcErrors ? 503 : 200);
  } catch (error) {
    console.error("INVOXA reconciliation unavailable", error instanceof Error ? error.name : "UnknownError");
    return json({ healthy: false, reason: "reconciler_unavailable" }, 503);
  }
}
