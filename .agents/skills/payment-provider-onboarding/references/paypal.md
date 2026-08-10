# Direct PayPal

## Private inputs

- Studio-owned PayPal Developer Sandbox Business account and REST application.
- Matching REST Client ID and Client Secret.
- Separate Sandbox Personal buyer.
- Expanded Checkout/advanced-card, vaulting, and Transaction Search eligibility where required.

## CURRENT and webhook setup

1. Add PayPal/Sandbox using the Client ID as both processor account ID and key-pair client ID. Leave Webhook ID blank.
2. Create the webhook on that exact REST app. Subscribe at least to Checkout Order, Payment Capture, Payment Token Vault, refund, and Customer Dispute events; use all events for first certification if uncertain.
3. Rotate the CURRENT credential to include the returned Webhook ID.
4. Confirm the REST app has Transaction Search scope. Accept that reporting search can lag; use exact Orders/Capture reads for immediate checkout recovery.

## Wallets

1. In Sandbox Apps & Credentials open the exact REST app and enable eligible Apple Pay/Google Pay options under Mobile and digital payments.
2. For Apple Pay, download PayPal's current sandbox association file, host it at `/.well-known/apple-developer-merchantid-domain-association`, and register every domain/subdomain that shows the button in the PayPal Developer Dashboard.
3. Use PayPal JS SDK `applepay` and `googlepay` components plus their required Apple/Google SDKs. Render only after provider/device eligibility succeeds.
4. Treat direct Google Pay as buyer-present one-time payment unless PayPal explicitly approves and documents a reusable authority for this REST app.
5. Treat saved Apple Pay for recurring payments as a separate approval/integration. Do not infer vaulting from an ordinary Apple Pay capture.
6. Keep PayPal advanced card fields as the membership fallback and certify their verified vault token plus one off-session charge.

In CURRENT staging, treat the presentation as ready only when the same locked
checkout renders the PayPal wallet, Apple Pay, Google Pay, and advanced card
fields without changing amount or account. A wallet button may arrive later
than the card fields while its SDK finishes eligibility checks. Test on a
supported buyer device before declaring the wallet transaction itself
certified; rendering alone is not a completed purchase.

## Official references

- https://developer.paypal.com/v5/apple-pay/integrate
- https://developer.paypal.com/v5/google-pay/integrate
- https://developer.paypal.com/docs/checkout/save-payment-methods/
- https://developer.paypal.com/api/rest/webhooks/rest/
- https://developer.paypal.com/docs/api/transaction-search/v1/
