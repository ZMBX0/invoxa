import { z } from "zod";
import { issueChallenge } from "@/lib/auth/siwe";
import { authCookie, challengeTtl } from "@/lib/auth/session";
import { endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";
import { addressSchema } from "@/lib/validation/schemas";

export const POST = endpoint(async (request) => {
  const bucket = requestBucket(request);
  await throttle("challenge-ingress", bucket, bucket === "shared" ? 300 : 30);
  const { address } = await readJson(request, z.object({ address: addressSchema }));
  await throttle("challenge-wallet", address.toLowerCase(), 15);
  const { token, message } = await issueChallenge(address);
  const response = json({ message });
  response.cookies.set({ ...authCookie("challenge"), value: token, maxAge: challengeTtl });
  return response;
});
