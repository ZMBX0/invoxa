import { apiMerchant } from "@/lib/auth/session";
import { endpoint, json, readJson, throttle } from "@/lib/http";
import { createInvoice } from "@/lib/invoices/repository";
import { createSchema } from "@/lib/validation/schemas";

export const POST = endpoint(async (request) => {
  const merchant = await apiMerchant();
  await throttle("invoice-write", merchant.id, 75);
  const values = await readJson(request, createSchema);
  return json(await createInvoice(merchant, values), 201);
});
