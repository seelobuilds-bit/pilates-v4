# Membership Renewal Dunning Change Summary

Prepared: 2026-07-31

Go-live date: **Not live — branch QA and rollout approval are still required.** Replace this line with the verified production deployment timestamp only after the production migration, reconciliation, deployment, and smoke checks have completed.

## Before

Current's internally managed membership renewals treated every failure alike and scheduled as many as five automatic retries roughly one day apart. The plan metadata held the retry counter, but there was no provider-outcome classification, durable attempt ledger, database-enforced cap, or underwriting export. A provider or scheduler outage could also leave the unpaid billing-period identity ambiguous.

The Stripe account inspected on 2026-07-31 had Stripe Billing Smart Retries configured for up to eight retries over two weeks. Current's internal class-membership plans use standalone PaymentIntents rather than Stripe Billing invoices, so that Stripe Billing setting does not retry these internal renewal PaymentIntents. No Stripe setting was changed during this branch work.

## After this branch is approved and deployed

- Each failure is reclassified from the PaymentIntent error and Charge outcome on every attempt.
- Blocked/risk failures stop immediately for studio manual review and do not automatically email the member.
- Permanent card/account failures and authentication-required failures stop immediately and send one idempotent payment-action email.
- Only explicitly recognised soft declines can retry, at fixed offsets of days 3 and 5 from the original failure. Missing or unrecognised codes stop for manual review.
- A retry is valid only inside its 24-hour scheduled window. Missed windows are recorded as skipped and are never replayed in a catch-up burst.
- The hard maximum is three numbered attempts per membership and billing period: one original attempt plus two retries. PostgreSQL enforces attempt numbers 1-3 and uniqueness of `(membership, billing period, attempt number)`.
- Stripe calls retain a deterministic idempotency key derived from membership ID, billing-period start, and attempt number.
- Every attempt records its timestamp, Stripe IDs, decline/error code, Charge outcome, classification, and decision in `MembershipBillingAttempt`.
- Studio owners receive an action-required banner on the Payments page and can export the studio-scoped attempt ledger as CSV.
- A member can attach a new card through a Stripe SetupIntent. Saving a card does not charge it or silently restart billing; the membership stays stopped for studio review.
- Internally scheduled renewals explicitly exclude Stripe Billing subscriptions and all backup-processor plans. A studio routed through the emergency backup processor is skipped before any retry claim or Stripe call.

## Documented safety deviation

The source specification listed `transaction_not_allowed` as a soft decline. Stripe documents it as a hard decline, so this implementation classifies it as permanent and does not automatically retry it. `authentication_not_handled` is also treated as authentication-required, and `highest_risk_level` is treated as blocked/manual-review.

## Rollout gates

1. Keep the change on `codex/subscription-dunning-safety` until review is complete.
2. Back up staging, apply `prisma/sql/add_membership_billing_attempt_ledger.sql`, and run the SQL/RLS verifier.
3. Run the pending-plan reconciliation in report-only mode. Existing legacy counters must not be reset or interpreted as a fresh billing cycle.
4. Verify decline classification, one-request idempotency, missed-window behavior, member email idempotency, CSV isolation, webhook replay, and backup-routing regression tests in Stripe test mode.
5. Keep `INTERNAL_REBILLING_ENABLED=false` (or keep all affected studios disabled/backup-routed) until QA is signed off.
6. Production requires a separate approval, a fresh backup, the additive SQL migration, reconciliation review, deployment, and post-deploy monitoring. Only then record the real go-live timestamp above.
