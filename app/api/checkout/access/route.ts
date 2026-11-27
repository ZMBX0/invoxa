import { z } from "zod";
import { AppError, endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";
import { grantTestnetPreview } from "@/lib/payments/preview";

export const POST = endpoint(async (request) => {
  await throttle("testnet-preview", requestBucket(request), 20);
  const { invite } = await readJson(request, z.object({ invite: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }));
  const cookie = grantTestnetPreview(invite);
  if (!cookie) throw new AppError(403, "invite_unavailable", "The testnet checkout invitation is invalid or expired.");
  const response = json({ ok: true });
  response.cookies.set(cookie);
  return response;
});
