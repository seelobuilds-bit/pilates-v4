# Backup Stripe Processor Runbook

## Purpose

The backup processor is a standalone Stripe account used for short payment incidents. It does not use Stripe Connect or send automatic transfers to studios. It is disabled by default and only routes new payment attempts for studios explicitly enabled by HQ.

The primary and backup processors are separate Stripe resource namespaces. A payment, customer, saved card, refund, or membership mandate created on one processor cannot be silently moved to the other.

## Configuration

Keep the existing primary variables unchanged:

- `STRIPE_SECRET_KEY`
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`
- `STRIPE_WEBHOOK_SECRET`

Configure the backup variables before an incident, while leaving it disabled:

- `STRIPE_BACKUP_ENABLED=false`
- `STRIPE_BACKUP_ACCOUNT_ID=acct_...`
- `STRIPE_BACKUP_SECRET_KEY=sk_...`
- `STRIPE_BACKUP_PUBLISHABLE_KEY=pk_...`
- `STRIPE_BACKUP_WEBHOOK_SECRET=whsec_...`

`STRIPE_BACKUP_ACCOUNT_ID` is the standalone account that owns backup customers and payments. `STRIPE_BACKUP_ENABLED` is the global emergency kill switch. After the credentials are deployed and verified, set the global switch to `true` once; HQ then controls each studio with the **Emergency backup Stripe** switch on its studio page.

The switch fails closed:

- `STRIPE_BACKUP_ENABLED` must be exactly `true`.
- `Studio.backupStripeEnabled` must be explicitly enabled by an HQ administrator.
- Account id, secret key, publishable key, and webhook secret must all be valid and use a consistent Stripe mode.
- Before the first backup charge on each application instance, the server asks Stripe which account owns the secret key and confirms that its id matches `STRIPE_BACKUP_ACCOUNT_ID` and that charges are enabled.
- If an HQ-enabled backup route is incomplete, checkout is blocked instead of falling back to primary.

## One-time preparation

1. Obtain written confirmation from Stripe that the standalone account may process these studios' payments. Do not activate it merely to route around a restriction on another account.
2. Enable every presentment currency needed by the affected studios. Reformed currently needs GBP and EUR; the same backup account processes both currencies.
3. Add a Stripe webhook endpoint for the existing application URL:

   `https://<production-host>/api/webhooks/stripe`

4. Subscribe it to the same required payment, checkout, refund, account, subscription, and invoice events as the primary endpoint. Refund reconciliation specifically requires `refund.created`, `refund.updated`, `refund.failed`, and `charge.refunded` on both endpoints.
5. Store that endpoint's signing secret as `STRIPE_BACKUP_WEBHOOK_SECRET`. The shared route verifies the primary secret first and then the backup secret. Successful backup-secret verification selects `BACKUP` and synthesizes the standalone account scope because direct-account webhook events have no Connect `event.account` value.
6. Apply `prisma/sql/add_backup_stripe_processor.sql`, then `prisma/sql/add_studio_backup_stripe_toggle.sql`, before deploying code that writes `stripeProcessor` or reads the HQ toggle. Apply `prisma/sql/add_payment_refund_ledger.sql` before deploying the durable cancellation/refund flow. These migrations use a five-second lock timeout. The processor migration creates no processor-only indexes and adds its checks as `NOT VALID`; a busy database fails quickly instead of waiting behind payment traffic. Re-run an idempotent migration in a quieter window if it times out.
7. After the migrations are present, validate the processor checks in a quiet maintenance window. Validation may scan the affected tables, so it is deliberately separate from the rollout transaction:

   ```sql
   BEGIN;
   SET LOCAL lock_timeout = '5s';
   ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_stripeProcessor_check";
   ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_backupSettlement_fields_check";
   ALTER TABLE "ClientStripeCustomer" VALIDATE CONSTRAINT "ClientStripeCustomer_stripeProcessor_check";
   ALTER TABLE "ClientBookingPlan" VALIDATE CONSTRAINT "ClientBookingPlan_stripeProcessor_check";
   ALTER TABLE "VaultSubscriber" VALIDATE CONSTRAINT "VaultSubscriber_stripeProcessor_check";
   COMMIT;
   ```

8. Run:

   ```sh
   pnpm test:stripe:backup-processor
   pnpm test:stripe:refund-ledger
   pnpm test:stripe:refund-service
   pnpm test:multi-stripe-routing
   pnpm test:stripe:card-on-file
   pnpm test:membership:rebilling
   pnpm test:sql-rollout-coverage
   pnpm typecheck
   ```

9. Keep `STRIPE_BACKUP_ENABLED=false` after preparation.

## Incident activation

1. Determine which studios genuinely need backup routing. Do not enable unaffected studios. Record the incident owner, second approver, approved studio ids, currencies, and activation time in the incident record.
2. Check Stripe for unresolved or processing primary PaymentIntents. Never replay an uncertain primary attempt on backup; the customer may otherwise be charged twice.
3. If the global master is not already armed, set `STRIPE_BACKUP_ENABLED=true` and deploy that environment change.
4. In HQ, open **Studios**, select the studio, and turn on **Emergency backup Stripe**. The server verifies the configured account and `charges_enabled` before saving the switch. Repeat only for the studios approved for the incident.
5. Keep affected studios in `INTERNAL_REBILLING_DISABLED_STUDIOS`. Existing
   PRIMARY and provider-neutral plans stay pinned to their original authority
   and pause before a claim or provider call. A card collected by backup Stripe
   is backup-account-specific, but the emergency plan policy still does not
   schedule unattended renewal.
