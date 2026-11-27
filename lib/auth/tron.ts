import "server-only";
import { randomUUID } from "node:crypto";
import { Trx } from "tronweb";
import { networks, nileChainId, nileId } from "@/lib/blockchain/networks";
import { tronAddress } from "@/lib/blockchain/tron-address";
import { appConfig } from "@/lib/config";
import { db } from "@/lib/db/client";
import { AppError } from "@/lib/http";
import { challengeTtl, cookieHash, hashToken, newToken, sessionTtl } from "./session";

type Challenge = {
  wallet: string; nonce: string; message: string; expires_at: Date;
  mobile_action: boolean; mobile_result: 1 | 2 | null;
};

function challengeMessage(wallet: string, nonce: string, expiry: Date) {
  return [
    "Sign in to INVOXA with your TRON Nile wallet.",
    "This signature does not authorize a transaction.",
    "",
    "Wallet: " + wallet,
    "Origin: " + appConfig().url.origin,
    "Network: TRON Nile (" + nileChainId + ")",
    "Nonce: " + nonce,
    "Expires: " + expiry.toISOString(),
  ].join("\n");
}

const expired = () => new AppError(401, "invalid_challenge", "Start a new TRON sign-in request.");

export async function issueTronChallenge(address: string, mobile: boolean) {
  const wallet = tronAddress(address);
  const actionId = randomUUID();
  const nonce = actionId.replaceAll("-", "");
  const token = newToken();
  const expiry = new Date(Date.now() + challengeTtl * 1000);
  const message = challengeMessage(wallet, nonce, expiry);
  const previous = await cookieHash("challenge");
  await db().begin(async (tx) => {
    if (previous) await tx`delete from invoxa.auth_nonces where id_hash = ${previous}`;
    await tx`delete from invoxa.auth_nonces where id_hash in
      (select id_hash from invoxa.auth_nonces where expires_at <= now() limit 100)`;
    await tx`insert into invoxa.auth_nonces (id_hash, nonce, wallet, message, expires_at, chain_id, mobile_action)
      values (${hashToken(token)}, ${nonce}, ${wallet}, ${message}, ${expiry}, ${nileId}, ${mobile})`;
  });
  return { token, message, actionId: mobile ? actionId : undefined };
}

function validProof(challenge: Challenge, signature: string) {
  try {
    return challenge.message === challengeMessage(challenge.wallet, challenge.nonce, challenge.expires_at)
      && Trx.verifyMessageV2(challenge.message, signature.startsWith("0x") ? signature : "0x" + signature) === challenge.wallet;
  } catch {
    return false;
  }
}

// Discovery only supplies an untrusted wallet address for the next signing step.
const discovery = "invoxa:tronlink:discover:v1";
const discovered = "invoxa:tronlink:discovered:v1";
const discoveryKey = (nonce: string) => hashToken(discovery + ":" + nonce);

export async function issueTronDiscovery() {
  const actionId = randomUUID();
  const nonce = actionId.replaceAll("-", "");
  const token = newToken();
  const previous = await cookieHash("challenge");
  await db().begin(async (tx) => {
    if (previous) await tx`delete from invoxa.auth_nonces where id_hash = ${previous}`;
    await tx`delete from invoxa.auth_nonces where id_hash in
      (select id_hash from invoxa.auth_nonces where expires_at <= now() limit 100)`;
    // No account is bound yet. The contract address is a placeholder and cannot authorize sign-in.
    await tx`insert into invoxa.auth_nonces (id_hash, nonce, wallet, message, expires_at, chain_id, mobile_action)
      values (${hashToken(token)}, ${nonce}, ${networks[nileId].token}, ${discovery},
        now() + ${challengeTtl} * interval '1 second', ${nileId}, true)`;
  });
  return { actionId, token };
}

