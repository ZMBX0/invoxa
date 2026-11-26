# INVOXA

INVOXA is an open-source workspace for creating and sharing native USDC invoices on Base. Merchant sign-in uses Ethereum wallet signatures. Published invoices display immutable payment terms and are accessible to anyone with their link. Online checkout is disabled in this release.

## Local development

Install Node.js 24 LTS and pnpm 11.25.0.

```shell
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env.local`. In PowerShell, run `Copy-Item .env.example .env.local`. In a POSIX shell, run `cp .env.example .env.local`.

### Set up Supabase PostgreSQL

1. Create a Supabase project. In its SQL Editor, run the complete [foundation migration](supabase/migrations/202611260001_foundation.sql) once as the project database administrator. Alternatively, apply the migration through the Supabase CLI migration workflow. Use PostgreSQL 15 or later.
2. Choose a unique, random database password and create the runtime login in the SQL Editor. Replace the example password within the quotes before running the statement.
   ```sql
   create role invoxa_runtime login inherit password 'REPLACE_WITH_A_RANDOM_PASSWORD';
   grant invoxa_app to invoxa_runtime;
   ```
3. Open the project’s **Connect** panel. Use the direct connection for IPv6-capable hosts or the **Session pooler** on port 5432 for IPv4. Substitute the application login in the URI. For the session pooler the user is `invoxa_runtime.<project-ref>`. Use `invoxa_runtime` for a direct connection. URL-encode the password.
   ```text
   postgresql://invoxa_runtime.<project-ref>:<encoded-password>@<pooler-host>:5432/postgres
   ```
4. Set `DATABASE_URL` in `.env.local`. The app checks the TLS certificate for remote PostgreSQL hosts. Supply `DATABASE_CA_CERT` if the database requires a CA outside the system trust store. Keep the `invoxa` schema private in Supabase API settings. See the [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).
5. Set the other environment values below. Enable SSL enforcement in hosted Supabase where supported.

| Variable | Value |
| --- | --- |
| `APP_ORIGIN` | Exact browser origin, including a local port. Default `http://localhost:3000`. Use HTTPS outside loopback. |
| `BASE_NETWORK` | `sepolia` for Base Sepolia (default) or `mainnet` for Base. |
| `DATABASE_URL` | Required server-side PostgreSQL URL for the dedicated runtime role. |
| `BASE_RPC_URL` | Optional server-side RPC URL for the selected network. The default is the chain’s public RPC. |
| `DATABASE_POOL_SIZE` | Optional per-instance PostgreSQL pool size, from 1 to 20. Defaults to 4. |
| `DATABASE_CA_CERT` | Optional PEM CA certificate. Encode line breaks as literal `\n` in the environment variable. |
| `TRUSTED_CLIENT_IP_HEADER` | Optional header containing one client IP. Configure only if the ingress overwrites it. Without this, unauthenticated throttling uses a shared bucket. |

```shell
pnpm dev
```

Open the configured origin in a browser with an injected Ethereum wallet extension or a wallet’s in-app browser. Connect a wallet, allow the configured Base network, and sign the INVOXA message. Create a draft or publish directly, then open or copy the link from invoice details. Email is private client metadata. Share the payment link using your own messaging channel.

With `DATABASE_URL` empty, the entry page shows setup instructions. Wallet selection supports injected EIP-1193 and EIP-6963 wallets. The database role is configured with SQL. A Supabase API key and WalletConnect project ID are unnecessary for this release.

## Mobile wallet setup

1. Sign in to the [Reown Dashboard](https://dashboard.reown.com/) and create a project for INVOXA. Copy its **Project ID** (32 hexadecimal characters).
2. In the Reown project’s AppKit settings, keep WalletConnect enabled and turn off embedded wallets (email and social logins) and transaction features you do not use. Reown’s dashboard settings can override SDK options. In the project’s origin allowlist, add the exact production origin `https://invoxa-vert.vercel.app` or the custom domain configured as `APP_ORIGIN`. Reown permits localhost for local development. Follow the [Relay allowlist instructions](https://docs.reown.com/cloud/relay#allowlist).
3. Set `REOWN_PROJECT_ID` in `.env.local` and restart the local server. For Vercel, add the same variable under **invoxa → Settings → Environment Variables → Production**, then redeploy. The ID is exposed to the browser as required by WalletConnect. Use an ID issued for this project.
4. Keep `BASE_NETWORK=sepolia` to use Base Sepolia. Open INVOXA in the browser or installed app, then select **Connect wallet → Mobile wallet** and choose a wallet that supports the network. Follow the wallet prompts and return to the original INVOXA tab or installed app after connection and after signing. If the wallet does not switch you back automatically, use your browser or OS app switcher. For another device, use WalletConnect’s QR flow.

The mobile catalog, wallet logos, and app links are provided by [Reown AppKit](https://docs.reown.com/appkit/next/core/installation). The original browser-wallet option is available independently. AppKit retains its own connected wallet session. INVOXA resumes an in-progress connection when the original tab becomes active or is reloaded. If a reload interrupted an outstanding signature request, select **Continue mobile sign-in** to request a fresh server challenge. Safari and the installed iOS app can use separate browser storage.

WalletConnect pairs the wallet. The existing INVOXA SIWE endpoints issue and verify the signed challenge and set the same-origin HttpOnly session cookie. The only INVOXA flow data kept in browser storage is an expiring attempt marker. The mobile option is enabled only when the project ID is configured.

## Verification

```shell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
pnpm start
```

Browser tests launch a separate production server on port 3087 with ephemeral PostgreSQL (PGlite) on port 35487, a local read-only RPC fixture, and real test-account signatures. Set `PLAYWRIGHT_CHANNEL=chrome` or `PLAYWRIGHT_CHANNEL=msedge` to use a locally installed browser. The test database and accounts are discarded on exit.

For a Windows sandbox that denies package-store symlinks, run `pnpm install --frozen-lockfile --store-dir ./work/pnpm-store --config.node-linker=hoisted`.

See [Architecture](docs/ARCHITECTURE.md), [Security](docs/SECURITY.md), and [Payment integration](docs/PAYMENTS.md).
