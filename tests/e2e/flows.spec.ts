import { randomUUID } from "node:crypto";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { TronWeb, Trx } from "tronweb";

const origin = "http://127.0.0.1:3087";
const headers = { Origin: origin };
const wallet = () => privateKeyToAccount(generatePrivateKey());

async function authenticate(request: APIRequestContext) {
  const account = wallet();
  const challenge = await request.post("/api/auth/challenge", { headers, data: { address: account.address } });
  expect(challenge.status(), await challenge.text()).toBe(200);
  const { message } = await challenge.json();
  const signature = await account.signMessage({ message });
  const response = await request.post("/api/auth/verify", { headers, data: { signature } });
  expect(response.status(), await response.text()).toBe(200);
  return { challenge, signature };
}

test("TRON Nile signs in, rejects replay and shows the correct currency", async ({ page }) => {
  const account = TronWeb.createRandom();
  await page.goto("/");
  await page.getByRole("combobox", { name: "Invoice network" }).selectOption("19501");
  await expect(page).toHaveURL(/network=tron-nile/);
  await expect(page.getByText("INVOICING ON TRON NILE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByRole("button", { name: "TronLink", exact: true })).toBeVisible();
  await expect.poll(() => page.locator('img[src="/wallets/tronlink.png"]').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  const challenge = await page.request.post("/api/auth/tron/challenge", { headers, data: { address: account.address } });
  expect(challenge.status(), await challenge.text()).toBe(200);
  const { message } = await challenge.json();
  const signature = Trx.signMessageV2(message, account.privateKey.slice(2));
  const wrong = Trx.signMessageV2(message + " altered", account.privateKey.slice(2));
  const invalid = await page.request.post("/api/auth/tron/verify", { headers, data: { signature: wrong } });
  expect(invalid.status(), await invalid.text()).toBe(401);
  const verified = await page.request.post("/api/auth/tron/verify", { headers, data: { signature } });
  expect(verified.status(), await verified.text()).toBe(200);
  const replay = await page.request.post("/api/auth/tron/verify", { headers, data: { signature } });
  expect(replay.status()).toBe(401);
  const create = await page.request.post("/api/invoices", { headers, data: {
    amount: "1.230041", description: "Nile test invoice", requestId: randomUUID(), intent: "publish",
  } });
  expect(create.status(), await create.text()).toBe(201);
  const { id } = await create.json();
  await page.goto("/invoices/" + id);
  await expect(page.getByText("1.230041 USDT", { exact: true })).toBeVisible();
});

test("TronLink callback resumes only the browser that initiated the sign-in", async ({ browser, request }) => {
  const context = await browser.newContext();
  try {
    const account = TronWeb.createRandom();
    const start = await context.request.post("/api/auth/tron/challenge", { headers, data: { address: account.address, mobile: true } });
    expect(start.status(), await start.text()).toBe(200);
    const { message, actionId } = await start.json();
    const signature = Trx.signMessageV2(message, account.privateKey.slice(2));
    const callback = await request.post("/api/auth/tron/callback", { data: { actionId, code: 0, signedData: signature } });
    expect(callback.status(), await callback.text()).toBe(200);
    expect(callback.headers()["set-cookie"]).toBeUndefined();
    const stranger = await request.post("/api/auth/tron/verify", { headers, data: {} });
    expect(stranger.status()).toBe(401);
    const resume = await context.request.post("/api/auth/tron/verify", { headers, data: {} });
    expect(resume.status(), await resume.text()).toBe(200);
    expect(await resume.json()).toEqual({ ok: true });
  } finally {
    await context.close();
  }
});

test("testnet checkout requires a valid private invite and same-origin exchange", async ({ page }) => {
  const bad = await page.request.post("/api/checkout/access", { headers, data: { invite: "b".repeat(43) } });
  expect(bad.status()).toBe(403);
  expect(bad.headers()["set-cookie"]).toBeUndefined();
  const crossOrigin = await page.request.post("/api/checkout/access", {
    headers: { Origin: "https://example.invalid" }, data: { invite: "a".repeat(43) },
  });
  expect(crossOrigin.status()).toBe(403);
  await page.goto("/testnet-checkout#invite=" + "a".repeat(43));
  await page.getByRole("button", { name: "Enable testnet checkout in this browser" }).click();
  await expect(page.getByRole("status")).toContainText("Testnet checkout is available");
  await expect(page).toHaveURL(origin + "/testnet-checkout");
  const cookie = (await page.context().cookies()).find((item) => item.name === "invoxa_testnet");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict" });
  expect(cookie?.value).not.toBe("a".repeat(43));
});

async function injectWallet(page: Page) {
  const account = wallet();
  await page.exposeFunction("signInvoxaTestMessage", (hex: Hex) => account.signMessage({ message: { raw: hex } }));
  await page.addInitScript(({ address }) => {
    const fixture = window as typeof window & {
      ethereum?: unknown;
      signInvoxaTestMessage: (message: string) => Promise<string>;
    };
    let chain = "0x1";
    const listeners = new Map<string, (value: string) => void>();
    const provider = {
      on(event: string, listener: (value: string) => void) { listeners.set(event, listener); },
      removeListener(event: string) { listeners.delete(event); },
      async request({ method, params }: { method: string; params?: (string | { chainId: string })[] }) {
        switch (method) {
          case "eth_requestAccounts":
          case "eth_accounts": return [address];
          case "eth_chainId": return chain;
          case "wallet_switchEthereumChain":
            chain = (params?.[0] as { chainId: string }).chainId;
            listeners.get("chainChanged")?.(chain);
            return null;
          case "personal_sign": return fixture.signInvoxaTestMessage(String(params?.[0]));
          default: throw Object.assign(new Error("Unsupported wallet method: " + method), { code: 4200 });
        }
      },
    };
    Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
  }, { address: account.address });
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test("entry page and protected redirects work at the specified viewport widths", async ({ page }, testInfo) => {
  for (const width of [375, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const response = await page.goto("/");
    expect(response?.headers()["content-security-policy"]).toContain("strict-dynamic");
    await expect(page.getByRole("heading", { name: "Get paid in stablecoins." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
    await noOverflow(page);
    if (width === 1440 || width === 390) {
      await page.screenshot({ path: testInfo.outputPath("entry-" + width + ".png"), fullPage: true });
    }
  }
  await page.goto("/invoices/new");
  await expect(page).toHaveURL(origin + "/");
});

test("wallet dialog displays the announced logo and keeps a scrollable mobile layout", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.addInitScript(() => {
    const icon = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="orange"/></svg>');
    window.addEventListener("eip6963:requestProvider", () => {
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: {
        info: { name: "Fixture Wallet", rdns: "test.fixture.wallet", uuid: "d075bcb7-93b4-4fa7-9cbe-4861f98ce540", icon },
        provider: { request: async () => "0x14a34" },
      } }));
    });
  });
  await page.goto("/");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth)).toBe("none");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Connect wallet" }).click();
  const dialog = page.getByRole("dialog");
  const logo = dialog.getByRole("button", { name: "Fixture Wallet" }).locator("img");
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(96);
  await expect(dialog.locator(".wallet-dialog-mark")).toHaveCSS("background-color", "rgb(0, 64, 255)");
});

test("Nile wallet options are separate and the address fallback is hidden until needed", async ({ page }) => {
  await page.goto("/?network=tron-nile");
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "TronLink", exact: true })).toBeVisible();
  if (process.env.REOWN_PROJECT_ID) {
    await expect(dialog.getByRole("button", { name: "TokenPocket", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "WalletConnect", exact: true })).toBeVisible();
  }
  await expect(dialog.getByRole("textbox", { name: "TRON Nile wallet address" })).toHaveCount(0);
  await expect(dialog.getByText("Open INVOXA inside TronLink")).toHaveCount(0);
});

