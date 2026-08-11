# Revolut sandbox account setup evidence

- Date: 2026-08-09
- Environment: Revolut Business Sandbox only
- CURRENT environment: `staging.thecurrent.app` on `codex/provider-agnostic-payments`
- Vercel deployment target: Preview
- Studio account status: Active / Sandbox
- Webhook status in CURRENT: Verified
- Enabled checkout methods: Card, Revolut Pay, Google Pay
- Merchant API public key: stored as non-secret public configuration; value omitted
- Merchant API secret key and webhook signing secret: unchanged and omitted
- Webhook URL: account-specific CURRENT staging endpoint; full value omitted
- Webhook coverage: completed, authorised, cancelled and failed orders; payment authentication, decline and failure; dispute lifecycle
- Existing sandbox certification rechecked: completed payment retrieved, partial refund retrieved as succeeded
- CURRENT implementation: Revolut secure card field plus eligible Revolut Pay and Payment Request wallet buttons with card fallback
- Apple Pay: production-device certification required because Revolut does not make it available in Sandbox
- Production changes: None

Do not mark Apple Pay certified, and do not treat a Revolut Pay or wallet payment as reusable membership authority. Membership renewals require CURRENT's separate verified card setup and an exact off-session charge test.
