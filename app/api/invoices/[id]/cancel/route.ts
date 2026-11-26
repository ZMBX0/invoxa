import { apiMerchant } from "@/lib/auth/session";
import { AppError, endpoint, json, readJson, throttle } from "@/lib/http";
import { cancelInvoice } from "@/lib/invoices/repository";
import { cancelSchema, invoiceIdSchema } from "@/lib/validation/schemas";
type Context = { params: Promise<{ id: string }> };

export const POST = endpoint<Context>(async (request, { params }) => {
  const merchant = await apiMerchant();
  await throttle("invoice-write", merchant.id, 75);
  const id = invoiceIdSchema.safeParse((await params).id);
  if (!id.success) throw new AppError(404, "not_found", "Invoice not found.");
  const { revision } = await readJson(request, cancelSchema);
  return json(await cancelInvoice(merchant, id.data, revision));
});