test("desktop TronLink identifies an official Nile node when the genesis RPC fails", async ({ page }) => {
  const account = TronWeb.createRandom();
  await page.exposeFunction("signInvoxaTronMessage", (message: string) => Trx.signMessageV2(message, account.privateKey.slice(2)));
  await page.addInitScript(({ address }) => {
    const injected = window as typeof window & { signInvoxaTronMessage: (message: string) => Promise<string> };
    const provider = {
      isTronLink: true, on() {}, removeListener() {},
      tronWeb: {
        defaultAddress: { base58: address }, fullNode: { host: "https://nile.trongrid.io/" },
        trx: {
          getBlockByNumber: async () => { throw new Error("Network Error"); },
          signMessageV2: injected.signInvoxaTronMessage,
        },
      },
      async request({ method }: { method: string }) {
        if (method === "eth_requestAccounts") return [address];
        throw new Error("Method not supported");
      },
    };
    Object.defineProperty(window, "tron", { value: provider });
    window.addEventListener("TIP6963:requestProvider", () => window.dispatchEvent(new CustomEvent("TIP6963:announceProvider", {
      detail: { info: { name: "TronLink", rdns: "org.tronlink.www" }, provider },
    })));
  }, { address: account.address });
  await page.goto("/?network=tron-nile");
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await page.getByRole("button", { name: "TronLink", exact: true }).click();
  await expect(page).toHaveURL(origin + "/overview");
});

