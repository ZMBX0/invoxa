import { z } from "zod";
import { authCookie, challengeTtl, cookieHash } from "@/lib/auth/session";
import { getTronDiscovery, issueTronDiscovery } from "@/lib/auth/tron";
import { endpoint, json, readJson, requestBucket, throttle } from "@/lib/http";

export const POST = endpoint(async (request) => {
  const { action } = await readJson(request, z.object({ action: z.enum(["start", "status"]) }));
  const bucket = requestBucket(request);
  await throttle("tron-discovery-" + action, action === "status" ? (await cookieHash("challenge")) ?? bucket : bucket,
    action === "status" ? 55 : bucket === "shared" ? 300 : 20);
  if (action === "status") return json(await getTronDiscovery());
  const { actionId, token } = await issueTronDiscovery();
  const response = json({ actionId });
  response.cookies.set({ ...authCookie("challenge"), value: token, maxAge: challengeTtl });
  return response;
});
