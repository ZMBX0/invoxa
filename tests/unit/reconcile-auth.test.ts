import { describe, expect, it, vi } from "vitest";

const jwtVerify = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("jose", () => ({ createRemoteJWKSet: () => null, jwtVerify }));

import { canReconcile } from "../../lib/payments/reconcile-auth";

const claim = {
  repository_id: "1473648851", repository_owner_id: "188571511",
  ref: "refs/heads/main", workflow_ref: "ZMBX0/invoxa/.github/workflows/reconcile-testnet.yml@refs/heads/main",
  event_name: "schedule",
};

describe("reconciliation credentials", () => {
  it("accepts the configured Vercel scheduler and a verified job from the intended workflow", async () => {
    expect(await canReconcile("Bearer local-secret", "local-secret")).toBe(true);
    jwtVerify.mockResolvedValueOnce({ payload: claim });
    expect(await canReconcile("Bearer a.b.c", "local-secret")).toBe(true);
    expect(jwtVerify).toHaveBeenLastCalledWith("a.b.c", null, expect.objectContaining({
      issuer: "https://token.actions.githubusercontent.com",
      audience: "https://invoxa-vert.vercel.app/api/internal/reconcile",
      algorithms: ["RS256"],
    }));
  });
  it("rejects invalid tokens, forks, other workflows and pull requests", async () => {
    expect(await canReconcile(null, "local-secret")).toBe(false);
    jwtVerify.mockRejectedValueOnce(new Error("bad signature"));
    expect(await canReconcile("Bearer a.b.c", "local-secret")).toBe(false);
    for (const changed of [{ ref: "refs/heads/develop" }, { repository_id: "2" },
      { workflow_ref: "ZMBX0/invoxa/.github/workflows/build.yml@refs/heads/main" }, { event_name: "pull_request" }]) {
      jwtVerify.mockResolvedValueOnce({ payload: { ...claim, ...changed } });
      expect(await canReconcile("Bearer a.b.c", "local-secret")).toBe(false);
    }
  });
});
