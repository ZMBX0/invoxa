import { apiMerchant } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { endpoint, json, readJson, throttle } from "@/lib/http";
import { profileSchema } from "@/lib/validation/schemas";

export const GET = endpoint(async () => json({ merchant: await apiMerchant() }));

export const POST = endpoint(async (request) => {
  const merchant = await apiMerchant();
  await throttle("profile", merchant.id, 30);
  const { displayName } = await readJson(request, profileSchema);
  const sql = db();
  await sql`update invoxa.users set display_name = ${displayName || null} where id = ${merchant.id}`;
  return json({ displayName });
});
