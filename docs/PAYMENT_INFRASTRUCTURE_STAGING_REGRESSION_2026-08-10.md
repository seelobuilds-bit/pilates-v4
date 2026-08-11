# Payment infrastructure staging regression

## Result in one sentence

The new payment layer is working on staging across Stripe, Revolut, Mollie, Square, PayPal and SumUp for the sandbox actions their accounts currently allow. The branch is ready for final review, but the production cutover must still deal with existing memberships and credits, use real production webhooks and credentials, and keep SumUp recurring payments disabled until SumUp approves them.

This review was completed on **10 August 2026** on `codex/provider-agnostic-payments` and `staging.thecurrent.app` only. Main was not changed. Production was not changed; the only production database work was an aggregate, forced read-only audit.

## What passed

| Area | Result | What was proved |
|---|---|---|
| Provider credentials | Pass for all six | Each sandbox account could be authenticated without exposing its secrets. |
| Sandbox payments and refunds | Pass for all six | Stripe, Revolut, Mollie, Square, PayPal and SumUp each created and refunded a real sandbox transaction. |
| Embedded checkout creation | Pass for all six | The server could create the provider-specific checkout needed by the booking UI. |
| Card fields | Pass on staging | Provider-owned card fields loaded without Current receiving raw card details. |
| Location routing | Pass | Donegal, Enniskillen and Workshop loaded the provider and currency configured for that location. |
| Fast plan switching | Pass | Quickly changing between a drop-in, pack and membership could not change an amount after payment preparation began. |
| Credits | Pass | Credit purchase logic, replay protection, location locking, use, cancellation and balance restoration passed. |
| Membership renewals | Pass | Success, soft decline, retry limits, authentication-required pauses and credit expiry rules passed. |
| Refund safety | Pass | Refund records are durable, repeated requests are blocked, and eligible linked bookings are cancelled. |
| Credential storage | Pass | Encrypted credential create, read, rotate and delete passed against staging. |
| Production-style build | Pass | Local and Vercel Preview builds completed successfully, including TypeScript. |

The final automated sweep also passed the backup-processor, payment-refund, linked-booking cancellation, provider-routing, multi-account Stripe routing, membership-retry and credit-settlement race tests.

## What the customer sees

| Provider | Staging checkout observed | Important note |
|---|---|---|
| Stripe | Stripe Payment Element, saved sandbox card and supported alternative methods | Apple Pay needs an eligible Apple device, Safari and a verified domain for its final real-device check. |
| Revolut | Embedded card fields and Revolut Pay | The card fields worked in the staging booking flow. |
| Mollie | Embedded/hosted secure checkout and available alternative method | The first customer-present payment establishes authority for later recurring charges. Its external checkout can take noticeably longer to initialise. |
| Square | Embedded card fields and Google Pay where eligible | Apple Pay still needs a real eligible Apple device/domain check. |
| PayPal | PayPal, embedded card fields, Apple Pay and Google Pay buttons | The restored Donegal route was rechecked after the backup test. |
| SumUp | Sandbox one-time payment and refund | Do not use for memberships or full studio routing until SumUp approves `payments` and `payment_instruments`. |

Showing a wallet button in a development browser is not the same as certifying it on a real phone. Before live launch, Apple Pay must be checked on an eligible iPhone/Safari session and Google Pay on an eligible signed-in device for every provider account that will offer it.

## Saved cards and memberships

The platform now owns the membership schedule, retry policy and credit issuing rules. The payment provider owns the saved card or payment mandate.

That means:

- a successful renewal creates exactly one paid billing period and its credits;
- a failed renewal creates no paid credits;
- an authentication-required renewal pauses and asks the member to act;
- replacing a provider does not move the old saved card;
- the member must securely authorise a new card with the new provider before automatic charging restarts.

The recurring and saved-payment-method logic passed the branch tests for the supported providers. A real production provider account and real customer consent are still required at launch. SumUp is the exception at present because its recurring/card-on-file permissions have not been approved.

## Emergency backup Stripe result

The backup override is implemented and proved on staging.

The final drill did this:

1. Enabled backup Stripe for the staging test studio only.
2. Confirmed that it overrode the normal Donegal PayPal route.
3. Took a real **€32 sandbox Stripe payment**.
4. Confirmed the booking.
5. Refunded the payment from the studio client screen.
6. Confirmed that the linked booking automatically changed to cancelled.
7. Switched the studio backup flag off.
8. Confirmed that **zero staging studios** remained on backup routing.
9. Confirmed that Donegal returned to PayPal with the correct locked €32 amount and payment fields.
10. Cancelled that final PayPal checkout without charging it.

The branch-level Preview backup master switch and sandbox credentials are in place, but no studio is currently enabled. Production is not configured. The live cutover must use a genuinely separate backup Stripe merchant account and the correct legacy backup webhook endpoint; staging used the available sandbox account, so it proves behaviour but not merchant-account isolation.

## Problems found and fixed during regression

- Settled backup Stripe payments were missing the studio refund button.
- A successful backup refund did not always call the linked-booking cancellation finaliser.
- An older refund reason could leave an already-refunded staging booking confirmed.
- A legacy routing test still expected the removed Stripe-only settings screen.
- Vercel builds depended on stale direct Google font files that could return a 404.

All five were corrected and the affected tests/builds were repeated. The second live backup payment/refund drill proved the final refund and booking-cancellation path end to end.

## Known release gates and watch points

1. **SumUp:** one-time sandbox payments/refunds work, but saved-card and recurring permissions are still not approved. Keep it out of full routing.
2. **Membership migration:** old saved cards cannot be copied. Continuing members need a new secure authorisation.
3. **Credit reconciliation:** manual credits, expired-active credits, refunded-payment credits and quick-balance differences must be reviewed using the separate membership/credit document.
4. **Production provider setup:** every studio account needs its real credentials, webhook and location/currency route checked before it is enabled.
5. **Backup isolation:** provide a separate real backup Stripe account, configure its webhook, then perform the controlled operator drill with all studio flags initially off.
6. **Wallets:** complete Apple Pay and Google Pay checks on real eligible devices and verified production domains.
7. **Loading speed:** some external provider SDKs, especially Mollie in sandbox, can take several seconds. The amount is safe and locked, but loading feedback and monitoring should remain on the launch watch list.
8. **Historical refunds:** old-processor payments must keep enough historical routing data to refund through the original account, even after new payments have moved.

## Shortest safe route to merge and launch

1. Review and approve `MEMBERSHIP_AND_CREDIT_SWITCH_REVIEW.md`.
2. Agree that SumUp remains unavailable for full studio routing until approval arrives.
3. Review this branch, commit it and push this branch only. Do not merge to main yet.
4. Prepare the real production provider credentials, webhooks, routes and separate backup Stripe account with every studio switch off.
5. Run the final read-only production membership/credit delta and produce the private member re-authorisation list.
6. Back up production, apply only the additive database migrations, deploy dark, and enable one controlled studio/location first.
7. Prove one live payment, refund, membership authorisation, recurring test where permitted, credit purchase/use/cancel, reporting update and backup drill.
8. Monitor the canary, then enable the remaining studios in small groups.
9. Remove old checkout infrastructure only after the historical refund and reconciliation tail is safely covered.

Do not bulk-charge missed membership periods during cutover. Preserve the member's approved credits, collect a fresh payment authorisation, and start future billing from the agreed date.
