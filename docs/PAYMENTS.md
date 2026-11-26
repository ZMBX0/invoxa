# Payment integration

## Current release

Checkout execution is disabled in application code. INVOXA publishes payment terms, shows the current invoice status and reads confirmed records. The web runtime has no database write privileges for payment attempts or payment records. The adapter contract accepts trusted atomic invoice terms and returns a result with explicit verification evidence.

## Base Pay SDK review

The review used the published `@base-org/account` 2.6.0 types and implementation, the official repository and playground, and the Base migration notice. Base moved the wallet SDK documentation to Coinbase Developer Platform. The package name remains `@base-org/account`.

| Field | SDK behavior observed |
| --- | --- |
| Start a payment | `pay` accepts a decimal USDC amount and `to` address. Its optional `testnet` selects Base Sepolia. `dataSuffix` is hex attribution data. |
| Payment identifier | `pay` returns `id`, `amount` and `to` after submission. The status implementation treats `id` as a user-operation hash. |
| Verification | `getPaymentStatus` accepts the same network selection and a server-derived `expectedPayment` with amount and recipient. Status values are pending, completed, failed and not_found. The implementation checks the operation hash and scopes its transfer checks to the operation’s logs. A completed status can expose sender, amount and recipient. RPC or verification failures can throw. |
| Chain and token | The testnet option selects chain and the SDK’s native USDC address internally. The typed status response omits chain ID and contract address. Validate both independently before recording settlement. |
| Transaction hash | The 2.6.0 status type omits the chain transaction hash. Resolve it separately from a trusted bundler’s ERC-7769 operation receipt, then retrieve the chain receipt and verify the transfer event. The operation ID serves as a provider identifier. |
| Invoice reference | The reviewed payment status API provides no invoice-specific reference or reference check. `dataSuffix` is attribution metadata. A reported smart-wallet path lost the suffix onchain. Treat reference support as unverified until a controlled end-to-end test proves persistence and verification across supported wallet paths. |

[Official SDK and payment examples](https://github.com/base/account-sdk) · [Base Pay playground](https://base.github.io/account-sdk/pay-playground) · [Base documentation migration](https://docs.base.org/sdks/migrated-products) · [Published SDK v2.6.0](https://www.npmjs.com/package/@base-org/account/v/2.6.0) · [Transaction hash proposal](https://github.com/base/account-sdk/pull/406) · [Attribution report](https://github.com/base/account-sdk/issues/329)

| Network | Chain ID | Circle native USDC |
| --- | --- | --- |
| Base | 8453 | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Base Sepolia | 84532 | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |

[Circle USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses)

## Next implementation phase

1. Review an invoice-association design. Matching recipient and amount leaves two same-priced invoices ambiguous. A unique SDK payment ID prevents a second claim after settlement, while a verifiable invoice-bound proof determines which invoice is eligible for the first claim.
2. On Base Sepolia, test the exact SDK release and wallet paths. Verify whether a server-issued opaque attempt reference can survive and be independently checked. If the provider cannot prove it, leave automatic association disabled and evaluate another non-custodial approach.
3. Implement durable submission and reconciliation behind a separate settlement role. Verify network, token, payer evidence, recipient, amount, receipt success, finality, operation scope and the matched transfer’s log index. Store the transaction hash for Basescan. Enforce uniqueness for each chain/provider ID and chain/transaction/log tuple.
4. Commit the verified payment and invoice transition together while locking the invoice. Route ambiguous, late, cancelled, partial, duplicate, and reorged settlements through a reviewed reconciliation policy. Enable checkout after the proof and race scenarios pass on testnet.

No live payment or testnet transfer was sent during this review.
