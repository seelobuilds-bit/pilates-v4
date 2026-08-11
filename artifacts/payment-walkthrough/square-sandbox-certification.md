# Square Sandbox certification — 2026-08-09

## Result

`FULL_CARD_LIFECYCLE_CERTIFIED` — real wallet-device purchase remains

The Square Sandbox account is certified for CURRENT's embedded one-time card,
3-D Secure, full owner-refund, saved-card setup and replacement, CURRENT-
scheduled off-session membership rebilling, retry exhaustion, credits, and
cancellation at the routed EUR test location. A real Apple Pay or Google Pay
purchase still requires an eligible wallet device.

## Scope

- Git branch: `codex/provider-agnostic-payments`
- Application: Vercel Preview only
- Stable host: `staging.thecurrent.app`
- Final clean Preview deployment: `dpl_246VYQiXau8fzZHMkXPE3WTAJwUQ`
- Studio: Current Staging Test Studio
- Provider: Square Sandbox
- CURRENT provider account: `cmshxqttn000wak84kytdf361`
- Routed location/currency: Workshop Test Studio / EUR
- Main and Production: not accessed or changed

## Passed with real Sandbox events

- The studio-owned Square Sandbox seller, application, and location were used.
- One enabled webhook subscription uses the exact CURRENT account URL and the
  six required payment, refund, and dispute lifecycle events.
- `staging.thecurrent.app` is verified in Square's Sandbox Apple Pay settings.
- Square's secure embedded card iframe and Google Pay eligibility button render
  together; CURRENT never receives the raw card values.
- Checkout locked the location, option, quantity, currency, and EUR 24.00
  amount before the secure fields were used.
- Rebooking the same class after an earlier refunded/cancelled booking created
  one new Square payment and one new confirmed booking.
- The studio-owner refund control created exactly one full EUR 24.00 refund,
  pinned it to the original Square account, and cancelled only the matching
  booking after provider confirmation.
- The final real lifecycle produced `refund.created`, `refund.updated`, and
  `payment.updated` notifications. Every fresh Square delivery returned HTTP
  202. The four exact stored events were processed once with no remaining
  error, the payment is `REFUNDED`, the refund is `SUCCEEDED`, and the booking
  is `CANCELLED`.
- The final Preview logs contain no runtime timeout for this lifecycle.
- A separate client completed a EUR 20.40 weekly-membership checkout. Rapidly
  switching from drop-in to membership before confirming retained the final
  EUR 20.40 server-authoritative amount; checkout controls were locked after
  the provider session was created.
- A deliberately slow browser response was not retried. The canonical ledger
  showed exactly one successful Square payment, one operation with attempt
  count one, one confirmed booking, and no duplicate charge.
- The client then authorised Square to store a payment method for future
  renewals. Square's STORE tokenisation received the authenticated customer
  identity and a complete customer-entered billing address. No payment was
  taken during setup.
- CURRENT recorded one active reusable Square payment method, one active
  recurring mandate, and one active CURRENT-scheduled billing agreement. The
  placeholder agreement was superseded and automatic renewal resumed at the
  safe next billing date.
- One exact EUR 20.40 off-session sandbox renewal succeeded using that saved
  card. The membership interval advanced once, one location-scoped Workshop
  credit was issued, the payment used `CARD_ON_FILE`, and both the payment and
  `CHARGE_SAVED_METHOD` operation settled successfully with attempt count one.
- Replaying the worker at the identical billing time made zero provider calls,
  created no second payment, and granted no second credit.
- A real on-session Square decline created one failed payment, no booking and
  no credit. Starting a new payment with a valid card then created exactly one
  EUR 36.00 payment and exactly one booking.
- A real Square 3-D Secure challenge was completed for a EUR 162.00 five-credit
  pack. Exactly five Workshop credits were granted. Cancelling a separate paid
  booking issued one replacement credit asynchronously, and rebooking consumed
  exactly one location-scoped credit without another card charge.
- A card deliberately configured to fail card-on-file charges was stored
  successfully. Four real EUR 20.40 renewal attempts failed once each, using
  the fixed retry schedule. No credit was granted and automatic billing stopped
  after the fourth attempt.
- The client replaced that failed card. Card setup made no charge. CURRENT
  atomically superseded the old agreement and left exactly one active billing
  authority. Replaying a provider success after a local transaction failure
  reused the same setup and did not ask Square to save the card twice.
- The replacement card then completed one real EUR 20.40 off-session renewal.
  The plan advanced exactly seven days and exactly one Workshop membership
  credit was granted.
- The client cancelled after the successful renewal. The plan is ending, its
  CURRENT-scheduled agreement is paused with cancellation at period end, no
  provider subscription call was made, and the already-paid credit remains
  usable until its normal expiry.
- Safety probes for a missing local vault key, a future billing period, and a
  period before agreement effectiveness all failed closed before Square. Their
  provider operation attempt counts were zero. Only the isolated staging test
  plan was restored between probes.
- The temporary Preview-only certification endpoint and all temporary QA files
  were deleted. The final clean staging deployment returns HTTP 404 for that
  path.

## Defects found and fixed during certification

The first implementation started the durable webhook worker inside the webhook
request. Vercel kept that serverless invocation alive while database work was
still running, so Square recorded HTTP 504 even though CURRENT intended to
return 202. The receiver now only verifies, durably stores, and acknowledges
the event. The separate `provider-webhooks` worker performs settlement and
refund finalization outside the provider request.

Preview cron jobs do not run automatically. For this staging proof, only the
four exact new event IDs were sent to the authenticated worker. The unrelated
historical Preview webhook backlog was deliberately left untouched.

The first post-dunning card-replacement rule rejected a membership once its
last paid boundary was in the past. Recovery now opens only for an exact paused
membership whose final billing attempt conclusively says `SUBSCRIPTION_PAUSED`,
whose old provider operations are all terminal, and whose provider outcome is
not unknown or under manual review.

The agreement switch initially inserted the new ACTIVE agreement before
superseding the old one, which correctly hit the database's one-active-
agreement constraint. The switch now retires the old authority first and then
inserts the replacement inside one atomic transaction; any failure rolls the
whole switch back.

## Still requires a compatible physical wallet device

- Complete a real Google Pay Sandbox purchase on an eligible wallet/device.
- Complete a real Apple Pay Sandbox purchase in eligible Safari after adding a
  Sandbox wallet card.

Square's embedded SDK, Google Pay eligibility rendering, Apple Pay domain
verification, wallet-token confirmation path, and server-side wallet identity
checks are in place. The two remaining purchases cannot be simulated by an
ordinary automated browser without a provisioned Apple/Google wallet.

## Sanitized evidence

- `square-webhook-clean-202-final-staging.png`
- `square-refund-owner-proof-staging.png`
- `square-refund-cancelled-booking-proof-staging.png`
- `square-final-customer-cancelled-staging.png`
- `square-card-google-pay-staging.png`
- `square-booking-success-staging.png`
- `square-membership-review-staging.png`
- `square-saved-card-renewal-staging.png`
- `square-card-decline-staging.png`
- `square-decline-recovery-success-staging.png`
- `square-3ds-pack-success-staging.png`
- `square-pack-credit-booking-staging.png`
- `square-dunning-card-recovery-staging.png`
- `square-recovered-card-renewal-success-staging.png`
- `square-membership-cancellation-staging.png`

No API secret, access token, webhook signature key, dashboard password, raw
card value, or raw webhook payload is included in this record.
