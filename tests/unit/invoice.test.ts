import { describe, expect, it } from "vitest";
import { formatUsdc, parseUsdc } from "@/lib/invoices/money";
import { canCancel, displayDate } from "@/lib/invoices/status";
import { networks } from "@/lib/blockchain/networks";
import { listHref, readFilters } from "@/lib/invoices/filters";
import { createSchema, editSchema, invoiceFields } from "@/lib/validation/schemas";

describe("USDC atomic amounts", () => {
  it("represents fractions and PostgreSQL bigint limits exactly", () => {
    expect(parseUsdc("0.000001")).toBe(1n);
    expect(parseUsdc("1234567890.123456")).toBe(1234567890123456n);
    expect(parseUsdc("9223372036854.775807")).toBe(9223372036854775807n);
    expect(formatUsdc("9223372036854775807")).toBe("9,223,372,036,854.775807");
    expect(formatUsdc("1000000")).toBe("1.00");
  });

  it.each(["0", "-1", "+1", ".25", "0.0000001", "1e3", "1,000", "9223372036854.775808"])(
    "rejects the invalid amount %s", (amount) => expect(() => parseUsdc(amount)).toThrow(),
  );
});

describe("invoice validation", () => {
  const fields = { description: " Design work ", amount: "21.123456" };

  it("trims public text and handles optional private metadata", () => {
    expect(invoiceFields.parse(fields)).toEqual({
      clientName: "", clientEmail: "", description: "Design work", amount: "21.123456", dueDate: "",
    });
    expect(invoiceFields.safeParse({ ...fields, dueDate: "2027-02-29" }).success).toBe(false);
    expect(invoiceFields.safeParse({ ...fields, clientEmail: "invalid@" }).success).toBe(false);
  });

  it("limits editable operations to draft and publish", () => {
    const requestId = "e7937cbf-dfec-4738-af01-9372abac1bbf";
    expect(createSchema.safeParse({ ...fields, requestId, intent: "paid" }).success).toBe(false);
    expect(editSchema.safeParse({ ...fields, revision: 0, intent: "publish" }).success).toBe(false);
    expect(canCancel("draft")).toBe(true);
    expect(canCancel("pending")).toBe(true);
    expect(canCancel("expired")).toBe(false);
    expect(canCancel("processing")).toBe(false);
  });

  it("keeps filters across pagination and formats due dates in UTC", () => {
    const filter = readFilters({ q: " design ", status: "pending", page: "2" });
    expect(listHref("/invoices", 3, filter)).toBe("/invoices?q=design&status=pending&page=3");
    expect(readFilters({ status: "invalid", page: ["2"] })).toEqual({ search: "", status: undefined, page: 1 });
    expect(displayDate("2027-01-08")).toBe("Jan 8, 2027");
    expect(displayDate("invalid")).toBe("—");
  });

  it("maps Base mainnet and Base Sepolia to distinct native USDC contracts", () => {
    expect(networks[8453].chain.id).toBe(8453);
    expect(networks[84532].chain.id).toBe(84532);
    expect(networks[8453].token).not.toBe(networks[84532].token);
  });
});
