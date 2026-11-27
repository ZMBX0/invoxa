import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const host = "127.0.0.1";
const appPort = 3087;
const databasePort = 35487;
const origin = "http://" + host + ":" + appPort;

async function waitForApp(child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(1500) });
      const healthy = response.ok;
      await response.body?.cancel();
      if (healthy) return;
    } catch {
      // The production server may still be starting.
    }
    await delay(200);
  }
  throw new Error("INVOXA's production server did not start.");
}

function rpcFixture() {
  return createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk.toString();
    const { id, method } = JSON.parse(body);
    const results = { eth_chainId: "0x14a34", eth_getCode: "0x", eth_call: "0x" };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({
      jsonrpc: "2.0", id, ...(Object.hasOwn(results, method) ? { result: results[method] } :
        { error: { code: -32601, message: "Unsupported test RPC method" } }),
    }));
  });
}

export default async function setup() {
  const db = await PGlite.create();
  const database = new PGLiteSocketServer({ db, host, port: databasePort, maxConnections: 1 });
  const rpc = rpcFixture();
  let child;
  let childDone;

  async function close() {
    if (child?.exitCode === null) child.kill();
    await childDone;
    rpc.closeAllConnections();
    if (rpc.listening) await new Promise((resolve) => rpc.close(resolve));
    await database.stop();
    await db.close();
  }

  try {
    const migration = new URL("../../supabase/migrations/202611260001_foundation.sql", import.meta.url);
    await db.exec(await readFile(migration, "utf8"));
    await db.exec(await readFile(new URL("../../supabase/migrations/202611270001_nile_checkout.sql", import.meta.url), "utf8"));
    await database.start();
    await new Promise((resolve, reject) => { rpc.once("error", reject); rpc.listen(0, host, resolve); });
    child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", host, "--port", String(appPort)], {
      stdio: "inherit",
      env: {
        ...process.env,
        APP_ORIGIN: origin,
        ENABLE_BASE_SEPOLIA_PAYMENTS: "false",
        ENABLE_TRON_NILE_PAYMENTS: "false",
        TESTNET_CHECKOUT_INVITE: "a".repeat(43),
        TESTNET_CHECKOUT_UNTIL: new Date(Date.now() + 3_600_000).toISOString(),
        BASE_NETWORK: "sepolia",
        BASE_RPC_URL: "http://" + host + ":" + rpc.address().port,
        DATABASE_URL: "postgresql://postgres@" + host + ":" + databasePort + "/postgres",
        DATABASE_POOL_SIZE: "1",
        TRUSTED_CLIENT_IP_HEADER: "",
      },
    });
    childDone = once(child, "exit").catch(() => {});
    await once(child, "spawn");
    await waitForApp(child);
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}
