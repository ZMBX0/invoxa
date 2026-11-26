const SCALE = 1_000_000n;
const MAX_BIGINT = 9_223_372_036_854_775_807n;

export function parseUsdc(amount: string): bigint {
  if (!/^\d{1,13}(?:\.\d{1,6})?$/.test(amount)) throw new Error("Enter a USDC amount with up to 6 decimal places.");
  const [whole, fraction = ""] = amount.split(".");
  const atomic = BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, "0"));
  if (atomic < 1n || atomic > MAX_BIGINT) throw new Error("Enter an amount between 0.000001 and 9223372036854.775807 USDC.");
  return atomic;
}

export function formatUsdc(atomic: string | bigint, { group = true, cents = true } = {}) {
  const amount = BigInt(atomic);
  const whole = amount / SCALE;
  const fraction = (amount % SCALE).toString().padStart(6, "0").replace(/0+$/, "");
  const digits = cents ? fraction.padEnd(2, "0") : fraction;
  return (group ? whole.toLocaleString("en-US") : whole.toString()) + (digits ? "." + digits : "");
}
