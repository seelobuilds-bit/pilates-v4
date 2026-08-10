# Revolut Merchant

## Private inputs

- Studio-owned Merchant sandbox account and Sandbox Secret API key.
- Merchant API Public key (`pk_...`). This is public browser configuration, not a replacement for the secret API key.
- Owner-confirmed merchant reference.
- Access to Merchant API webhook and domain configuration.

Do not use a Revolut Business API token; CURRENT uses the Merchant API.

## CURRENT and webhook setup

1. Add Revolut Merchant/Sandbox using the owner-confirmed merchant reference, Sandbox Secret API key, and Public Token from Merchant API settings. Leave webhook secret blank.
2. Register CURRENT's account-specific URL for order authentication/completion/failure/cancellation and dispute lifecycle events listed in `docs/PAYMENT_PROVIDER_STAGING_SETUP.md`.
3. Retrieve the webhook signing secret and rotate the CURRENT credential to include it.
4. Confirm account ownership manually because successful Merchant API authentication does not itself prove the legal merchant reference typed into CURRENT.

### Verified sandbox dashboard path

The working sandbox path on 2026-08-09 was:

1. Sign in at `https://sandbox-business.revolut.com`; the sandbox is separate from Production.
2. Open **Merchant → More → Merchant API**.
3. Copy the **Sandbox API Secret key** only into CURRENT's secret API-key field. Copy the **Sandbox API Public key** into CURRENT's public **Public Token** field. Never regenerate either key during ordinary onboarding.
4. From Merchant API, open **Revolut checkout → Payment methods**. Card and Revolut Pay are account methods; enable Google Pay and press **Save**.
5. Register the account-specific CURRENT staging webhook through the Merchant API. Subscribe to the complete order, payment-authentication/failure, and dispute list below, not only successful orders.

Required webhook events for CURRENT:

- `ORDER_COMPLETED`
- `ORDER_AUTHORISED`
- `ORDER_CANCELLED`
- `ORDER_FAILED`
- `ORDER_PAYMENT_AUTHENTICATION_CHALLENGED`
- `ORDER_PAYMENT_AUTHENTICATED`
- `ORDER_PAYMENT_DECLINED`
- `ORDER_PAYMENT_FAILED`
- `DISPUTE_ACTION_REQUIRED`
- `DISPUTE_UNDER_REVIEW`
- `DISPUTE_WON`
- `DISPUTE_LOST`

The provider-generated webhook signing secret remains private. Rotate the CURRENT credential only when the API key or signing secret itself changes; adding the non-secret public token may update the active credential's public configuration without regenerating merchant keys.

## Wallets

1. Use the Merchant Web SDK payments module and Merchant API Public key for Revolut Pay and Payment Request integration. Return only a server-created, amount-locked order token from `createOrder`.
2. Host the current Revolut/Apple association file at `/.well-known/apple-developer-merchantid-domain-association`.
3. Register the exact checkout domain with Revolut for Apple Pay. Google Pay requires no equivalent Apple domain file.
4. Keep embedded card fields as fallback.
5. Enable Google Pay in the exact sandbox account and test it only on an eligible browser/device with a configured test wallet. Mark Apple Pay `PRODUCTION_TEST_REQUIRED`; Revolut states Apple Pay is unavailable in Sandbox. Do not perform that production test without explicit live authority.
6. Do not assume Revolut Checkout wallet use creates CURRENT recurring authority. Certify the separate saved-card flow and off-session charge.

## Official references

- https://developer.revolut.com/docs/guides/merchant/accept-payments/online-payments/apple-pay-google-pay/web
- https://developer.revolut.com/docs/guides/merchant/monitor-and-observe/webhooks/using-webhooks
- https://developer.revolut.com/docs/guides/merchant/optimise-checkout/save-payment-methods/subscription-management
- https://developer.revolut.com/docs/guides/merchant/operations/refunds
