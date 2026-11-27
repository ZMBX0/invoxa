import { TronWeb } from "tronweb";

export function tronAddress(value: string) {
  if (typeof value !== "string" || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value) || !TronWeb.isAddress(value)) {
    throw new Error("Invalid TRON wallet address.");
  }
  return value;
}

export function tronHex(address: string) {
  return TronWeb.address.toHex(tronAddress(address)).toLowerCase();
}
