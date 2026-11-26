# Security

## Authentication and access

- SIWE challenges are generated server-side with the deployment domain, URI, chain, issuance time, and five-minute expiration. The browser holds an opaque challenge cookie. The wallet signs the stored challenge. The server verifies the selected RPC chain, recovers EOA signatures locally, and delegates contract signatures to Viem’s chain-aware verifier. Nonce consumption and session creation are atomic.
- Sessions last seven days and live in HttpOnly, SameSite=Strict cookies. HTTPS uses Secure and the `__Host-` prefix. Loopback HTTP supports local development. The database stores only hashes of high-entropy bearer tokens. Sign-out removes the server session and browser cookie.
- Mutations require the configured browser Origin. Auth endpoints use PostgreSQL-backed rate limits, including wallet and challenge limits. Invoice and profile mutations have per-merchant limits. Configure a trusted client IP header only if the ingress replaces all incoming values for that header.
- Each protected invoice or payment query includes the authenticated merchant and chain. The app runs as a restricted server database role. RLS blocks ungranted roles, while the app role’s own access depends on the merchant and chain predicates in the repository. Keep runtime credentials out of browser bundles, logging, and source control.
- Public invoice reads project only public fields. Clients receive a random 192-bit URL identifier and search engines receive a noindex directive. Share links only with intended recipients. A public description remains visible to anyone with the URL.
- Content Security Policy uses per-request script nonces with strict-dynamic. Inline styles support the component library and animated styles. The policy restricts connections to the app origin in production. Nonce-bearing pages are rendered per request. Referrer and framing restrictions apply across the app.

## Payment boundary

Only a trusted settlement process may write attempts or confirmed payment events. Add and provision its separate role in the transaction-verification phase. At that point, retain the existing uniqueness checks and enforce that the proof binds the intended invoice, chain, native token, recipient, exact amount, and onchain transfer. Review confirmation and reorg handling with the selected provider. See [Payment integration](PAYMENTS.md).
