# Mollie sandbox account setup evidence

- Date: 2026-08-09
- Mollie environment: Test mode only
- CURRENT environment: `staging.thecurrent.app` on `codex/provider-agnostic-payments`
- Vercel target: Preview
- Exact CURRENT studio account: Active / Sandbox; revalidated through the staging UI on 2026-08-09
- Exact Mollie profile: matched the profile stored in CURRENT; identifier omitted from this evidence file
- Mollie profile status: Unverified; business onboarding is unfinished, so live payments are not ready
- Payment methods requested on the exact profile: Cards, Apple Pay, Google Pay
- Test API method check: `creditcard` and `applepay` active
- Existing sandbox transaction rechecked: payment succeeded
- Existing partial refund rechecked: refund succeeded
- Webhook model: per-payment staging URL; authenticity is proved by retrieving the exact payment with the studio-owned credential
- CURRENT webhook status after revalidation: Verified
- Secrets: unchanged and omitted
- Main, Production, live keys and live transactions: untouched

## Honest capability result

- Embedded card fields: certified through Mollie Components and existing sandbox payment evidence.
- Apple Pay and Google Pay account setup: enabled for Mollie test mode.
- Wallet presentation in CURRENT: verified on staging on 2026-08-10. The
  untouched embedded £34 card placeholder was claimed once and converted into
  one Mollie Hosted Checkout with the same profile, amount, currency and local
  payment identity. Hosted Checkout displayed Apple Pay, Google Pay and card at
  £34. Mollie also displayed its own notice that Express Checkout cannot be
  completed in test mode, so this proves the safe handoff and wallet
  presentation—not a real wallet authorization.
- Membership renewal: the adapter supports Mollie customers, mandates and off-session charges, but a wallet-origin first payment plus resulting mandate and one off-session renewal still needs an exact end-to-end certification before wallet-started memberships are enabled.
- Live go-live gate: the studio owner must complete Mollie's stakeholder, business activity, identity and bank-account onboarding, then Mollie must approve the profile and card methods.
