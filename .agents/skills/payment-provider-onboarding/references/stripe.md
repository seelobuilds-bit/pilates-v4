# Stripe

## Private inputs

- Studio-owned Stripe test account ID (`acct_...`).
- Matching test secret and publishable keys.
- Access to Stripe Workbench and Payment method domains.

## CURRENT and webhook setup

1. Add Stripe/Sandbox using the account ID, API-key credential, secret key, and publishable key. Leave webhook secret blank.
2. Copy CURRENT's generated account-specific webhook URL.
3. In Stripe Workbench create an **Account** event destination, not a Connect destination. Subscribe at least to Checkout Session, Payment Intent, Setup Intent, refund, and charge-dispute lifecycle events; use all events during first certification if uncertain.
4. Copy the new `whsec_...` value directly into CURRENT's Rotate credentials form with the original test keys.
5. Send a real signed test event and require CURRENT to retrieve the exact Stripe resource with the same studio key before marking the webhook verified.

## Wallets

1. Enable desired methods in Stripe Payment Method Configurations.
2. Register every checkout domain/subdomain in test mode under Payment method domains. Register live domains separately only after explicit live authority.
3. Use the Express Checkout Element for Apple Pay, Google Pay, and Link. Render buttons only after its `ready` event reports availability.
4. Keep the normal Payment Element/card entry as fallback.
5. Treat Apple Pay merchant-token recurring support as a separate certification. Do not infer it from a successful device-token purchase.

### Verified test-dashboard path

For the shared CURRENT sandbox account, the working Stripe test-mode path on 2026-08-09 was:

1. Open **Settings → Payment methods → Default** while the dashboard test-mode badge is visible.
2. Confirm Cards and Apple Pay are enabled, then enable Google Pay and Link if the studio wants them.
3. Open **Settings → Payment method domains** in test mode.
4. Add the exact browser-visible hostname without a path or protocol; for CURRENT staging this is `staging.thecurrent.app`.
5. Require the domain row to say **Enabled**. This dashboard work only proves account/domain configuration; finish with a compatible real device/browser and eligible wallet card.

Repeat these steps separately for each studio-owned Stripe account and separately in live mode only after explicit live authority. Never assume the settings of one Stripe account apply to another.

## Recurring certification

Prove a first membership/pack purchase, saved authority, one exact off-session charge, a soft decline/dunning path, cancellation, and a full refund. CURRENT owns the schedule; do not create a Stripe Subscription for a provider-neutral plan.

## Official references

- https://docs.stripe.com/webhooks
- https://docs.stripe.com/payments/payment-methods/pmd-registration
- https://docs.stripe.com/elements/express-checkout-element
- https://docs.stripe.com/testing/wallets
