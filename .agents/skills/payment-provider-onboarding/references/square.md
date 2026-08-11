# Square

## Private inputs

- Studio-owned Sandbox seller, Developer application, and Location ID.
- Matching Sandbox Application ID and access token.
- Access to webhooks and Apple Pay domain settings.

## CURRENT and webhook setup

1. Prefer the non-expiring Sandbox access token for staging. Enter it using CURRENT's OAuth credential envelope with refresh fields blank. Use a complete OAuth grant only when the studio deliberately chooses OAuth.
2. Require Payments read/write and Customers read/write capability.
3. Add the Location ID as processor account ID, the matching Application ID, and the seller account's two-letter country code as public configuration. The country code is public and is required to build Square's Apple Pay and Google Pay request correctly.
4. Create a webhook subscription on the same application for payment, refund, and dispute lifecycle events.
5. Copy the subscription Signature Key into CURRENT using Rotate credentials. Preserve the webhook URL byte-for-byte because Square signs against it.

## Wallets

1. Use Square Web Payments SDK `applePay()` and `googlePay()` with the same server-created PaymentRequest amount/currency used by CURRENT.
2. In the Square Developer Console select the application, switch to Sandbox, open Apple Pay, and add the exact sandbox domain. Host Square's association file at the required `.well-known` path over HTTPS.
3. Test Google Pay with a supported wallet/device and keep card fields as fallback.
4. Treat Square wallet tokens as one-time payment sources. Square states that Apple Pay and Google Pay payments cannot be used to store a card. Memberships must use CURRENT's separate Square card-on-file setup before renewal becomes active.
5. CURRENT must compare Square's server-created amount and currency with the checkout envelope before mounting card or wallet controls. When the buyer changes class, pack, or membership, destroy the previous Square objects and initialize a new request from the new checkout session.
6. Pass full verification details to `card.tokenize()` for card SCA/3DS. For wallets, call `tokenize()` immediately from the buyer's click, then complete Square buyer verification before sending the one-time source and verification token to CURRENT.

## Sandbox dashboard steps verified on 2026-08-09

1. Open **The Current App** in Square Developer Console.
2. Switch the page to **Sandbox** after every navigation; Square can return to Production when the section changes.
3. Under **Webhooks**, keep one enabled subscription for CURRENT's exact staging account URL with payment, refund, and dispute lifecycle events. Store its Signature Key only in CURRENT's encrypted credential vault.
4. Under **Apple Pay**, add `staging.thecurrent.app`. Download Square's association file and compare its exact bytes/hash with the file served by the domain before replacing anything. Square's staging file was verified at 9,098 bytes with SHA-256 `f092f3f0d8dc78157f2470440f9c3417483482e1ba8d260c4a8c0e1fc9a92591`.
5. Choose **Verify** and require the console to show **Domain verified**. Google Pay has no equivalent Square dashboard registration; eligibility is established by the Web Payments SDK on the buyer's supported browser/device.
6. Never copy the Production access token or Production location while certifying Sandbox. The tested Sandbox seller location is obtained from the Sandbox Locations API and must match the Location ID stored in CURRENT.

## CURRENT staging proof verified on 2026-08-09

1. Start a real public booking at a location routed to Square. Once the Square checkout exists, CURRENT must disable plan, pack, quantity, discount, credit, and location changes and show the exact locked amount.
2. On an eligible Chromium browser, require Square's secure iframe card fields and Google Pay to render together. Apple Pay is expected to stay hidden there; prove Apple Pay separately in eligible Safari with an Apple Pay card after the domain is verified.
3. Use only Square's published Sandbox card values. A Sandbox card can reveal its ZIP field after the PAN is entered; complete that secure iframe field as well as CURRENT's billing-address fields.
4. Require the successful card payment to create one payment and one booking, show the Square receipt on the owner client record, and appear once in provider-neutral reporting under the routed Square account/location.
5. From the owner client record, a full refund must re-read the exact Square payment through the pinned provider account, require the verified full-refund capability, reuse one deterministic refund operation, and cancel the single linked booking only after Square confirms the refund. Used credits or multi-booking payments must fail closed for manual review.
6. Inspect Square webhook logs after both payment and refund. All terminal deliveries must receive a prompt 202. A 504 followed by a successful retry is not a clean pass: check Preview/runtime logs for database-pool contention or another slow side effect, fix it, and repeat the transaction.
7. The public webhook request must stop after verification, durable inbox storage, readiness proof, and acknowledgement. Do not start the provider webhook worker in `after()`, a detached promise, or any other request-time background path: Vercel can keep the invocation alive and Square will record a 504. Process the durable event with the separate `provider-webhooks` worker.

## Official references

- https://developer.squareup.com/docs/web-payments/apple-pay
- https://developer.squareup.com/docs/web-payments/google-pay
- https://developer.squareup.com/docs/web-payments/overview
- https://developer.squareup.com/docs/cards-api/overview
- https://developer.squareup.com/docs/webhooks/step3validate
