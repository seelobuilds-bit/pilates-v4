# Ryft payment-platform implementation plan

## Outcome

The migration branch implements a testable Ryft-first path for studios and locations while retaining Stripe for historical obligations and HQ-controlled emergency failover. New studios default to Ryft; existing studios activate only after their verified route matrix and operational health pass the cutover gate. Every provider object is permanently scoped by provider and merchant account. A timeout, retry, webhook replay, or provider switch must never create a second charge or route a refund to the wrong account. The implementation is not production-certified until the external gates at the end of this document have been completed with real Ryft credentials.

## Delivery principles

1. Add Ryft alongside Stripe before disabling any Stripe creation path.
2. Keep booking, entitlement, credit, membership, inventory, and dunning rules inside Current.
3. Treat provider callbacks as asynchronous evidence, not as the only business record.
4. Persist provider, merchant account, operation key, amount, currency, and local business reference before a remote write.
5. Never retry an ambiguous write against a different provider.
6. Keep Stripe credentials, webhooks, refunds, and legacy subscription handling until all historical liability windows have closed.

## Phase 1: foundation

- Add provider-neutral accounts, customers, payment-method references, operations, webhook inbox events, and stored-credential consent records.
- Add generic provider identifiers to existing Payment and PaymentRefund rows without removing Stripe identifiers.
- Add Ryft sandbox/production configuration, explicit feature gates, typed API errors, request timeouts, and rate-limit handling.
- Add operation reservations and request fingerprints for payment creation, recurring attempts, refunds, captures, transfers, and payouts.

Acceptance criteria:

- Unknown providers fail closed.
- The same provider operation key cannot be reserved with different financial inputs.
- Provider object identifiers are unique within provider and account scope.
- Existing Stripe rows and queries continue to work without backfill.

## Phase 2: marketplace accounts

- Create hosted Ryft Sub-Accounts and temporary onboarding/Portal links.
- Persist verification, charge, payout, country, currency, and location routing state.
- Map each Current location onto at most one explicit PaymentAccount and keep currency on that route.
- Process account, person, payout-method, and payout events.

Acceptance criteria:

- A studio cannot charge until its selected account is enabled.
- A GBP location cannot accidentally use an EUR or unrelated studio account.
- Account links require authenticated studio/HQ ownership and are short-lived.

## Phase 3: customer payments

- Create/reuse a provider customer within the selected account scope.
- Create Ryft Payment Sessions for bookings, credits, memberships, packs, Vault purchases, store orders, manual charges, and native/mobile bookings.
- Replace Stripe-only client contracts with a discriminated provider payload.
- Require an active, authenticated studio client to start and confirm public booking, store, and Vault checkouts; never select a payer by an untrusted email address.
- Use the Ryft React SDK for card, wallet, and 3DS collection. Do not silently reuse a previous provider credential in public checkout when fresh customer authorization is required.
- Use the Ryft iOS Drop-In SDK for native bookings.
- Verify amount, currency, studio, client, account, and local payment identity server-side before granting value.
- Persist the chosen provider on `Payment` and use that immutable origin for confirmation, fulfillment, refund, and recovery even if the studio changes provider while the payment is in flight.

Acceptance criteria:

- Client success cannot grant value before server-side provider verification.
- A checkout cannot be created or confirmed for another client by changing an email, client id, payment id, or Payment Session id.
- Duplicate confirmation is idempotent.
- Store checkout does not reserve inventory when a Ryft Payment Session is created. Stock is atomically reserved at captured-payment fulfillment; if stock is no longer available, the captured payment is rolled back with a full provider-pinned refund instead of leaving a paid, unfulfillable order.
- Failed or abandoned sessions do not consume bookings, credits, or inventory permanently.
- A successful wallet/card result and the captured webhook converge on the same Payment row.
- If the native app disappears after capture, webhook projection can re-enter the idempotent mobile confirmation flow using a short-lived token; failure remains retryable in the durable webhook inbox.

## Phase 4: cards and recurring payments

- Record the initial customer-initiated Payment Session and stored-method consent.
- Use Ryft `Recurring` sessions for membership/pack series and `Unscheduled` sessions for consented ad-hoc saved-card charges.
- Persist previous-payment lineage and current payment number for merchant-initiated attempts.
- Preserve Current's scheduling, retry, cancellation-at-period-end, credit, and entitlement semantics.
- Provide provider-neutral method references and revocation/default state without treating a Stripe token as a Ryft credential.
- Require a fresh Ryft customer-initiated payment and new stored-credential consent before creating a Ryft lineage. A revoked/deleted lineage cannot be recreated by replaying its old captured payment; public checkout does not offer a shortcut that silently repins an old card.

Acceptance criteria:

- No merchant-initiated payment is attempted without active consent and initial-payment lineage.
- Existing Stripe cards and recurring agreements remain on Stripe until the customer completes the required Ryft re-consent flow, unless Ryft and Stripe separately approve a PCI vault-to-vault migration.
- Each billing period has one deterministic operation key.
- Retry workers reconcile ambiguous attempts before creating another session.
- Legacy Stripe plans remain pinned to Stripe until explicitly migrated.

## Phase 5: refunds, disputes, payouts, and reconciliation

