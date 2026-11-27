import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { appConfig } from "@/lib/config";
import { db } from "@/lib/db/client";
import { AppError } from "@/lib/http";
import { nileId, type ChainId } from "@/lib/blockchain/networks";

export type Merchant = {
  id: string;
  wallet: string;
  display_name: string | null;
  created_at: Date;
  chain_id: ChainId;
};

export const challengeTtl = 5 * 60;
export const sessionTtl = 7 * 24 * 60 * 60;
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

export function authCookie(kind: "session" | "challenge") {
  const secure = appConfig().url.protocol === "https:";
  return {
    name: (secure ? "__Host-" : "") + "invoxa_" + kind,
    secure,
    httpOnly: true,
    path: "/",
    sameSite: "strict" as const,
  };
}

export async function cookieHash(kind: "session" | "challenge") {
  const value = (await cookies()).get(authCookie(kind).name)?.value;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? hashToken(value) : null;
}

export const currentMerchant = cache(async (): Promise<Merchant | null> => {
  const config = appConfig();
  if (!config.databaseConfigured) return null;
  const token = await cookieHash("session");
  if (!token) return null;
  const sql = db();
  const [merchant] = await sql<Merchant[]>`
    select u.id, u.wallet, u.display_name, u.created_at, s.chain_id
    from invoxa.sessions s join invoxa.users u on u.id = s.user_id
    where s.id_hash = ${token} and s.expires_at > now() and s.chain_id in (${config.chainId}, ${nileId})
  `;
  return merchant ?? null;
});

export async function requireMerchant() {
  const merchant = await currentMerchant();
  if (!merchant) redirect("/");
  return merchant;
}

export async function apiMerchant() {
  const merchant = await currentMerchant();
  if (!merchant) throw new AppError(401, "unauthenticated", "Sign in to continue.");
  return merchant;
}
