import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { reownProjectId } from "@/lib/walletconnect/config";

const walletConnectApi = "https://api.web3modal.org https://api.web3modal.com https://rpc.walletconnect.org https://rpc.walletconnect.com https://pulse.walletconnect.org https://pulse.walletconnect.com https://explorer-api.walletconnect.com https://api.reown.com https://keys.walletconnect.com";
const walletConnectRelay = "https://relay.walletconnect.org https://relay.walletconnect.com wss://relay.walletconnect.org wss://relay.walletconnect.com";

export function proxy(request: NextRequest) {
  const nonce = randomBytes(18).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const mobileWallet = (request.nextUrl.pathname === "/" || request.nextUrl.pathname.startsWith("/i/")) && Boolean(reownProjectId(process.env.REOWN_PROJECT_ID));
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "' 'strict-dynamic'" + (dev ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:" + (mobileWallet ? " blob: https://api.web3modal.org https://api.web3modal.com" : ""),
    "font-src 'self'",
    "connect-src 'self'" + (dev ? " ws: wss:" : "") + (mobileWallet ? " " + walletConnectApi + " " + walletConnectRelay : ""),
    ...(mobileWallet ? ["frame-src https://verify.walletconnect.org https://verify.walletconnect.com"] : []),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/", "/overview/:path*", "/invoices/:path*", "/payments/:path*", "/settings/:path*", "/i/:path*"],
};
