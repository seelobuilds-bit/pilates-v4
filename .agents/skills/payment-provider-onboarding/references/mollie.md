# Mollie

## Private inputs

- Verified studio-owned website/payment profile ID (`pfl_...`).
- That profile's test API key.
- Access to the profile's payment-method settings.

## CURRENT and webhook setup

1. Confirm the profile itself is verified or explicitly limited to test mode.
2. Add Mollie/Sandbox with profile ID and test API key.
3. Do not enter a webhook secret. CURRENT includes its exact URL on each payment and verifies notifications by retrieving the referenced resource with the studio credential.
4. Complete a real test payment so CURRENT can prove the webhook and profile ownership.

## Current dashboard path and test-mode behaviour

1. Turn on **Test mode** from the account menu before inspecting test sales or API activity.
2. Open **Settings -> Profiles -> {exact profile} -> Online payments**. Do not use the organisation-wide Online Payments page when several profiles exist.
3. Activate **Cards** first. Apple Pay and Google Pay may not appear until the card activation request has been accepted.
4. Activate **Apple Pay** and **Google Pay** on the same profile and record that accepting each control accepts the provider's additional wallet terms.
5. Verify the result with the profile's test API key. `GET /v2/methods?includeWallets=applepay` must include `creditcard` and `applepay`. Google Pay is represented by Mollie's `creditcard` method and is exposed by Mollie Checkout only on an eligible device/browser.
6. Treat `unverified` or a dashboard banner asking for stakeholder, business, identity, or bank details as test-only. Mollie permits pending payment methods in test mode, but no live readiness claim is allowed until the owner finishes business onboarding and Mollie approves the profile/methods.

## Wallets

1. In Mollie Dashboard open Organization settings, choose the exact Website profile, and enable Cards, Apple Pay, and Google Pay.
2. Mollie Hosted Checkout automatically offers enabled wallets when the shopper's device and browser are eligible. Mollie Components v1 is card entry only; enabling a dashboard wallet does not add a wallet button to CURRENT's embedded card component.
3. Serve checkout over HTTPS. For direct Apple Pay, host Mollie's current association file at `/.well-known/apple-developer-merchantid-domain-association` and use Mollie's server-side Apple Pay session endpoint.
4. For direct Google Pay, enable it on the profile and use the Google Pay & Wallet Console merchant ID required by Mollie's current guide.
5. Do not switch CURRENT to Mollie's private-beta Checkout Components merely to expose wallets without a separate code review. Use the existing hosted flow or implement Mollie's direct wallet APIs with a server-locked checkout.
6. Apple Pay and Google Pay can create a credit-card mandate for Mollie recurring payments, but certify the exact first-payment mandate and one off-session payment before enabling membership renewal.
7. CURRENT's embedded Mollie checkout is a local placeholder until Mollie Components returns a card token. Its guarded **Apple Pay, Google Pay or another payment method** action may replace only that untouched placeholder with exactly one hosted Mollie payment using the same locked amount, provider account and idempotency identity. It must claim the customer action first. A retry returns the already-created hosted payment; an interrupted create becomes outcome-unknown and must be reconciled. Never perform this handoff after an actual Mollie payment ID exists.
8. Mollie Hosted Checkout can render Apple Pay and Google Pay in test mode while
   also stating that Express Checkout does not work in test mode. Record that as
   presentation verification only. A real wallet authorization, cancel and
   refund still require the eligible live profile/device certification run.

## Official references

- https://docs.mollie.com/docs/applepay
- https://docs.mollie.com/docs/google-pay
- https://docs.mollie.com/docs/direct-integration-of-apple-pay
- https://docs.mollie.com/gu/docs/direct-integration-of-google-pay
- https://docs.mollie.com/docs/recurring-payments
- https://docs.mollie.com/reference/testing
- https://docs.mollie.com/reference/webhooks
- https://docs.mollie.com/reference/request-apple-pay-payment-session
