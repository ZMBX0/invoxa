import { z } from "zod";
import { acceptTronCallback } from "@/lib/auth/tron";
import { AppError, json, readJson, requestBucket, throttle } from "@/lib/http";

// TronLink sends the callback outside the initiating browser. It is an untrusted
// delivery channel, so only a verified signature can authorize session recovery.
export async function POST(request: Request) {
  try {
    const input = await readJson(request, z.object({
      actionId: z.uuidv4(), code: z.number().int(),
      address: z.string().max(42).optional(),
      signedData: z.string().regex(/^(?:0x)?[0-9a-fA-F]{130}$/).optional(),
    }));
    const bucket = requestBucket(request);
    await throttle("tron-callback", bucket, bucket === "shared" ? 300 : 60);
    await acceptTronCallback(input.actionId, input.code, input.signedData, input.address);
    return json({ ok: true });
  } catch (error) {
    return json({ ok: false }, error instanceof AppError ? error.status : 500);
  }
}
