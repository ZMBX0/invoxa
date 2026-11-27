import { json } from "@/lib/http";

// The TronLink return payload does not authorize settlement. The backend polls
// the pre-bound hash against the Nile solidity node.
export function POST() {
  return json({ ok: true });
}
