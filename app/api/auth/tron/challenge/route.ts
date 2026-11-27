import { z } from "zod";
import { authCookie, challengeTtl } from "@/lib/auth/session";
import { issueTronChallenge } from "@/lib/auth/tron";
import { tronAddress } from "@/lib/blockchain/tron-address";
import { endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";

const input = z.object({
  address: z.string().refine((address) => {
    try { return Boolean(tronAddress(address)); } catch { return false; }
  }, "Invalid TRON wallet address."),
  mobile: z.boolean().default(false),
});

export const POST = endpoint(async (request) => {
  const bucket = requestBucket(request);
  await throttle("tron-issue", bucket, bucket === "shared" ? 300 : 30);
  const { address, mobile } = await readJson(request, input);
  await throttle("tron-address", address, 15);
  const { token, message, actionId } = await issueTronChallenge(address, mobile);
  const response = json({ message, actionId });
  response.cookies.set({ ...authCookie("challenge"), value: token, maxAge: challengeTtl });
  return response;
});