test("external mobile TronLink opens the built-in browser without a chain override or signing request", async ({ browser }) => {
  const mobile = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1" });
  try {
    const page = await mobile.newPage();
    const requests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/auth/tron/")) requests.push(req.url());
    });
    await page.goto("/?network=tron-nile");
    await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
    await page.getByRole("button", { name: "TronLink", exact: true }).click();
    const link = await page.getByRole("link", { name: "Open INVOXA in TronLink", exact: true }).getAttribute("href");
    const payload = JSON.parse(new URL(link!).searchParams.get("param")!);
    expect(payload).toMatchObject({ action: "open", url: origin + "/?network=tron-nile" });
    expect(payload).not.toHaveProperty("chainId");
    expect(payload).not.toHaveProperty("callbackUrl");
    expect(requests).toEqual([]);
  } finally { await mobile.close(); }
});

test("wallet SIWE, draft editing, publication, public checkout, cancellation and sign-out", async ({ page, browser, context }, testInfo) => {
  const uncaught: string[] = [];
  page.on("pageerror", (error) => uncaught.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await injectWallet(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Browser wallet" }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("No invoices yet")).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("overview-1440.png"), fullPage: true });

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Display name").fill("Studio Meridian");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Display name saved")).toBeVisible();
  await page.getByRole("link", { name: "Invoices", exact: true }).click();
  await page.getByRole("link", { name: "Create invoice" }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Enter an invoice description.")).toBeVisible();

  await page.getByLabel("Client name").fill("Private Client Name");
  await page.getByLabel("Client email").fill("private-fixture@example.test");
  await page.getByLabel("Description", { exact: true }).fill("Brand strategy");
  await page.getByLabel("Amount", { exact: true }).fill("1234.567891");
  await expect(page.getByText("1,234.567891", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Cancel invoice" })).toBeVisible();
  await expect(page.getByText("A public link is available after publishing.")).toBeVisible();

  await page.getByRole("link", { name: "Edit draft" }).click();
  await page.getByLabel("Description", { exact: true }).fill("Brand strategy and design");
  await page.getByRole("button", { name: "Publish invoice" }).click();
  const publicUrl = page.getByRole("textbox", { name: "Public invoice URL" });
  await expect(publicUrl).toHaveValue(/\/i\/[A-Za-z0-9_-]{32}$/);
  const link = await publicUrl.inputValue();
  const invoiceId = page.url().split("/").at(-1)!;
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Invoice link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  const customer = await browser.newContext({ viewport: { width: 375, height: 850 } });
  const checkout = await customer.newPage();
  const response = await checkout.goto(link);
  expect(response?.status()).toBe(200);
  await expect(checkout.getByText("Studio Meridian")).toBeVisible();
  await expect(checkout.getByText("Online checkout unavailable")).toBeVisible();
  await expect(checkout.getByRole("button", { name: /pay now|pay with/i })).toHaveCount(0);
  expect(await response?.text()).not.toContain("private-fixture@example.test");
  expect(await response?.text()).not.toContain("Private Client Name");
  expect(await response?.text()).not.toContain(invoiceId);
  await noOverflow(checkout);
  await checkout.screenshot({ path: testInfo.outputPath("public-invoice-375.png"), fullPage: true });

  await page.getByRole("link", { name: "Invoices", exact: true }).first().click();
  await page.getByRole("searchbox", { name: "Search invoices" }).fill("strategy");
  await page.getByLabel("Invoice status").selectOption("pending");
  await page.getByRole("button", { name: "Apply" }).click();
  const actions = page.getByRole("button", { name: /Actions for INV-/ });
  await expect(actions).toHaveCount(1);
  await actions.click();
  await page.getByRole("dialog").getByRole("link", { name: "Open invoice" }).click();

  await page.getByRole("button", { name: "Cancel invoice" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel invoice" }).click();
  await expect(page.getByText("Invoice cancelled", { exact: true })).toBeVisible();
  await checkout.reload();
  await expect(checkout.getByRole("heading", { name: "Invoice cancelled" })).toBeVisible();
  await customer.close();

  await page.setViewportSize({ width: 390, height: 850 });
  await page.getByRole("button", { name: "Open workspace menu" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Payments" }).click();
  await expect(page.getByRole("heading", { name: "No confirmed payments" })).toBeVisible();
  await noOverflow(page);
  await page.getByRole("button", { name: "Open workspace menu" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(origin + "/");
  await page.goto("/overview");
  await expect(page).toHaveURL(origin + "/");
  expect(uncaught).toEqual([]);
});

test("rejects wrong origin, missing sessions and nonce replay", async ({ request }) => {
  const unsigned = await request.post("/api/invoices", { headers, data: {} });
  expect(unsigned.status()).toBe(401);
  const badOrigin = await request.post("/api/auth/challenge", { headers: { Origin: "https://example.com" }, data: {} });
  expect(badOrigin.status()).toBe(403);
  const { challenge, signature } = await authenticate(request);
  const oldCookie = challenge.headers()["set-cookie"].split(";")[0];
  const replay = await request.post("/api/auth/verify", { headers: { ...headers, Cookie: oldCookie }, data: { signature } });
  expect(replay.status()).toBe(401);
});

test("scopes records by owner and handles retried creation and concurrent draft edits", async ({ playwright }) => {
  const owner = await playwright.request.newContext({ baseURL: origin });
  const other = await playwright.request.newContext({ baseURL: origin });
  try {
    await authenticate(owner);
    await authenticate(other);
    const values = { requestId: randomUUID(), description: "Private work", amount: "2.000001", intent: "draft" };
    const responses = await Promise.all([
      owner.post("/api/invoices", { headers, data: values }),
      owner.post("/api/invoices", { headers, data: values }),
    ]);
    expect(responses.map((response) => response.status()), await responses[0].text()).toEqual([201, 201]);
    const { id } = await responses[0].json();
    expect(await responses[1].json()).toEqual({ id });
    const path = "/api/invoices/" + id;
    expect((await other.get(path)).status()).toBe(404);
    expect((await other.post(path + "/cancel", { headers, data: { revision: 1 } })).status()).toBe(404);
    const draft = { ...values, revision: 1, intent: "publish", clientEmail: "never-public@example.test" };
    const edits = await Promise.all([
      owner.patch(path, { headers, data: draft }),
      owner.patch(path, { headers, data: draft }),
    ]);
    expect(edits.map((item) => item.status()).sort()).toEqual([200, 409]);
    const { invoice } = await (await owner.get(path)).json();
    expect(invoice.amount_atomic).toBe("2000001");
    expect(invoice.status).toBe("pending");
    expect(invoice.revision).toBe(2);
    const immutable = await owner.patch(path, { headers, data: { ...draft, revision: 2, amount: "3" } });
    expect(immutable.status()).toBe(409);
    const denied = await owner.post("/api/invoices", { headers, data: { ...values, intent: "paid" } });
    expect(denied.status()).toBe(400);
  } finally {
    await owner.dispose();
    await other.dispose();
  }
});