- Route every refund to the original provider and merchant account.
- Support partial/full refunds and provider-fee treatment.
- Ingest dispute, balance, platform-fee, payout, and payout-failure events.
- Build reconciliation jobs comparing local operations, Payment Sessions, events, and balance transactions.
- Run `/api/cron/ryft-recovery` every ten minutes to ingest the newest bounded Events API window for a rotating account page; drain and retry the durable inbox from `/api/internal/automations/run` every five minutes so `after()` is only an optimisation.
- Retain provider-neutral reporting labels while preserving raw legacy references.

Acceptance criteria:

- The sum of completed refunds cannot exceed the captured amount.
- Webhook duplicates and out-of-order transitions are harmless.
- Missing webhook delivery is recovered through event/payment polling.
- Captured browser and native payments can be fulfilled without depending on the customer returning to the success page.
- Finance reports can explain gross, provider fee, platform fee, refunds, disputes, net, and payout state.

## Phase 6: rollout, cutover, and rollback

- **Foundation:** deploy the additive SQL and provider-neutral code with Ryft disabled; keep Stripe unchanged.
- **Sandbox:** configure real sandbox keys and signed webhooks, onboard sandbox Sub-Accounts, and run the complete live matrix including provider-visible charge, capture, webhook, fulfillment, failure, and refund evidence.
- **Pilot:** enable the Ryft allow-list for one UK/GBP studio, then one Ireland/EUR studio only after account, payout method, routing, reconciliation, and operational readiness pass.
- **Expansion:** enable new one-off checkout traffic before recurring migration. Expand one studio/payment type at a time while monitoring inbox retries, stale operations, refunds, disputes, balances, and payouts.
- **Recurring migration:** keep each existing Stripe agreement pinned to Stripe until its customer completes a new Ryft customer-initiated setup/payment and active consent is recorded. Import cards only through an approved PCI vault-to-vault process.
- **Production activation:** deploy production configuration with `RYFT_PRODUCTION_WRITES_ENABLED=false`. Enable the production write lock only after an explicit change approval and successful production readiness review.
- **Historical tail:** stop new Stripe creation only after reconciliation; retain Stripe keys, webhooks, refunds, disputes, and recurring handling for as long as historical obligations remain.

Rollback:

- Have HQ record an incident reason and enable the verified standalone emergency Stripe route for the affected studio. Studio owners cannot perform this provider switch.
- Do not move an in-flight/ambiguous operation to Stripe.
- Continue confirming, fulfilling, recovering, and refunding an already-created payment using its immutable `Payment.provider` and account scope, regardless of the studio's newly selected provider.
- Reconcile the original operation first; only a distinct, new user-authorised attempt may use another provider after the original is terminal.
- Existing provider-pinned refunds and renewals continue on their original provider.
- Returning new traffic to Ryft must pass the same full activation gate again.

## Verification matrix

- Standard card: approved, declined, insufficient funds, invalid CVC, expired card.
- 3DS: frictionless, challenge success, challenge failure, abandonment, return/deep link.
- Wallets: Apple Pay and Google Pay availability, success, cancellation, unsupported browser/device.
- Stored methods: opt-in, list, default, replace, delete, expired card, re-consent.
- Recurring: initial CIT, subsequent MIT, retryable decline, hard decline, duplicate worker invocation, ambiguous timeout.
- Marketplace: correct studio/location/account, onboarding incomplete, charges disabled, payout disabled, GBP/EUR separation.
- Refunds: full, partial, concurrent, duplicate, external provider refund, fee refund, historical Stripe refund.
- Webhooks: valid/invalid signatures, replay, out-of-order delivery, delayed delivery, worker retry, poison event.
- Store/Vault: authenticated ownership, capture-time inventory reservation, concurrent last-item purchase, automatic full rollback refund when fulfillment is impossible, shipping state, and paid entitlement only after capture.
- Native/mobile: Ryft Drop-In success/failure/cancel/3DS, provider-neutral confirmation, app disappearance after capture, webhook-driven recovery, and recovery failure/retry.
- Reconciliation: missing webhook, unmatched provider object, amount/currency mismatch, payout failure, dispute lifecycle.

## External production gates

The checked-in automated tests do not constitute a live provider certification. Production cutover remains blocked by all of the following:

- Real Ryft sandbox credentials and webhook secret must be supplied, and the full charge/capture/3DS/webhook/fulfillment/refund/reconciliation matrix must pass against Ryft-hosted objects. No repository-only test can prove this.
- Ryft must approve and certify the required `Recurring` and `Unscheduled` stored-credential flows, including initial-payment lineage, MIT indicators, retry behavior, and any charged iOS Drop-In `.setupCard` flow.
- Apple Pay requires an approved merchant identifier, payment-processing certificate, app entitlement, provisioning profile, Ryft account configuration, and device testing. The implementation must keep Apple Pay disabled until those assets are installed; they cannot be created by application code.
- Ryft must confirm merchant eligibility for the UK/Ireland legal entities and GBP/EUR settlement, payout/reserve terms, dispute liability, fraud tooling, supported card brands, production API/idempotency behavior, and support/incident SLAs.
- Any Stripe-to-Ryft vault import requires written PCI migration approval and verified consent/lineage mapping from both providers. Without it, customers must complete a new Ryft customer-initiated payment and consent.
