import { apiMerchant } from "@/lib/auth/session";
import { AppError, endpoint, json, readJson, throttle } from "@/lib/http";
import { getInvoice, updateDraft } from "@/lib/invoices/repository";
import { editSchema, invoiceIdSchema } from "@/lib/validation/schemas";
type Context = { params: Promise<{ id: string }> };

export const GET = endpoint<Context>(async (_, { params }) => {
  const merchant = await apiMerchant();
  const id = invoiceIdSchema.safeParse((await params).id);
  const invoice = id.success ? await getInvoice(merchant, id.data) : null;
  if (!invoice) throw new AppError(404, "not_found", "Invoice not found.");
  return json({ invoice });
});

export const PATCH = endpoint<Context>(async (request, { params }) => {
  const merchant = await apiMerchant();
  await throttle("invoice-write", merchant.id, 75);
  const id = invoiceIdSchema.safeParse((await params).id);
  if (!id.success) throw new AppError(404, "not_found", "Invoice not found.");
  const values = await readJson(request, editSchema);
  return json(await updateDraft(merchant, id.data, values));
});
