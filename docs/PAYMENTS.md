# Testnet invoice checkout

| Network | Currency | Contract | Explorer |
| --- | --- | --- | --- |
| Base Sepolia (84532) | USDC, 6 decimals | `0x036cbd53842c5426634e7929541ec2318f3dcf7e` | [BaseScan](https://sepolia.basescan.org/) |
| TRON Nile (0xcd8690dc) | USDT TRC-20, 6 decimals | `TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf` | [TronScan Nile](https://nile.tronscan.org/) |

[Circle contracts](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [TRON Nile faucet and USDT contract](https://nileex.io/join/getJoinPage)

## Deployment

1. Apply `supabase/migrations/202611270001_nile_checkout.sql` after the foundation migration. The upgrade preserves existing invoice records, URLs and sessions. PostgreSQL requires an operator who can modify the schema and create a role.
2. Create a dedicated PostgreSQL login and grant it only `invoxa_reconciler`. Put its session-mode PostgreSQL connection string in Vercel Production as `PAYMENT_DATABASE_URL` using TLS and the existing `DATABASE_CA_CERT`. Keep `DATABASE_URL` bound to the existing web account. Never place either DSN in a public variable.
3. Set a random Sensitive `CRON_SECRET` in Vercel Production. Vercel Hobby runs the configured daily GET to `/api/internal/reconcile` in the 03:00 UTC hour and sends the bearer token automatically. The checkout also checks pending payments while open. Existing attempts continue to reconcile if new checkout is disabled. The authenticated endpoint reports whether credentials have the required permissions and whether reconciliation reached its configured RPC.
4. Keep `BASE_NETWORK=sepolia` for the Base workspace and configure the existing `REOWN_PROJECT_ID` for WalletConnect. An optional `BASE_SEPOLIA_RPC_URL` must support the finalized block tag. Optional `TRON_NILE_API_KEY` stays on the server.
5. In a staging environment, test a new invoice using a funded payer and a separate recipient. Check both the explorer and the updated invoice. Enable `ENABLE_BASE_SEPOLIA_PAYMENTS=true` or `ENABLE_TRON_NILE_PAYMENTS=true` in Vercel Production only after that network passes a real end-to-end payment. Redeploy after changes. Mainnet cannot be enabled by these switches.

## Restricted production login

From an administrator psql session, create a login with only the reconciler capability. Use the interactive command so the password does not enter query history or source control.

```sql
create role invoxa_reconciler_login login nosuperuser nocreatedb nocreaterole nobypassrls;
grant invoxa_reconciler to invoxa_reconciler_login;
```

```text
\password invoxa_reconciler_login
```

Use the project's Supavisor session pooler URL with username `invoxa_reconciler_login.<project-ref>`, the URL-encoded password, the session-mode port `5432` and database `postgres`. Save it directly as a Sensitive Production environment variable named `PAYMENT_DATABASE_URL` in Vercel. After redeploying, call `GET /api/internal/reconcile` with its configured bearer token and check for HTTP 200 and `healthy: true`. An unauthenticated request must return HTTP 401.

## Private production verification

Keep both public checkout flags disabled until an invoice is paid and confirmed on its corresponding testnet. Set the Sensitive variable `TESTNET_CHECKOUT_INVITE` to a random 32-byte base64url value and set `TESTNET_CHECKOUT_UNTIL` to a short UTC expiration. Redeploy and privately share `/testnet-checkout#invite=<value>` with the tester.

Open the invitation in the browser used for testing and enable access. In a separate wallet browser or PWA, open the invitation there too. Create and publish a small test invoice from the receiving wallet, then open its invoice link with a different, funded payer. Confirm the test network, token, amount and recipient. After broadcast, check the explorer, invoice **Paid** state and payment history. Remove the invitation variables after verification.

## Isolated test checkout

1. Use separate test-only wallets. Fund the payer with [Base Sepolia ETH and USDC](https://docs.base.org/tools/network-faucets) or [Nile TRX and USDT](https://nileex.io/join/getJoinPage).
2. Build with `pnpm build`, set `INVOXA_TEST_PG_BIN` to a PostgreSQL 15+ binaries directory, and run `pnpm testnet:stage`. It starts a fresh PostgreSQL cluster on loopback with separate restricted web and reconciler logins, and enables both testnets. It uses the live testnet RPCs. Open `http://127.0.0.1:3088`. The data is independent of production.
3. Sign in with the recipient wallet on the desired testnet. Publish a small invoice and open its public link. Switch the wallet to a different, funded payer account, verify the test network, token and amount in the wallet, then approve once.
4. Open the submitted hash in the explorer. Wait for Base finality or Nile solidification. Check that the public invoice displays **Paid** and an explorer receipt, and that the recipient workspace shows a single payment with the correct amount and payer. Refresh and approve a second invoice only when you want to spend again.
5. On physical iOS and Android or an installed PWA, verify sign-in on the public domain. Select Nile in TronLink, then open INVOXA in its built-in browser and connect there. If the link does not open, paste the INVOXA Nile URL into DApp Explorer. For TokenPocket select its option and reopen INVOXA after approving. Base accepts a WalletConnect wallet with Base Sepolia enabled.
6. The loopback checkout is for a desktop browser on the same machine. To test mobile payments before release, run the application in an HTTPS preview environment with its own database and restricted credentials. Set its exact `APP_ORIGIN` and allow that origin in the Reown project. Keep the public production switches disabled until the respective real payment passes.

## Wallet and settlement behavior

- Base Sepolia uses a direct ERC-20 transfer with an opaque attempt reference appended to the calldata. A wallet must submit the exact transaction data from its own account. Wallets that internally rewrite or batch this transfer cannot settle an invoice automatically. Wallets return the transaction hash after submission. The user can resume with that hash from their wallet if the request was interrupted.
- Nile uses a direct TRC-20 transfer. The server prepares the transaction with the attempt reference in the memo and stores the SHA-256 transaction ID before requesting approval. Standard wallet signing returns the signature for submission to Nile. On mobile open the invoice in TronLink's built-in browser. Finality is checked at the solidity node.
- Browser sign-in supports the official TronLink adapter and TokenPocket via WalletConnect scoped to Nile. On mobile the open-DApp link opens the site, then signing uses the injected provider on Nile. Signature verification uses only the stored challenge. Returning from a wallet that fails to redirect can be done via the app switcher.
- The reconciler verifies the intended chain and token contract, exact signed instructions, sender, recipient, integer amount, successful receipt, one matching transfer log, finality and invoice reference. It locks the attempt and invoice for atomic settlement. A duplicate claim, mismatched receipt or late/cancelled payment is available for manual review. Wallets pay gas in Base Sepolia ETH or Nile TRX.

[TRON Wallet Adapter](https://walletadapter.org/docs/) · [TronLink DeepLink](https://docs.tronlink.org/mobile/deeplink/) · [TRON confirmation semantics](https://developers.tron.network/docs/confirmation-semantics)