6. Run one low-value GBP checkout and one low-value EUR checkout. Verify for each:

   - the PaymentIntent exists in the standalone Stripe account;
   - the database `Payment.stripeProcessor` is `BACKUP`;
   - `Payment.stripeConnectedAccountId` contains `STRIPE_BACKUP_ACCOUNT_ID` as the owning account scope;
   - the saved `Payment.currency` matches the checkout currency;
   - the webhook moves the payment to the expected final state;
   - no Connect destination or transfer was created.

7. Monitor payment failures, duplicate PaymentIntents, webhook errors, refunds, and the count of new backup payments throughout the incident.

The following read-only query is the starting point for reconciliation. It lists individual, not-yet-settled backup records across every incident so an older unsent payment cannot be hidden by an incident date filter. `amount` is stored in Stripe minor units and must be interpreted using the currency's minor-unit rules:

```sql
SELECT
  "id" AS "paymentId",
  "studioId",
  "stripePaymentIntentId",
  "stripeChargeId",
  "currency",
  "amount" AS "grossAmountMinor",
  "status",
  "createdAt"
FROM "Payment"
WHERE "stripeProcessor" = 'BACKUP'
  AND "backupSettlementBatchReference" IS NULL
ORDER BY "studioId", "currency", "createdAt", "id";
```

## Behaviour during backup mode

- Only newly created attempts use backup. Historical payments remain pinned to their original processor.
- Backup customers and cards are account-scoped. A client without a backup card must enter card details again.
- Backup-funded packs are non-renewing and backup-funded memberships end at
  the paid period boundary. They must be re-authorised on the permanent
  studio-owned processor before another period can charge.
- GBP and EUR use the same standalone account while preserving the selected location or offer currency.
- Confirmation, refund, webhook, and card-on-file operations use the processor and owning account stored on the payment or plan, not the studio's current switch.
- Backup API calls omit the Connect `stripeAccount` header. The standalone account id is still persisted as the resource-owner scope.
- Refunds for primary payments continue through primary. Refunds for backup payments continue through backup even after new checkout routing returns to primary.
- Immediate server-side charges and automatic refunds use a Payment/booking-scoped Stripe idempotency key. If an operator sees a timeout, they must still search the backup account for that `paymentId` metadata before starting a new application payment; a new request creates a new idempotency scope.

## Manual studio settlement

Stripe does not transfer backup receipts to connected studio accounts. Reconcile and pay each studio separately by currency:

1. Complete the failback drain below before preparing the final incident settlement. Never settle while a backup Checkout Session or PaymentIntent can still complete.
2. Export successful backup charges and their Stripe balance transactions through the drain cutoff.
3. Join them one-to-one to application payments by PaymentIntent id, studio id, and currency. Every candidate must have an individual `Payment.id` and must still have `backupSettlementBatchReference IS NULL`.
4. Exclude failed, pending, processing, fully refunded, disputed, unreconciled, or already-settled payments. Account for partial refunds and actual Stripe fees from balance transactions.
5. Prepare one batch per studio and currency. Reserve the external bank-transfer reference as the batch reference and record the payment ids, gross amount, refunds, fees, and per-payment studio-paid amount in minor units.
6. Have a second person compare the batch with Stripe, the outstanding-payment query, and all earlier settlement batches before approving the bank transfer.
7. After the bank transfer is accepted, use the external transfer reference and approver identity to mark the exact payment rows. Compare the returned rows and total paid minor amount with the approved batch. A conflicting prior batch must stop the operation.

Do not calculate transfers from `Payment.netAmount` or `Payment.refundedAmount` alone; legacy rows do not provide a sufficiently reliable settlement ledger.

The following example is idempotent for the same batch reference, per-payment amounts, and approver. Replace every placeholder. It preserves the original settlement timestamp on a retry and raises an exception, rolling back the transaction, if even one input payment is missing, belongs to another processor, or has already been assigned conflicting settlement evidence:

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE "backup_settlement_batch_input" (
  "paymentId" TEXT PRIMARY KEY,
  "paidAmountMinor" INTEGER NOT NULL CHECK ("paidAmountMinor" >= 0)
) ON COMMIT DROP;

INSERT INTO "backup_settlement_batch_input" ("paymentId", "paidAmountMinor")
VALUES
  ('replace_payment_id_1', 1234),
  ('replace_payment_id_2', 5678);

