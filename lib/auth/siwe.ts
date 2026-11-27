import "server-only";
import { randomBytes } from "node:crypto";
import { createPublicClient, getAddress, http, verifyMessage, type Hex } from "viem";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";
import { appConfig } from "@/lib/config";
import { db } from "@/lib/db/client";
import { AppError } from "@/lib/http";
import { challengeTtl, cookieHash, hashToken, newToken, sessionTtl } from "./session";

type Challenge = { nonce: string; wallet: `0x${string}`; message: string };

export async function issueChallenge(address: string) {
  const config = appConfig();
  const wallet = getAddress(address);
  const nonce = randomBytes(16).toString("hex");
  const token = newToken();
  const issuedAt = new Date();
  const expirationTime = new Date(issuedAt.getTime() + challengeTtl * 1000);
  const message = createSiweMessage({
    address: wallet,
    domain: config.url.host,
    scheme: config.url.protocol.slice(0, -1),
    uri: config.url.origin,
    chainId: config.chainId,
    version: "1",
    nonce,
    issuedAt,
    expirationTime,
    statement: "Sign in to INVOXA. This signature does not authorize a transaction.",
  });
  const sql = db();
  const previous = await cookieHash("challenge");
  await sql.begin(async (tx) => {
    if (previous) await tx`delete from invoxa.auth_nonces where id_hash = ${previous}`;
    await tx`delete from invoxa.auth_nonces where id_hash in
      (select id_hash from invoxa.auth_nonces where expires_at <= now() limit 100)`;
    await tx`delete from invoxa.rate_limits where (scope, key, bucket) in
      (select scope, key, bucket from invoxa.rate_limits where bucket < now() - interval '1 day'
       limit 100 for update skip locked)`;
    await tx`insert into invoxa.auth_nonces (id_hash, nonce, wallet, message, expires_at)
      values (${hashToken(token)}, ${nonce}, ${wallet.toLowerCase()}, ${message}, ${expirationTime})`;
  });
  return { token, message };
}

const invalidChallenge = () => new AppError(401, "invalid_challenge", "Your sign-in request expired. Please start again.");

export async function verifyChallenge(signature: Hex) {
  const tokenHash = await cookieHash("challenge");
  if (!tokenHash) throw invalidChallenge();

  const config = appConfig();
  const sql = db();
  const [challenge] = await sql<Challenge[]>`
    select nonce, wallet, message from invoxa.auth_nonces
    where id_hash = ${tokenHash} and chain_id is null and expires_at > now()
  `;
  if (!challenge) throw invalidChallenge();

  // Verify the stored challenge against the current deployment before checking its signature.
  const parsed = parseSiweMessage(challenge.message);
  if (parsed.uri !== config.url.origin || parsed.domain !== config.url.host
    || parsed.chainId !== config.chainId || parsed.version !== "1"
    || parsed.nonce !== challenge.nonce || !parsed.expirationTime || parsed.expirationTime <= new Date()) {
    throw invalidChallenge();
  }

  const client = createPublicClient({ chain: config.network.chain, transport: http(config.rpc, { timeout: 8000, retryCount: 0 }) });
  if (await client.getChainId() !== config.chainId) {
    throw new AppError(503, "rpc_network_mismatch", "Wallet verification is temporarily unavailable.");
  }
  const proof = { address: challenge.wallet, message: challenge.message, signature };
  const code = await client.getCode({ address: challenge.wallet });
  // An EOA proof is recovered locally. Deployed and counterfactual smart wallets
  // are verified by the chain-aware client.
  const valid = (!code && await verifyMessage(proof).catch(() => false)) || await client.verifySiweMessage({
    address: challenge.wallet,
    message: challenge.message,
    signature,
    domain: config.url.host,
    scheme: config.url.protocol.slice(0, -1),
    nonce: challenge.nonce,
  });
  if (!valid) throw new AppError(401, "invalid_signature", "The wallet signature could not be verified.");

  const session = newToken();
  const oldSession = await cookieHash("session");
  await sql.begin(async (tx) => {
    const [consumed] = await tx`delete from invoxa.auth_nonces where id_hash = ${tokenHash} and chain_id is null and expires_at > now() returning id_hash`;
    if (!consumed) throw invalidChallenge();

    await tx`insert into invoxa.users (wallet) values (${challenge.wallet}) on conflict (wallet) do nothing`;
    const [user] = await tx<{ id: string }[]>`select id from invoxa.users where wallet = ${challenge.wallet}`;
    if (oldSession) await tx`delete from invoxa.sessions where id_hash = ${oldSession}`;
    await tx`delete from invoxa.sessions where id_hash in
      (select id_hash from invoxa.sessions where expires_at <= now() limit 100)`;
    await tx`insert into invoxa.sessions (id_hash, user_id, chain_id, expires_at)
      values (${hashToken(session)}, ${user.id}, ${config.chainId}, now() + ${sessionTtl} * interval '1 second')`;
  });
  return session;
}
