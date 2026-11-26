import { z } from "zod";
import type { Hex } from "viem";
import { verifyChallenge } from "@/lib/auth/siwe";
import { authCookie, cookieHash, sessionTtl } from "@/lib/auth/session";
import { endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";
import { signatureSchema } from "@/lib/validation/schemas";

export const POST = endpoint(async (request) => {
  const bucket = requestBucket(request);
  await throttle("verify-ingress", bucket, bucket === "shared" ? 300 : 30);
  const challenge = await cookieHash("challenge");
  if (challenge) await throttle("verify-challenge", challenge, 8);
  const { signature } = await readJson(request, z.object({ signature: signatureSchema }));
  const session = await verifyChallenge(signature as Hex);
  const response = json({ ok: true });
  response.cookies.set({ ...authCookie("session"), value: session, maxAge: sessionTtl });
  response.cookies.set({ ...authCookie("challenge"), value: "", maxAge: 0 });
  return response;
});
