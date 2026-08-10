# Certification checklist

Certify each provider account, location, currency, environment, and required payment purpose separately.

## Account and credential

- Confirm exact merchant/profile/location ownership.
- Reject mismatched, expired, or revoked credentials.
- Confirm secrets never appear in browser responses, page source, logs, screenshots, or evidence.
- Verify the exact webhook account/application, not only the signing secret.

## On-session checkout

- Complete ordinary card success, cancellation, decline, SCA/3DS, delayed result, browser-close recovery, repeated return, and repeated webhook.
- Rapidly switch class, pack, and membership before confirmation; require the server quote and UI to lock the exact final amount and option.
- Confirm one successful payment creates one booking/entitlement.

## Credits, packs, and memberships

- Grant the exact pack credits once.
- Do not grant on pending, failed, canceled, unknown, or mismatched payment.
- Confirm refund entitlement rules affect only unused/refunded value and stop unsafe partial membership/pack refunds for manual review.
- Complete saved-method setup, replacement, one exact off-session renewal, soft/hard decline behavior, customer-action behavior, cancellation, and no bulk catch-up.
- For a real sandbox renewal certification, make only the disposable test membership due and invoke the authenticated automation worker with its exact `membershipPlanId`. The exact-plan path runs no ordinary automations, legacy membership lane, pack lane, or Vault lane and permits at most one provider call. Never use the broad recurring cron to certify one customer.
- Before the exact renewal, prove the plan, active agreement, reusable method, mandate, sandbox account, original future charge date, and absence of prior attempts. Afterward prove one successful attempt, one PaymentOperation with one provider write, one payment, one credit grant/ledger entry, and one cadence advance.

## Refund and recovery

- Test full and safe partial refund, webhook-before-response, duplicate request, timeout after possible provider write, and canonical exact refund lookup.
- Never resolve uncertainty by sending another refund or matching only amount/date.
- Test the studio-owner refund control through CURRENT, not only a direct provider API probe. It must use the payment's original pinned account and must finalize the exact linked booking or entitlement only after provider confirmation.

## Routing, reporting, and concurrency

- Confirm each location/currency reaches the intended studio-owned account for all three purposes.
- Confirm route changes require no app release and affect only new work.
- Keep in-flight payments/refunds pinned to the old account.
- Confirm report totals and dates agree with provider evidence.
- Run simultaneous browser-return and worker tests; settle and charge once.
- Inspect provider webhook delivery duration/status as well as eventual success. A timeout followed by a retry remains a failed certification case until the original delivery path is fast and repeat-tested.
- Keep provider acknowledgement and durable processing separate. The webhook request may verify, store, and acknowledge; it must not start a database-heavy worker in `after()`, a detached promise, or another request-time background path.
- Confirm provider-call and maximum-amount caps stop runaway tests.

## Completion evidence

Record a sanitized matrix of passed, failed, approval-pending, production-test-required, and manual-review items. A route becomes active only when its required capabilities and webhook are verified.
