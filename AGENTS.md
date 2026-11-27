# INVOXA engineering constraints

- Use pnpm, strict TypeScript, and Next.js App Router. Prefer Server Components and keep credentials and database access in server-only modules.
- Keep invoice and payment amounts in six-decimal stablecoin atomic units. Convert from decimal strings exactly, and send atomic amounts to the client as strings.
- Include authenticated user ID and invoice network ID in protected invoice and payment queries. Maintain a separate explicit public projection.
- Preserve the supplied wordmark. Use semantic CSS tokens and accessible, responsive controls.
- Keep checkout execution disabled until the integration verifies invoice association and onchain settlement. Payment writes belong to a distinct, trusted reconciler. Preserve the non-custodial model.
- Apply versioned migrations and keep integration fixtures confined to tests. Run lint, typecheck, unit tests, the production build, and browser tests when changing their covered flows.