DO $$
DECLARE
  expected_count INTEGER;
  marked_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO expected_count FROM "backup_settlement_batch_input";

  UPDATE "Payment" AS payment
  SET
    "backupSettlementBatchReference" = 'replace_external_transfer_reference',
    "backupSettledAt" = COALESCE(payment."backupSettledAt", CURRENT_TIMESTAMP),
    "backupSettlementPaidAmountMinor" = input."paidAmountMinor",
    "backupSettlementApprovedBy" = 'replace_approver_user_or_email'
  FROM "backup_settlement_batch_input" AS input
  WHERE payment."id" = input."paymentId"
    AND payment."stripeProcessor" = 'BACKUP'
    AND payment."stripePaymentIntentId" IS NOT NULL
    AND payment."status" IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
    AND (
      payment."backupSettlementBatchReference" IS NULL
      OR (
        payment."backupSettlementBatchReference" = 'replace_external_transfer_reference'
        AND payment."backupSettlementPaidAmountMinor" IS NOT DISTINCT FROM input."paidAmountMinor"
        AND payment."backupSettlementApprovedBy" = 'replace_approver_user_or_email'
      )
    );

  GET DIAGNOSTICS marked_count = ROW_COUNT;
  IF marked_count <> expected_count THEN
    RAISE EXCEPTION 'Settlement conflict: expected % rows, safely matched %', expected_count, marked_count;
  END IF;
END $$;

SELECT
  payment."id" AS "paymentId",
  payment."studioId",
  payment."currency",
  payment."backupSettlementBatchReference",
  payment."backupSettledAt",
  payment."backupSettlementPaidAmountMinor",
  payment."backupSettlementApprovedBy"
FROM "Payment" AS payment
JOIN "backup_settlement_batch_input" AS input ON input."paymentId" = payment."id"
ORDER BY payment."id";

COMMIT;
```

Retain the Stripe exports, bank confirmation, reviewer evidence, SQL output, and incident approval together. Refunds or disputes arriving after settlement require a documented adjustment batch; never rewrite or clear the original batch markers.

## Deactivation and recovery

1. Confirm primary Stripe can create and confirm a new test payment in every required currency and connected account.
2. In HQ, turn off **Emergency backup Stripe** for each recovered studio and record the successful change time as the drain cutoff. This stops new attempts from choosing backup but does not invalidate a Checkout URL or client secret that was already issued. Active backup memberships become `ending` without changing their paid credits or current interval; other backup plans keep their exact review state while auto-renew and `nextChargeAt` are cleared.
3. When no studio needs the fallback, set `STRIPE_BACKUP_ENABLED=false` and redeploy as a global disarm. Do not wait for that redeploy before disabling the affected studios in HQ.
4. Start a drain inventory with this query and keep its individual payment ids in the incident record:

   ```sql
   SELECT
     "id" AS "paymentId",
     "studioId",
     "stripePaymentIntentId",
     "stripeCheckoutSessionId",
     "currency",
     "amount" AS "amountMinor",
     "status",
     "createdAt",
     "updatedAt"
   FROM "Payment"
   WHERE "stripeProcessor" = 'BACKUP'
     AND "status" IN ('PENDING', 'PROCESSING')
   ORDER BY "createdAt", "id";
   ```

5. In the backup Stripe account, match every row to its PaymentIntent and any Checkout Session. Expire every open Checkout Session. Cancel only PaymentIntents that Stripe reports as safely cancelable and that have not succeeded; never replay, cancel, or replace an uncertain or processing attempt merely to accelerate failback.
6. Wait for processing attempts to reach a terminal Stripe state and for their webhook deliveries to succeed. Direct PaymentIntents have no automatic checkout expiry, so explicitly resolve every one. Re-run the drain query until it returns zero rows, then check Stripe for successful charges created after the drain cutoff and reconcile those late completions back into `Payment`.
7. Confirm the backup webhook endpoint has no pending or failed deliveries for the incident window. Keep the endpoint enabled for later refunds, disputes, and delayed events.
8. Find every `ClientBookingPlan` and `VaultSubscriber` pinned to `BACKUP`. Those mandates cannot be changed to `PRIMARY`; arrange a new primary payment method before their next renewal, or service them manually outside the automatic rebilling worker with Stripe's approval.
9. Only after steps 4–8 are complete, prepare and mark manual studio settlements using the procedure above. Retain the reconciliation, transfer, approval, and drain evidence.
10. Re-enable internal membership rebilling for a studio only after its pinned primary plans can charge safely and the backup-created plans have an explicit recovery owner.

Do not remove the backup keys, account id, or webhook secret during ordinary failback. Historical backup confirmations, asynchronous webhooks, refunds, and disputes still require them.

### Single-backup credential limitation

`BACKUP` currently resolves to the single account and credential set in the current environment. Rotating a secret key within that same Stripe account is safe only through a full application redeploy, while retaining the same account id and webhook continuity. Replacing `STRIPE_BACKUP_ACCOUNT_ID`, moving to a different backup account, or discarding the old webhook secret will make historical resources inaccessible to the current runtime because their stored account scope no longer matches.

Do not replace the backup account as an incident shortcut. If the backup account itself is compromised, restricted, or must be retired, stop new backup routing and escalate to a versioned credential/account migration that preserves the old account solely for authorized historical refunds, disputes, and webhook processing. That multi-account history is not implemented by this fallback.

Disabling the backup is the rollback. The additive database columns should remain; do not drop or rewrite historical processor pins.
