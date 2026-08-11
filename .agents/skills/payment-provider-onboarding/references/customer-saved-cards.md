# Customer-saved cards for single purchases

This flow lets a signed-in customer explicitly save a card during a single-class purchase and actively choose it at a later checkout. It does not grant the studio permission to charge the card unattended. Memberships and auto-renewing packs must continue to use CURRENT's separate recurring-consent and mandate flow.

## Safety rules

- Require CURRENT's explicit saved-card consent before requesting provider storage.
- Never store raw card details. Store only the provider customer ID, provider token or mandate ID, masked card details, and consent evidence.
- Pin the customer, studio, provider account, location, currency, amount, payment operation, and saved method. Fail closed on any mismatch.
- Re-read the selected method from the provider before displaying or charging it.
- Never treat Apple Pay, Google Pay, or another wallet payment as a saved card unless that exact wallet-token flow has been separately certified.
- Removing a card can break a membership that uses the same provider token. Keep removal disabled until CURRENT can warn about and safely replace every dependency.

## Provider behavior

| Provider | Save during a single purchase | Customer-confirmed reuse |
| --- | --- | --- |
| Stripe | PaymentIntent uses `setup_future_usage=on_session`; Payment Element receives an exact Customer Session. | Payment Element securely displays and confirms the customer's saved methods. CURRENT disables provider-side removal in checkout. |
| Revolut | Checkout Widget receives `savePaymentMethodFor=customer`. | CURRENT verifies the saved method and creates the exact customer-initiated order, including any returned SCA challenge. |
| Mollie | Card Components payment uses `sequenceType=oneoff` and `storeCredentials=true` for an exact Mollie customer. | CURRENT uses the verified `customer-present` mandate in a new `oneoff` payment and follows Mollie's checkout/SCA URL when required. |
| Square | Web Payments buyer verification uses `CHARGE_AND_STORE`; after the successful exact payment, CURRENT creates a Card using that Payment ID and customer. | CURRENT verifies the Card under the same Square customer/location and creates a customer-initiated payment against the checkout's exact order. |
| PayPal | Expanded Card Fields receives a payer user-ID token and the order requests `store_in_vault=ON_SUCCESS`. On the first save, adopt only the PayPal-generated vault customer ID returned with the exact verified token; never treat CURRENT's correlation value as a PayPal customer ID. PayPal may finish vaulting after capture, so `VAULT.PAYMENT-TOKEN.CREATED` is mandatory. CURRENT canonically retrieves that token and recovers only one unambiguous consented purchase; it never guesses between purchases. | CURRENT verifies the Vault token, confirms the existing order with `CUSTOMER`, `ONE_TIME`, `SUBSEQUENT`, follows payer action if required, and captures once approved. |
| SumUp | Not available in the ordinary class checkout API. SumUp requires its separate `SETUP_RECURRING_PAYMENT` widget flow and account approval. Do not claim parity. | A token created by the separately approved and certified SumUp setup may be used for an explicit customer-confirmed purchase. Keep this blocked when `recurringPaymentsCertified` is false. |

## Certification

For each studio-owned sandbox account and each routed location/currency:

1. Buy one single class with a new card and saved-card consent enabled.
2. Confirm the successful payment creates exactly one local masked method and that the provider returns the same customer/method identity.
3. Start another single-class checkout, select that saved card, and complete any SCA challenge.
4. Prove a wrong customer, wrong provider account, wrong location, changed amount/currency, revoked token, and concurrent double-click all fail closed.
5. Prove a declined saved-card attempt does not create a booking, credit, membership, duplicate payment, or recurring authority.
6. Prove a successful saved-card payment creates the normal booking and entitlement exactly once.
7. Separately test membership/off-session authority. A successful single-purchase saved-card test is not evidence that recurring billing works.
8. For SumUp, record the support approval and pass the separate setup plus token-charge certification before enabling saved-method capabilities. If ordinary purchase-time saving is required, keep SumUp unavailable for that requirement.
9. For PayPal, test both immediate `VAULTED` and delayed `APPROVED` capture responses. The delayed case passes only when the signed `VAULT.PAYMENT-TOKEN.CREATED` event is canonically retrieved and links exactly one masked card to the consented customer purchase.
