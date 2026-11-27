# Testnet invoice checkout

| Network | Currency | Contract | Explorer |
| --- | --- | --- | --- |
| Base Sepolia (84532) | USDC, 6 decimals | `0x036cbd53842c5426634e7929541ec2318f3dcf7e` | [BaseScan](https://sepolia.basescan.org/) |
| TRON Nile (0xcd8690dc) | USDT TRC-20, 6 decimals | `TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf` | [TronScan Nile](https://nile.tronscan.org/) |

[Circle contracts](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [TRON Nile faucet and USDT contract](https://nileex.io/join/getJoinPage)

## Deployment

1. Apply `supabase/migrations/202611270001_nile_checkout.sql` after the foundation migration. The upgrade preserves existing invoice records, URLs and sessions. PostgreSQL requires an operator who can modify the schema and create a role.
2. Create a dedicated PostgreSQL login and grant it only `invoxa_reconciler`. Put its session-mode PostgreSQL connection string in Vercel Production as `PAYMENT_DATABASE_URL` using TLS and the existing `DATABASE_CA_CERT`. Keep `DATABASE_URL` bound to the existing web account. Never place either DSN in a public variable.
3. Set a random `CRON_SECRET` in Vercel Production. Configure a scheduler to GET `/api/internal/reconcile` with `Authorization: Bearer <CRON_SECRET>`. Use an interval appropriate to the deployment plan and expected traffic. In the open checkout the browser also requests verification. Existing submitted transactions continue to reconcile even if the corresponding checkout switch is later disabled.
4. Keep `BASE_NETWORK=sepolia` for the Base workspace and configure the existing `REOWN_PROJECT_ID` for WalletConnect. An optional `BASE_SEPOLIA_RPC_URL` must support the finalized block tag. Optional `TRON_NILE_API_KEY` stays on the server.
5. In a staging environment, test a new invoice using a funded payer and a separate recipient. Check both the explorer and the updated invoice. Enable `ENABLE_BASE_SEPOLIA_PAYMENTS=true` or `ENABLE_TRON_NILE_PAYMENTS=true` in Vercel Production only after that network passes a real end-to-end payment. Redeploy after changes. Mainnet cannot be enabled by these switches.

## Wallet and settlement behavior

- Base Sepolia uses a direct ERC-20 transfer with an opaque attempt reference appended to the calldata. A wallet must submit the exact transaction data from its own account. Wallets that internally rewrite or batch this transfer cannot settle an invoice automatically. Wallets return the transaction hash after submission. The user can resume with that hash from their wallet if the request was interrupted.
- Nile uses a direct TRC-20 transfer. The server prepares the transaction with the attempt reference in the memo and stores the SHA-256 transaction ID before requesting approval. Standard wallet signing returns the signature for submission to Nile. TronLink’s mobile transaction deep link can broadcast from the wallet. Its callback is informational. Finality is checked at the solidity node.
- Browser sign-in supports the official TronLink adapter and TokenPocket via the Nile WalletConnect adapter. On mobile the user may open the dApp in TronLink or approve a TIP-191 message using the external-app link and return to the original browser/PWA. Signature verification uses only the stored challenge. Returning from a wallet that fails to redirect can be done via the app switcher.
- The reconciler verifies the intended chain and token contract, exact signed instructions, sender, recipient, integer amount, successful receipt, one matching transfer log, finality and invoice reference. It locks the attempt and invoice for atomic settlement. A duplicate claim, mismatched receipt or late/cancelled payment is available for manual review. Wallets pay gas in Base Sepolia ETH or Nile TRX.

[TRON Wallet Adapter](https://walletadapter.org/docs/) · [TronLink DeepLink](https://docs.tronlink.org/mobile/deeplink/) · [TRON confirmation semantics](https://developers.tron.network/docs/confirmation-semantics)
