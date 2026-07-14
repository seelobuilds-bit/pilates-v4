# Ryft migration runbook

This runbook exercises and, after external certification, activates the Ryft-first payment infrastructure implemented on `codex/ryft-migration`. New studios start on Ryft. Existing studios keep their persisted provider until their Ryft account and complete route matrix pass activation checks. Stripe remains installed only for historical refunds, disputes, reconciliation, recurring agreements that have not been re-authorized in Ryft, and an HQ-controlled emergency fallback. The branch is test-ready, not evidence that live Ryft end-to-end processing has already passed.

## What is implemented

- Hosted Ryft Sub-Account provisioning, Portal links, verification sync, valid payout-method checks, and location/currency routing.
- Authenticated web card, wallet, and 3DS checkout for bookings, credits, packs, memberships, store orders, Vault plans, and Vault courses.
- Native Swift Ryft Drop-In for mobile bookings; the Expo client receives a provider-neutral handoff to the supported native surface.
- Customer-initiated recurring/unscheduled setup, auditable storage consent, initial-payment lineage, and merchant-initiated rebilling.
- Provider-pinned partial/full refunds, refund reconciliation, raw dispute/payout/transfer event retention, finance balances, and payout views.
- A signed durable webhook inbox, replay-safe projection, scheduled retry processing, Events API recovery, and captured-payment fulfillment when the browser or native app never returns.
- Capture-time store inventory reservation. If stock is unavailable after capture, deterministic rollback issues a full refund against the original Ryft payment rather than creating a paid unfulfillable order.
- Read-only activation readiness and remote Payment Session reconciliation commands.
- A production write lock and studio allow-list so production traffic cannot be enabled accidentally.

## Safety model

Every financial provider write is preceded by a local operation reservation containing provider, account scope, amount, currency, business object, and a deterministic fingerprint. An ambiguous Ryft write is reconciled; it is never blindly repeated or silently moved to Stripe. Confirmation, captured fulfillment, recovery, refunds, and renewals follow the immutable provider and account recorded on `Payment`; changing a studio back to Stripe does not re-route an already-created Ryft payment, and the reverse is also true for historical Stripe payments.

Public booking, store, and Vault payment-session creation and confirmation require an active authenticated client in the requested studio. The token identity, not a submitted email or client id, owns the payment. Provider confirmation rechecks the immutable payment, client, studio, amount, currency, account, and Payment Session before value is granted.

Ryft store checkout creates an order and payment without decrementing stock. Captured fulfillment locks the payment/order, atomically reserves inventory, and marks the order paid. If inventory or another deterministic business precondition is no longer available, the captured payment is rolled back through the provider-pinned full-refund path. Duplicate browser/webhook fulfillment converges on the same records.

Stripe customer and card tokens cannot be copied into Ryft by application code. Existing Stripe recurring agreements must either remain on Stripe or be replaced after the customer completes a new Ryft customer-initiated payment. A Ryft stored-credential lineage requires fresh active consent; revoking/deleting it is terminal for that lineage, and replaying the old captured payment cannot recreate consent. Public checkout does not silently repin an old saved card. Any vault-to-vault import requires separate written approval and coordinated PCI migration from both providers.

## 1. Configure a sandbox deployment

Set these server/client variables in the sandbox deployment:

```dotenv
RYFT_ENABLED=true
RYFT_ENVIRONMENT=sandbox
NEXT_PUBLIC_RYFT_ENVIRONMENT=sandbox
RYFT_SECRET_KEY=<sandbox secret key>
NEXT_PUBLIC_RYFT_PUBLIC_KEY=<sandbox public key>
RYFT_WEBHOOK_SECRET=<sandbox webhook secret>
RYFT_WEBHOOK_SECRET_PREVIOUS=
RYFT_REQUEST_TIMEOUT_MS=10000
RYFT_MAX_READ_RETRIES=3
RYFT_PRODUCTION_WRITES_ENABLED=false
PAYMENT_PROVIDER_DEFAULT=RYFT
STRIPE_EMERGENCY_FALLBACK_ENABLED=false
RYFT_STUDIO_IDS=<comma-separated sandbox pilot studio ids>
RYFT_STUDIO_SUBDOMAINS=<optional comma-separated pilot subdomains>
INTERNAL_REBILLING_ENABLED=false
INTERNAL_REBILLING_DISABLED_STUDIOS=reformed
MOBILE_JWT_SECRET=<dedicated mobile token signing secret>
```

