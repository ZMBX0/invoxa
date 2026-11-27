import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

const bin = process.env.INVOXA_TEST_PG_BIN;
if (!bin) throw new Error("Set INVOXA_TEST_PG_BIN to the directory containing PostgreSQL initdb and postgres.");
const pg = (command) => join(resolve(bin), command + (process.platform === "win32" ? ".exe" : ""));
const token = () => randomBytes(32).toString("hex");
const appPort = Number(process.env.INVOXA_TEST_HTTP_PORT ?? 3088);
const dbPort = Number(process.env.INVOXA_TEST_PG_PORT ?? 35492);
if (![appPort, dbPort].every((port) => Number.isInteger(port) && port >= 1024 && port <= 65535) || appPort === dbPort) {
  throw new Error("Use distinct valid unprivileged ports for the application and PostgreSQL.");
}
const local = "127.0.0.1";
const url = "http://" + local + ":" + appPort;
const dbUrl = (role, secret) => "postgresql://" + role + ":" + secret + "@" + local + ":" + dbPort + "/postgres";
const base = await mkdtemp(join(tmpdir(), "invoxa-checkout-"));
const data = join(base, "db");
const pwfile = join(base, "pg-init-password");
const adminPassword = token();
await writeFile(pwfile, adminPassword + "\n", { mode: 0o600, flag: "wx" });
try {
  execFileSync(pg("initdb"), ["-D", data, "-U", "postgres", "--auth=scram-sha-256", "--pwfile=" + pwfile,
    "--encoding=UTF8", "--no-locale"], { stdio: "ignore", windowsHide: true });
} finally {
  await unlink(pwfile);
}

const database = spawn(pg("postgres"), ["-D", data, "-h", local, "-p", String(dbPort)], {
  stdio: "ignore", windowsHide: true,
});
const started = once(database, "spawn");
const dbExit = once(database, "exit");
let app;
let stopping = false;
const close = () => {
  if (stopping) return;
  stopping = true;
  app?.kill();
  database.kill();
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
try {
  await started;
  const admin = postgres(dbUrl("postgres", adminPassword), { max: 1, connect_timeout: 2, prepare: false });
  const appPassword = token();
  const reconcilerPassword = token();
  const cron = token();
  try {
    const deadline = Date.now() + 20_000;
    for (;;) {
      try { await admin`select 1`; break; } catch (error) {
        if (Date.now() >= deadline || database.exitCode !== null) throw error;
        await delay(250);
      }
    }
    for (const migration of ["202611260001_foundation.sql", "202611270001_nile_checkout.sql"]) {
      const source = await readFile(new URL("../supabase/migrations/" + migration, import.meta.url), "utf8");
      await admin.unsafe(source).simple();
    }
    // These hex strings are generated locally for this newly created, isolated cluster.
    await admin.unsafe("create role invoxa_stage_app login password '" + appPassword + "'; grant invoxa_app to invoxa_stage_app;").simple();
    await admin.unsafe("create role invoxa_stage_reconciler login password '" + reconcilerPassword
      + "'; grant invoxa_reconciler to invoxa_stage_reconciler;").simple();
  } finally { await admin.end({ timeout: 3 }); }

  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", local, "--port", String(appPort)], {
    stdio: "inherit", windowsHide: true, env: { ...process.env,
      APP_ORIGIN: url, DATABASE_URL: dbUrl("invoxa_stage_app", appPassword),
      PAYMENT_DATABASE_URL: dbUrl("invoxa_stage_reconciler", reconcilerPassword), CRON_SECRET: cron,
      ENABLE_BASE_SEPOLIA_PAYMENTS: "true", ENABLE_TRON_NILE_PAYMENTS: "true", BASE_NETWORK: "sepolia",
      BASE_RPC_URL: "https://sepolia.base.org", BASE_SEPOLIA_RPC_URL: "https://sepolia.base.org",
      DATABASE_POOL_SIZE: "2", TRUSTED_CLIENT_IP_HEADER: "",
    },
  });
  const appExit = once(app, "exit");
  const deadline = Date.now() + 25_000;
  for (;;) {
    try {
      const res = await fetch(url + "/api/internal/reconcile", {
        headers: { Authorization: "Bearer " + cron }, signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) throw new Error("Reconciliation health HTTP " + res.status);
      console.log("Isolated testnet checkout ready at " + url);
      console.log("Restricted reconciler health: " + JSON.stringify(await res.json()));
      break;
    } catch (error) {
      if (Date.now() >= deadline || app.exitCode !== null) throw error;
      await delay(500);
    }
  }
  // In the isolated environment, also handle settlement if a payer closes the page.
  const scheduled = setInterval(() => {
    void fetch(url + "/api/internal/reconcile", {
      headers: { Authorization: "Bearer " + cron }, signal: AbortSignal.timeout(55_000),
    }).then(async (response) => { await response.body?.cancel(); }).catch(() => {});
  }, 2 * 60_000);
  try { await Promise.race([appExit, dbExit]); }
  finally { clearInterval(scheduled); }
} finally { close(); }
