import { isAddress } from "viem";
import { z } from "zod";
import { parseUsdc } from "@/lib/invoices/money";
import { statuses } from "@/lib/invoices/status";

export const invoiceIdSchema = z.uuid();
export const publicIdSchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const text = (max: number) => z.string().trim().max(max).refine((value) => !value.includes("\0"), "Remove null characters.");

export const invoiceFields = z.object({
  clientName: text(100).optional().default(""),
  clientEmail: z.string().trim().max(254).pipe(z.union([z.email(), z.literal("")])).optional().default(""),
  description: text(1000).min(1, "Enter an invoice description."),
  amount: z.string().trim().superRefine((value, ctx) => {
    try { parseUsdc(value); } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
    }
  }),
  dueDate: z.union([z.iso.date(), z.literal("")]).optional().default(""),
});

export const createSchema = invoiceFields.extend({
  requestId: z.uuid(),
  intent: z.enum(["draft", "publish"]),
});

export const editSchema = invoiceFields.extend({
  revision: z.number().int().min(1).max(2_147_483_646),
  intent: z.enum(["draft", "publish"]),
});

export const cancelSchema = z.object({ revision: editSchema.shape.revision });
export const profileSchema = z.object({ displayName: text(80) });
export const addressSchema = z.string().refine((value) => isAddress(value), "Invalid wallet address.");
export const signatureSchema = z.string().max(24000).regex(/^0x(?:[0-9a-fA-F]{2})+$/);
export const invoiceFilter = z.enum(statuses);
