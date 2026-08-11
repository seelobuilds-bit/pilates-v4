---
name: payment-provider-onboarding
description: Safely connect, configure, certify, switch, or recover a studio-owned Stripe, Revolut Merchant, Mollie, Square, direct PayPal, or SumUp account in CURRENT. Use for processor onboarding, encrypted credential entry, webhook setup, location routing, embedded cards, Apple Pay or Google Pay enablement, saved-card and recurring-payment certification, refunds, account replacement, or lost-account recovery. Use staging/sandbox by default and require explicit authority before any live or production change.
---

# Payment Provider Onboarding

Onboard one studio-owned merchant account without introducing a platform merchant account, leaking credentials, mixing locations, or enabling renewals before their full lifecycle is proven.

## Enforce the safety boundary

1. Confirm the Git branch, application environment, provider environment, studio, locations, currencies, and user-authorized mutation scope.
2. Treat staging/sandbox as the default. Stop before changing Main, Production, a live merchant account, live DNS/domain registration, or a production database unless the user explicitly authorizes that exact target.
3. Keep database access separate from processor-dashboard access. Do not infer database authority from permission to configure a provider.
4. Never request or copy dashboard passwords, 2FA codes, raw card data, API secrets, access tokens, refresh tokens, webhook secrets, or client secrets through chat, tickets, screenshots, logs, evidence, or skill files.
5. Ask the studio owner to sign in and complete 2FA in the chosen browser. Use the authenticated session only for the approved task. Do not inspect cookies, saved passwords, local storage, or unrelated account data.
6. Enter provider credentials only through CURRENT's secure provider settings or an owner-only ignored environment file used by an approved staging script. Studio credentials must end in the encrypted credential Vault; never place them in Git.
7. Keep all merchant accounts studio-owned. Never fall back to a CURRENT/platform merchant credential.

Read [references/security-and-intake.md](references/security-and-intake.md) before collecting inputs or using a dashboard.

## Follow the onboarding workflow

1. Run the read-only branch/Preview preflight and prove that the stable checkout and webhook host belong to the approved environment.
2. Read only the selected provider reference:
   - [Stripe](references/stripe.md)
   - [Revolut Merchant](references/revolut.md)
   - [Mollie](references/mollie.md)
   - [Square](references/square.md)
   - [direct PayPal](references/paypal.md)
   - [SumUp](references/sumup.md)
3. Confirm the merchant identity and prepare the minimum credentials privately.
4. Add the account in `/studio/settings/payment-providers` with no webhook secret/ID on the first pass unless the provider creates it in advance.
5. Copy CURRENT's account-specific webhook URL into the exact provider application/account. Subscribe to the required events, then rotate the CURRENT credential to add the provider-generated verification secret or ID when applicable.
6. Enable only payment methods supported by that account, country, currency, provider environment, browser, and CURRENT adapter. Register every domain or subdomain that can display Apple Pay.
7. Read [references/customer-saved-cards.md](references/customer-saved-cards.md) before enabling faster checkout for single purchases. Customer-confirmed reuse is not subscription authority.
8. Prove webhook ownership with a real sandbox lifecycle event. A merely saved URL is not verified.
9. Create `ON_SESSION`, `SAVED_METHOD_SETUP`, and `OFF_SESSION` routes together for the same provider account, location, currency, and environment. Do not create `PROVIDER_SUBSCRIPTION` or `CARD_PRESENT` routes.
10. Run [references/certification.md](references/certification.md). Keep the account unrouted or restricted until every required capability passes.
11. Record sanitized evidence: provider, environment, merchant/account reference, location, currency, domain status, webhook status, test type, outcome, provider object IDs where safe, timestamps, and remaining approval gates. Never record secrets or raw provider payloads.

## Treat wallets and recurring authority separately

- Keep embedded card entry available as the fallback even when a wallet button is enabled.
- Do not assume an Apple Pay or Google Pay purchase creates a reusable saved card. Certify one-time wallet payments and recurring authority as separate capabilities.
- Hide a wallet button when the provider SDK reports the device, browser, account, country, or currency as ineligible.
- Lock the server-created amount, currency, studio, location, route, provider account, and purpose before opening any provider field or wallet sheet.
- Use wallet-origin authority for memberships only when the provider documents it, the account is approved for it, and an exact sandbox mandate/token plus one off-session charge has passed.
- If wallet-origin recurring authority is unavailable, let the customer buy once with the wallet and require the normal saved-card setup before enabling renewal.

Read [references/wallets.md](references/wallets.md) before implementing or enabling Apple Pay or Google Pay.

## Use the repository's deterministic checks

Prefer the existing scripts and package commands over ad-hoc provider calls:

```text
pnpm payments:staging:preflight-safe -- --env-file=/absolute/owner-only/preview.env
pnpm payments:sandbox:credential-preflight
pnpm payments:sandbox:webhook-setup
pnpm payments:staging:account-setup
pnpm payments:sandbox:create-embedded-checkouts
pnpm payments:sandbox:certify-transactions
pnpm payments:staging:revalidate-provider
pnpm payments:staging:switch-provider
pnpm qa:provider-preflight:report
```

Read each script before running it. Verify its target and required environment values. Do not run a database-backed command without separate database authorization. Never rerun an outcome-unknown charge or refund merely to make a test green.

The detailed technical source of truth remains `docs/PAYMENT_PROVIDER_STAGING_SETUP.md`, `docs/payment-provider-account-management.md`, `docs/payment-provider-credential-vault.md`, `docs/provider-payment-validation.md`, and `docs/provider-recurring-billing-and-switching.md`.

## Switch or recover an account safely

Read [references/switching.md](references/switching.md) before changing an active route or handling a lost provider account. Preserve existing credits and financial history. Never copy a saved card between processors, reroute an in-flight operation, bulk-catch up missed renewals, or allow the old and new systems to charge the same period.

## Finish with an honest result

Report each provider/account as one of:

- `CERTIFIED`: required sandbox lifecycle passed.
- `PARTIAL`: specified one-time capabilities passed, but named recurring/wallet/refund capability remains unavailable.
- `PROVIDER_APPROVAL_REQUIRED`: code and account setup are ready but the provider must enable a feature.
- `MANUAL_REVIEW`: an outcome, ownership, route, webhook, or historical authority cannot be proved.
- `BLOCKED`: the user must sign in, complete 2FA, supply a private credential through the secure UI, or authorize a new environment.

Never describe an unsupported, untested, production-only, or approval-gated capability as complete.