Also configure `DATABASE_URL`, `DIRECT_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, `JWT_SECRET`, `CRON_SECRET`, and `AUTOMATION_WORKER_SECRET`. `NEXTAUTH_URL` must be the deployment's reachable HTTPS origin because captured native-payment recovery calls the existing idempotent mobile confirmation endpoint with a five-minute token signed by `MOBILE_JWT_SECRET` (or its configured fallback). Keep the existing Stripe webhook and secrets required to service historical Stripe objects. Keep both emergency Stripe master switches off during normal Ryft operation.

For native Apple Pay, set `RYFT_APPLE_PAY_MERCHANT_IDENTIFIER` only after the merchant identifier, payment-processing certificate, app entitlement, provisioning profile, Ryft account setup, and physical-device testing are complete. Card payments remain available when it is blank. These Apple assets and entitlements are external to this branch.

Do not set `RYFT_PRODUCTION_WRITES_ENABLED=true` in sandbox. Do not put the Ryft secret key in a `NEXT_PUBLIC_*` variable.

## 2. Apply the additive database foundation

Back up the target database, then run the checked-in idempotent SQL against the direct connection:

```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 \
  -f prisma/sql/add_provider_neutral_payment_foundation.sql
pnpm db:verify:sql-rls
```

The migration adds provider-neutral fields and tables; it does not remove or rewrite existing Stripe identifiers. Run `pnpm test:sql-rollout-coverage` before deployment. Deploy application code only after the SQL succeeds.

## 3. Configure Ryft webhooks and recovery

Create the account's single webhook endpoint in the Ryft Portal:

```text
https://<sandbox-host>/api/webhooks/ryft
```

Subscribe to all relevant Account, Person, Payout Method, Payment Session, Customer, Payment Method, Refund, Platform Fee, Transfer, Payout, and Dispute events. The endpoint validates the `Signature` header over the exact raw request body, persists the event before returning `200`, and processes it asynchronously.

The five-minute automation worker drains received/retryable inbox rows. The Ryft recovery cron also polls the Events API for recent events missed by webhook delivery. These routes require `CRON_SECRET` or `AUTOMATION_WORKER_SECRET`; do not expose those values to clients.

A captured `mobile_booking` event re-enters the owner-scoped mobile confirmation route using a short-lived signed token. This requires a reachable HTTPS `NEXTAUTH_URL` (or platform URL), a mobile JWT signing secret, and normal webhook retry processing. If recovery cannot verify ownership, fulfill the booking, or perform the required rollback, the inbox event must remain retryable and block cutover until reconciled.

Useful authenticated worker calls during sandbox diagnosis:

```bash
curl -X POST "https://<sandbox-host>/api/webhooks/ryft/process" \
  -H "x-automation-secret: $AUTOMATION_WORKER_SECRET" \
  -H "content-type: application/json" \
  -d '{"limit":50}'

curl -X POST "https://<sandbox-host>/api/webhooks/ryft/recover" \
  -H "x-automation-secret: $AUTOMATION_WORKER_SECRET" \
  -H "content-type: application/json" \
  -d '{"includePlatform":true,"eventLimit":50}'