export async function getTronDiscovery() {
  const cookie = await cookieHash("challenge");
  if (!cookie) throw expired();
  const sql = db();
  const [request] = await sql<Pick<Challenge, "nonce" | "mobile_result">[]>`
    select nonce, mobile_result from invoxa.auth_nonces where id_hash = ${cookie}
      and message = ${discovery} and chain_id = ${nileId} and expires_at > now()
  `;
  if (!request) throw expired();
  if (request.mobile_result === 2) throw new AppError(409, "wallet_rejected", "TronLink did not approve the connection.");
  const [result] = await sql<{ wallet: string }[]>`
    select wallet from invoxa.auth_nonces where id_hash = ${discoveryKey(request.nonce)}
      and message = ${discovered} and expires_at > now()
  `;
  return result ? { address: result.wallet } : { pending: true };
}

// Wallet callbacks never issue a session. Only the initiating browser may consume the verified challenge.
export async function acceptTronCallback(actionId: string, code: number, signature?: string, address?: string) {
  const nonce = actionId.replaceAll("-", "");
  const sql = db();
  const [challenge] = await sql<Challenge[]>`
    select wallet, nonce, message, expires_at, mobile_action, mobile_result from invoxa.auth_nonces
    where nonce = ${nonce} and chain_id = ${nileId} and mobile_action and expires_at > now()
  `;
  if (!challenge || challenge.mobile_result === 1) return;
  if (challenge.message === discovery && code === 0) {
    let wallet: string;
    try { wallet = tronAddress(address ?? ""); }
    catch { throw new AppError(400, "invalid_wallet", "TronLink did not return a valid address."); }
    await sql`insert into invoxa.auth_nonces (id_hash, nonce, wallet, message, expires_at, chain_id)
      values (${discoveryKey(nonce)}, ${randomUUID().replaceAll("-", "")}, ${wallet}, ${discovered},
        ${challenge.expires_at}, ${nileId}) on conflict (id_hash) do nothing`;
    return;
  }
  if (code === 0 && (!signature || !validProof(challenge, signature))) {
    throw new AppError(401, "invalid_signature", "The wallet signature could not be verified.");
  }
  await sql`update invoxa.auth_nonces set mobile_result = ${code === 0 ? 1 : 2}
    where nonce = ${nonce} and chain_id = ${nileId} and mobile_action and expires_at > now()
      and mobile_result is distinct from 1`;
}

export async function verifyTronChallenge(signature?: string) {
  const tokenHash = await cookieHash("challenge");
  if (!tokenHash) throw expired();
  const sql = db();
  const [challenge] = await sql<Challenge[]>`
    select wallet, nonce, message, expires_at, mobile_action, mobile_result from invoxa.auth_nonces
    where id_hash = ${tokenHash} and chain_id = ${nileId} and expires_at > now()
  `;
  if (!challenge || challenge.message === discovery || challenge.message === discovered) throw expired();
  if (challenge.mobile_action && !signature) {
    if (challenge.mobile_result === 2) throw new AppError(409, "wallet_rejected", "TronLink declined the request. Select Nile and try again.");
    if (challenge.mobile_result !== 1) return null;
  } else if (!signature || !validProof(challenge, signature)) {
    throw new AppError(401, "invalid_signature", "The wallet signature could not be verified.");
  }

  const session = newToken();
  const old = await cookieHash("session");
  await sql.begin(async (tx) => {
    const [consumed] = await tx`delete from invoxa.auth_nonces
      where id_hash = ${tokenHash} and chain_id = ${nileId} and expires_at > now() returning id_hash`;
    if (!consumed) throw expired();
    await tx`insert into invoxa.users (wallet) values (${challenge.wallet}) on conflict (wallet) do nothing`;
    const [user] = await tx<{ id: string }[]>`select id from invoxa.users where wallet = ${challenge.wallet}`;
    if (old) await tx`delete from invoxa.sessions where id_hash = ${old}`;
    await tx`delete from invoxa.sessions where id_hash in
      (select id_hash from invoxa.sessions where expires_at <= now() limit 100)`;
    await tx`insert into invoxa.sessions (id_hash, user_id, chain_id, expires_at)
      values (${hashToken(session)}, ${user.id}, ${nileId}, now() + ${sessionTtl} * interval '1 second')`;
  });
  return session;
}
