# Architecture

- `app/(workspace)` contains authenticated merchant pages. `app/i/[publicId]` renders the customer invoice. Route Handlers under `app/api` handle wallet sign-in and merchant mutations. Server Components query the database directly for read models.
- `lib/auth` issues an EIP-4361 challenge tied to a browser cookie. Verification consumes the challenge, then signs the merchant in with an opaque session. The merchant is identified by the normalized wallet. The session also identifies the Base chain.
- `lib/invoices` defines amount conversion and SQL queries. PostgreSQL stores six-decimal USDC amounts in bigint atomic units. Queries return monetary values as strings, including aggregates.
- `invoxa.invoice_read` computes the effective status. A pending invoice becomes expired at the end of its due date in UTC. Dashboard outstanding amounts include pending, processing and needs-review invoices with an active effective status. Total received sums confirmed records for the selected network.
- `lib/payments` defines the verification contract and confirmed-payment reads. The migration provides payment attempts and confirmed events. The application has read access to confirmed payments and no payment write privileges.

## Invoice lifecycle

| Operation | From | To |
| --- | --- | --- |
| Save a new invoice | New | Draft |
| Publish a valid invoice | New or draft | Pending |
| Cancel | Draft or unexpired pending | Cancelled |
| Reach end of the due date | Pending | Expired (derived) |
| Future reconciliation | Pending | Processing, expired or needs review |
| Future reconciliation | Processing | Paid, pending, expired or needs review |
| Future reconciliation | Expired or published cancelled | Needs review |
| Future reconciliation | Needs review | Paid after verification |

Create requests carry a merchant-and-chain-scoped UUID idempotency key. A repeat returns the existing private invoice ID. Draft edits and cancellation compare the expected revision in the update statement. The invoice trigger guards identity and published terms. Merchant names are captured at publication. The chosen deployment network is part of every invoice and payment lookup.

Use distinct Supabase projects or database credentials for independently deployed environments where practical. A shared database still scopes all invoice and payment data to the selected chain. A deployment serves public invoice links for its configured chain. Keep its origin and network stable after issuing links.
