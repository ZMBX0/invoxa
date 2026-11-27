"use client";
import { useState } from "react";
import { mutate } from "@/lib/client-api";

export function CheckoutAccess() {
  const [state, setState] = useState<"idle" | "working" | "ready">("idle");
  const [error, setError] = useState("");

  async function unlock() {
    const invite = new URLSearchParams(window.location.hash.slice(1)).get("invite");
    if (!invite) {
      setError("Open the full private testnet invitation link in this browser.");
      return;
    }
    setState("working");
    setError("");
    try {
      await mutate("/api/checkout/access", { invite });
      window.history.replaceState(null, "", window.location.pathname);
      setState("ready");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Testnet access could not be enabled.");
      setState("idle");
    }
  }

  return <div className="checkout-actions">
    {state === "ready" ? <p role="status">Testnet checkout is available in this browser. Open your published invoice link to test a payment.</p> :
      <button type="button" className="button button-primary" disabled={state === "working"} onClick={() => void unlock()}>
        Enable testnet checkout in this browser
      </button>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}
