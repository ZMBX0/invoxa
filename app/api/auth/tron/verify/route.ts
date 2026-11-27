import { z } from "zod";
import { authCookie, cookieHash, sessionTtl } from "@/lib/auth/session";
import { verifyTronChallenge } from "@/lib/auth/tron";
import { endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";

export const POST = endpoint(async (request) => {
  const bucket = requestBucket(request);
  const { signature } = await readJson(request, z.object({ signature: z.string().regex(/^(?:0x)?[0-9a-fA-F]{130}$/).optional() }));
  const challenge = await cookieHash("challenge");
  if (signature) await throttle("tron-verify", challenge ?? bucket, 8);
  else await throttle("tron-resume", challenge ?? bucket, challenge ? 45 : 20);
  const session = await verifyTronChallenge(signature);
  if (!session) return json({ pending: true });
  const response = json({ ok: true });
  response.cookies.set({ ...authCookie("session"), value: session, maxAge: sessionTtl });
  response.cookies.set({ ...authCookie("challenge"), value: "", maxAge: 0 });
  return response;
});
