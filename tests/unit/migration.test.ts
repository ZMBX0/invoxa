import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("PostgreSQL foundation migration", () => {
  let db: PGlite;
  const recipient = "0x" + "1".repeat(40);
  let merchant: string;
  let draft: string;
  let upgraded: string;

  beforeAll(async () => {
    db = await PGlite.create();
    const sql = await readFile(new URL("../../supabase/migrations/202611260001_foundation.sql", import.meta.url), "utf8");
    await db.exec(sql);
    const { rows: [user] } = await db.query<{ id: string }>("insert into invoxa.users (wallet) values ($1) returning id", [recipient]);
    merchant = user.id;
    const { rows: [invoice] } = await db.query<{ id: string }>(
      "insert into invoxa.invoices (request_id, user_id, invoice_number, recipient, description, amount_atomic, chain_id) " +
      "values (gen_random_uuid(), $1, 'INV-000000000001', $2, 'Work', 1, 84532) returning id",
      [merchant, recipient],
    );
    draft = invoice.id;
    upgraded = await readFile(new URL("../../supabase/migrations/202611270001_nile_checkout.sql", import.meta.url), "utf8");
    await db.exec(upgraded);
  });

  afterAll(async () => { await db?.close(); });

  it("guards invoice identities, publication, and post-publication terms", async () => {
    await expect(db.query("update invoxa.invoices set chain_id = 8453 where id = $1", [draft])).rejects.toThrow(/identity is immutable/);
    await db.query(
      "update invoxa.invoices set status = 'pending', public_id = $2, merchant_name = 'Studio', published_at = now() where id = $1",
      [draft, "a".repeat(32)],
    );
    await expect(db.query("update invoxa.invoices set amount_atomic = 2 where id = $1", [draft])).rejects.toThrow(/terms are immutable/);
    await expect(db.query("update invoxa.invoices set status = 'paid' where id = $1", [draft])).rejects.toThrow(/Invalid invoice transition/);
  });

  it("keeps payment writes and settlement transitions outside the application role", async () => {
    await db.exec("set role invoxa_app");
    try {
      const { rows } = await db.query("select id from invoxa.invoice_read where id = $1", [draft]);
      expect(rows).toHaveLength(1);
      await expect(db.exec("insert into invoxa.payments default values")).rejects.toThrow(/permission denied/);
      await expect(db.exec("insert into invoxa.payment_attempts default values")).rejects.toThrow(/permission denied/);
      await expect(db.query("update invoxa.invoices set status = 'processing' where id = $1", [draft])).rejects.toThrow(/Invalid invoice transition/);
    } finally {
      await db.exec("reset role");
    }
    await db.query("update invoxa.invoices set status = 'processing' where id = $1", [draft]);
    await expect(db.query("update invoxa.invoices set status = 'paid' where id = $1", [draft])).rejects.toThrow(/verified payment is required/);
  });

  it("rejects browser-role access and cross-chain payment attempts", async () => {
    await db.exec("create role test_browser nologin; set role test_browser;");
    try {
      await expect(db.exec("select * from invoxa.invoice_read")).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
    await expect(db.query(
      "insert into invoxa.payment_attempts (invoice_id, chain_id, provider, reference) values ($1, 8453, 'test', 'test')",
      [draft],
    )).rejects.toThrow(/foreign key/);
  });

  it("preserves Base rows and scopes Nile currencies and settlement writes by network", async () => {
    const { rows: [base] } = await db.query("select token, amount_atomic::text as amount from invoxa.invoices where id = $1", [draft]);
    expect(base).toEqual({ token: "0x036cbd53842c5426634e7929541ec2318f3dcf7e", amount: "1" });
    const wallet = "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf";
    await db.exec("set role invoxa_app");
    let nileInvoice: string;
    try {
      const { rows: [user] } = await db.query<{ id: string }>("insert into invoxa.users (wallet) values ($1) returning id", [wallet]);
      const { rows: [nile] } = await db.query<{ id: string; token: string }>(
        "insert into invoxa.invoices (request_id, user_id, invoice_number, recipient, description, amount_atomic, chain_id) "
        + "values (gen_random_uuid(), $1, 'INV-000000000003', $2, 'Nile work', 1000001, 19501) returning id, token",
        [user.id, wallet],
      );
      expect(nile.token).toBe("TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf");
      nileInvoice = nile.id;
      await expect(db.query(
        "insert into invoxa.invoices (request_id, user_id, invoice_number, recipient, description, amount_atomic, chain_id) "
        + "values (gen_random_uuid(), $1, 'INV-000000000004', $2, 'Wrong format', 1000001, 84532)", [user.id, wallet],
      )).rejects.toThrow(/invoices_network_terms/);
      await expect(db.query("update invoxa.invoices set token = $2 where id = $1", [nile.id, recipient])).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
    await db.exec("set role invoxa_reconciler");
    try {
      await expect(db.exec("select * from invoxa.users")).rejects.toThrow(/permission denied/);
      await expect(db.query(
        "insert into invoxa.payment_attempts (invoice_id, chain_id, provider, reference, payer) "
        + "values ($1, 8453, 'direct-testnet', $2, $3)", [nileInvoice, "a".repeat(64), recipient],
      )).rejects.toThrow();
    } finally {
      await db.exec("reset role");
    }
  });

  it("derives expiration at the end of the stated UTC date", async () => {
    const { rows: [invoice] } = await db.query<{ id: string }>(
      "insert into invoxa.invoices (request_id, user_id, invoice_number, recipient, description, amount_atomic, chain_id, " +
      "due_date, status, public_id, merchant_name, published_at) " +
      "values (gen_random_uuid(), $1, 'INV-000000000002', $2, 'Work', 1, 84532, '2025-01-02', " +
      "'pending', $3, 'Studio', '2025-01-01T23:59:59Z') returning id",
      [merchant, recipient, "b".repeat(32)],
    );
    const { rows: [status] } = await db.query("select effective_status from invoxa.invoice_read where id = $1", [invoice.id]);
    expect(status).toEqual({ effective_status: "expired" });
    await expect(db.query("update invoxa.invoices set status = 'cancelled' where id = $1", [invoice.id])).rejects.toThrow(/Invalid invoice transition/);
  });
});
