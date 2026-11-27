import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { appConfig } from "@/lib/config";

const digest = (input: string) => createHash("sha256").update(input).digest();

function configuration() {
  const invite = process.env.TESTNET_CHECKOUT_INVITE;
  const expires = new Date(process.env.TESTNET_CHECKOUT_UNTIL ?? "");
  return invite && /^[A-Za-z0-9_-]{43}$/.test(invite) && expires.getTime() > Date.now()
    ? { invite, expires }
    : undefined;
}

export function testnetPreviewConfigured() {
  return Boolean(configuration());
}

function previewValue({ invite, expires }: { invite: string; expires: Date }) {
  return createHmac("sha256", invite).update("invoxa-testnet-preview:" + expires.toISOString()).digest("base64url");
}

function previewCookie() {
  const secure = appConfig().url.protocol === "https:";
  return { name: (secure ? "__Host-" : "") + "invoxa_testnet", httpOnly: true, secure, sameSite: "strict" as const, path: "/" };
}

export function grantTestnetPreview(invite: string) {
  const config = configuration();
  if (!config || !timingSafeEqual(digest(invite), digest(config.invite))) return;
  return { ...previewCookie(), expires: config.expires, value: previewValue(config) };
}

export async function hasTestnetPreview() {
  const config = configuration();
  if (!config) return false;
  const value = (await cookies()).get(previewCookie().name)?.value;
  return Boolean(value && timingSafeEqual(digest(value), digest(previewValue(config))));
}
