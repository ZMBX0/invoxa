import { nileChainId } from "./networks";

type Action = { action: "open" }
  | { action: "login"; actionId: string; callbackUrl: string }
  | { action: "sign"; signType: "signStr"; loginAddress: string; message: string; actionId: string; callbackUrl: string }
  | { action: "sign"; signType: "signTransaction"; loginAddress: string; method: string; data: string; actionId: string; callbackUrl: string };

export function tronLinkUrl(url: string, origin: string, action: Action) {
  return "tronlinkoutside://pull.activity?param=" + encodeURIComponent(JSON.stringify({
    protocol: "TronLink", version: "1.0", ...(action.action === "open" ? {} : { chainId: nileChainId }), url,
    dappName: "INVOXA", dappIcon: origin + "/icons/pwa-192.png", ...action,
  }));
}
