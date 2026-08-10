# Provider switching and account loss

## Before switching

Place every active membership/pack renewal in exactly one group:

1. Old provider remains responsible for the next exact period.
2. Customer has authorized a new method on the replacement account and CURRENT owns the next exact period.
3. Plan is deliberately paused, ending, or canceled.

Reconcile open payments, refunds, unknown outcomes, paid-but-unsettled entitlements, provider-managed schedules, disputes, and webhook dead letters. Do not start a switch while any of them is ambiguous.

## Rules

- Switch all three route purposes together for the exact location/currency.
- Never copy or relabel a provider customer, card token, mandate, vault token, or subscription as belonging to another provider/account.
- Preserve credits, bookings, payments, refunds, reporting lineage, and historical credential pins.
- Require new customer consent and a new provider-specific saved method.
- Never bulk-charge missed periods. Resume from an explicitly agreed future period.
- Keep in-flight operations pinned to their original provider account.
- Block a planned location switch while an external provider-managed schedule may still charge.
- Use account-lost mode when the old account cannot be read; do not describe external subscriptions as canceled without provider proof.

## Safe cutover

1. Certify the replacement account and its three routes.
2. Export/read the active-renewal reconciliation without mutating it.
3. Resolve each membership into one of the three groups.
4. Freeze the old new-charge authority at an exact time boundary.
5. Activate the replacement routes under the same locked transition.
6. Confirm the old and new systems cannot both charge the next period.
7. Monitor the first capped canary renewals, webhooks, entitlement settlement, refunds, and reports.
8. Retain the old credentials until every pinned historical operation is terminal; revoke only after the retirement preview is clear.

## CURRENT emergency backup Stripe exception

The normal product rule is studio-owned merchant accounts. CURRENT's standalone
backup Stripe account is a temporary, HQ-controlled incident exception, not a
replacement provider that a studio can select in its settings.

- Require both the global kill switch and the exact studio's HQ switch.
- The emergency switch overrides every studio-owned route only for new payment
  attempts. Already-created payments, refunds, webhooks, and reconciliations
  remain pinned to the account that owns them.
- Pause PRIMARY and provider-neutral automatic renewals before creating any
  retry or provider call. Never replay an overdue renewal on backup.
- A backup customer or saved card belongs only to the backup Stripe account.
  It cannot be relabeled or copied to the studio's replacement processor.
- Backup-funded packs and memberships are one-period purchases: packs do not
  auto-renew and memberships end at the paid period boundary. Tell the customer
  before purchase and collect fresh recurring authority on the permanent
  provider before enabling the next renewal.
- On failback, first stop new backup attempts, drain every pending or processing
  payment, keep historical backup credentials for refunds/webhooks, and place
  every backup-funded plan into a named reauthorization or manual-service queue.
- The platform must separately reconcile and settle backup receipts to the
  correct studio and currency; no automatic Connect transfer is implied.