```

Ryft expects a webhook acknowledgement within 1.5 seconds, so provider calls and fulfillment must stay out of the acknowledgement path.

## 4. Onboard a pilot studio

1. Open `/studio/payments` as the studio owner, or use the equivalent HQ studio controls.
2. Create a hosted Sub-Account for the studio/default currency. Create at most one location-specific account per location where different legal/currency routing is required.
3. Follow the temporary Ryft Portal link and complete business/person verification.
4. Add a payout method whose status is `Valid` and whose currency matches the local routing currency.
5. Return to Current. The page automatically checks the account again; use **Check status** if Ryft is still reviewing it. The account must show payments ready, payouts ready, and business details submitted.
6. Confirm exactly one ready **Any location** default account. Add at most one route per location for each different currency or payout destination. A location with an explicit assignment fails closed if that account is restricted or uses the wrong currency.
7. Select **Turn on Ryft for new payments** only after the page has no blockers. Activation rechecks configuration, all assigned routes, webhooks, ambiguous operations, and stale payments before changing the studio.

Changing a routing currency disables payout/onboarding readiness until the account is synchronized against a valid payout method again.

## 5. Run automated verification

```bash
pnpm typecheck
pnpm test:ryft
pnpm test:sql-rollout-coverage
pnpm test:stripe:backup-processor
pnpm test:stripe:card-on-file
pnpm test:stripe:refund-ledger
pnpm test:stripe:refund-service
pnpm test:membership:rebilling
pnpm test:multi-stripe-routing
pnpm test:mobile:payment-confirmation-safety
pnpm test:mobile-schedule-credit-booking
pnpm test:ios-native-workflow
pnpm build
```

Native package verification:

```bash
cd ios-swift/CurrentNativeFoundation
swift package resolve
swift test
```

Run the read-only studio gate after deployment:

```bash
pnpm ryft:readiness -- --studio=<studio-id-or-subdomain>
```

`ready for activation: yes` is necessary but does not replace the live sandbox matrix. Passing repository tests proves local contracts and invariants only; it does not prove that Ryft accepted a real charge, delivered a signed webhook, or completed a refund.

## 6. Complete the live sandbox matrix

For every successful charge, verify the Ryft Portal object, local `Payment`, `PaymentOperation`, webhook event, fulfillment object, account scope, amount, and currency agree.

| Area | Required cases |
| --- | --- |
| Card | success, decline, insufficient funds, invalid CVC, expired card, double submit |
| 3DS | frictionless, challenge success, failure, abandonment, return/deep link |
| Wallets | Apple Pay/Google Pay success, cancel, and unsupported browser/device |
| Booking | single, multi-seat, credits plus cash, intro, pack, membership, waitlist claim |
| Recurring | initial consent, first MIT, duplicate worker, retryable/hard decline, cancel-at-period-end |
| Commerce | authenticated owner, no pre-capture stock decrement, capture-time reservation, concurrent last-item purchase, automatic full refund when stock/entitlement is unavailable, Vault plan/course, browser closed after capture |
| Stored credential | new customer-initiated consent, recurring/manual authorized use, revoked lineage cannot be replayed, deleted/expired method, no Stripe-token reuse |
| Refund | full, partial, concurrent duplicate, externally-created provider refund, historical Stripe refund |
| Routing | default/location account, GBP/EUR separation, onboarding incomplete, payout method invalid |
| Webhook | valid/invalid signature, duplicate, out-of-order, poison event, retry, Events API recovery |
| Native | card, cancel, failure, 3DS, app termination after capture, webhook-driven recovery/rollback, Apple Pay on a correctly entitled physical iPhone |

Ryft Tap to Pay is intentionally unavailable: enabling it requires Ryft-supported/certified terminal infrastructure and cannot safely fall back to an online card-on-file charge.

## 7. Reconcile before and after activation

Run remote read-only reconciliation at least daily during the pilot:

```bash
pnpm ryft:reconcile -- --studio=<studio> --hours=168 --limit=500
```

Any drift, dead-letter event, stale processing payment, retryable webhook, or ambiguous operation blocks cutover. Inspect and reconcile the existing provider object before allowing another customer attempt.

## 8. Enable rebilling

Keep `INTERNAL_REBILLING_ENABLED=false` until Ryft has approved/certified the application's `Recurring` and `Unscheduled` usage, an initial Ryft recurring payment has been captured, its reusable method and active consent are present, duplicate-worker tests pass, and the automation schedule is monitored. This includes confirming whether the charged native iOS Drop-In `.setupCard` flow is approved for the intended stored-credential use. Then enable it only for the pilot environment while retaining `INTERNAL_REBILLING_DISABLED_STUDIOS` exclusions.

Current externally schedules Ryft recurring Payment Sessions. Each subsequent MIT includes the original Payment Session, Ryft customer, stored payment method, account scope, rebilling interval, and deterministic period/attempt operation key.

## 9. Staged production cutover

Production requires new production keys, webhook secret, account onboarding, payout setup, Apple Pay assets/domains, and the entire test matrix. Set:

```dotenv
RYFT_ENVIRONMENT=production
NEXT_PUBLIC_RYFT_ENVIRONMENT=production
RYFT_PRODUCTION_WRITES_ENABLED=false
```

Use these phases; do not combine them into a single global switch:

1. Deploy the additive database/code foundation with Ryft disabled and Stripe unchanged.
2. Complete the real sandbox matrix and all external certification gates.
3. Deploy production keys and webhooks with `RYFT_PRODUCTION_WRITES_ENABLED=false`; run only read-only account, payout, routing, and readiness checks.
4. After explicit production change approval, set `RYFT_PRODUCTION_WRITES_ENABLED=true`, allow-list one UK/GBP pilot studio, and enable only new one-off payments.
5. Add an Ireland/EUR pilot after its separate account, payout currency, and reconciliation checks pass. Expand one studio/payment type at a time.
6. Migrate a recurring agreement only after that customer has completed a new Ryft customer-initiated payment and active consent has been recorded.
7. Stop new Stripe creation only after the Ryft pilot is reconciled and stable; retain Stripe for its historical tail.

Monitor payments, webhook retries/dead letters, fulfillment rollback refunds, stale operations, disputes, balances, payouts, and reconciliation continuously during every phase.

Do not remove Stripe keys, webhook handlers, database columns, or code while any Stripe payment can still be refunded/disputed or any Stripe recurring agreement remains active.

## Rollback

1. An HQ administrator records a reason and enables the emergency Stripe control for the studio. Both emergency master switches and the standalone Stripe account must already be verified. Studio owners cannot switch new traffic to Stripe themselves.
2. Do not send an in-flight, processing, or ambiguous Ryft operation to Stripe. Reconcile it first.
3. Keep Ryft webhooks, workers, captured browser/native fulfillment, recovery, refunds, and reconciliation online for already-created Ryft payments. Their immutable `Payment.provider` remains `RYFT` after the studio switch.
4. Keep provider-pinned recurring agreements and refunds on their original provider.
5. To return, HQ disables emergency Stripe. The application must pass the complete Ryft activation gate before it moves new traffic back to Ryft.
6. A new provider attempt is allowed only as a new customer-authorized operation after the earlier operation has a definitive terminal state.

## External gates before production writes

- Supply real Ryft sandbox credentials and webhook secret, then capture provider-side evidence for charge, 3DS, signed webhook delivery, browser/native disappearance recovery, fulfillment, rollback refund, reconciliation, Sub-Account onboarding, and GBP/EUR payout routing. This has not been established by local tests alone.
- Obtain Ryft approval/certification for the exact `Recurring` and `Unscheduled` stored-credential flows, lineage fields, retry semantics, and charged native `.setupCard` behavior before enabling rebilling.
- Complete Apple Pay merchant identifier approval, certificate installation, app entitlement, provisioning profile, Ryft configuration, and entitled physical-device tests before exposing Apple Pay. Leave `RYFT_APPLE_PAY_MERCHANT_IDENTIFIER` unset until then.
- Confirm production merchant eligibility, supported currencies/card brands, payout/reserve terms, dispute ownership, fraud controls, API write-idempotency behavior, limits, incident contacts, and support SLAs with Ryft.
- Obtain written Stripe and Ryft PCI approval before any vault-to-vault credential import. Otherwise require a new Ryft customer-initiated payment and consent for every migrated stored-credential lineage.

## Official references

- [Ryft API and authentication](https://developer.ryftpay.com/documentation/api/reference/openapi)
- [Webhooks, signature verification, and retry policy](https://developer.ryftpay.com/documentation/get_started/webhooks)
- [Recurring payments](https://developer.ryftpay.com/documentation/get_started/initiate_payments/recurring)
- [Unscheduled payments](https://developer.ryftpay.com/documentation/get_started/initiate_payments/unscheduled)
- [Stored payment methods and consent](https://developer.ryftpay.com/documentation/overview/core_concepts/stored_payment_methods)
- [Refunds](https://developer.ryftpay.com/documentation/get_started/manage_payments/refund)
- [Hosted Sub-Account onboarding](https://developer.ryftpay.com/documentation/get_started/onboarding)
- [Sub-Account payouts](https://developer.ryftpay.com/documentation/get_started/onboarding/payouts)
