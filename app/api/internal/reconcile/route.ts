import { createHash, timingSafeEqual } from "node:crypto";
import { json } from "@/lib/http";
import { reconcileBatch } from "@/lib/payments/direct";

export const maxDuration = 60;
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !process.env.PAYMENT_DATABASE_URL
    || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret))) {
    return json({ error: "Unauthorized" }, 401);
  }
  const processed = await reconcileBatch();
  return json({ examined: processed.length, rpcErrors: processed.filter((item) => item.status === "rejected").length });
}
