import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const issuer = "https://token.actions.githubusercontent.com";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"), { timeoutDuration: 4500 });
const audience = "https://invoxa-vert.vercel.app/api/internal/reconcile";
const workflow = "zmbx0/invoxa/.github/workflows/reconcile-testnet.yml@refs/heads/main";
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function canReconcile(authorization: string | null, secret = process.env.CRON_SECRET) {
  if (!secret || !authorization) return false;
  if (timingSafeEqual(digest(authorization), digest("Bearer " + secret))) return true;
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (token.length > 8000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return false;
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience, algorithms: ["RS256"], maxTokenAge: "5m", requiredClaims: ["exp", "iat"],
    });
    return payload.repository_id === "1473648851" && payload.repository_owner_id === "188571511"
      && payload.ref === "refs/heads/main" && typeof payload.workflow_ref === "string"
      && payload.workflow_ref.toLowerCase() === workflow
      && (payload.event_name === "schedule" || payload.event_name === "workflow_dispatch");
  } catch { return false; }
}
