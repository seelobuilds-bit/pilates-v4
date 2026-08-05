# Provider payment validation and safe rollout

This is a plain-English validation checklist for the provider-agnostic payment
layer. It describes what the branch is designed to do and the evidence required
before production use. It is not a claim that any provider has passed live
certification or that a production migration has been run.

## No-database checkpoint — 2026-08-04

The studio owner paused all database access for this phase of the work. From
that pause onward, no database was contacted: no schema was applied or
compared, no live backlog was read, and no payment, subscription, credit,
booking or provider-account row was created, changed or deleted. In particular,
the existing 60-plus subscriptions were not charged or changed.

Validation under this boundary is deliberately limited to code review,
code-derived/static and unit tests, TypeScript checks, lint, a compile-only web
build, mobile checks and native Swift tests. That evidence can find contract,
routing, state-machine and client compatibility problems without using a
database, browser or processor. It is not end-to-end evidence for database
transactions, real webhooks or real processor behavior.

Recurring charging remains default-off. Even after it is deliberately enabled,
it requires an explicit studio allowlist. The emergency
`INTERNAL_REBILLING_ALLOW_ALL_STUDIOS` override must remain unset/false during
this rollout; enabling it bypasses that per-studio boundary and is prohibited
while the existing 60-plus subscriptions remain unreconciled. Initial due items
are accepted only inside the conservative 24-hour window, with amount and
shared provider-call caps. Older or incomplete legacy due rows are quarantined
for manual review; they are never turned into a bulk catch-up charge run. The
cross-instance single-flight lease also requires at least two Prisma connections: one
connection holds the PostgreSQL advisory lock while another performs worker
queries. A runtime configured with only one connection fails closed instead of
starting recurring charges.

Automatic provider workers and webhook ingress have a separate kill switch:
`PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED=false` is the default. While it is
false, scheduled provider webhook/reconciliation work and public provider
webhook ingress stop before querying any of the new provider-payment tables.
Set it to true only after the additive schema, row-level security and grants
have been applied and verified. This flag does not make the whole application
compatible with a database that lacks the new columns and tables: the verified
additive migration must happen before this branch is deployed.

No provider is certified at this checkpoint. The following evidence is
explicitly deferred until database access and external testing are separately
approved:

- applying the migration and proving actual schema parity, row-level security,
  grants and repeatability;
- real PostgreSQL transaction, lock, concurrency and end-to-end tests;
- a read-only backlog report against the real subscription rows;
- database-backed browser booking, checkout, credit, membership, refund and
  switching flows;
- sandbox and live processor certification, controlled charges and refunds,
  and delivery and verification of real webhooks.

Public merchandise checkout is studio-level. It does not accept a browser-
supplied location as payment-routing authority, so a shopper cannot inject a
location to select a merchant account. An authenticated staff store purchase
may select a location. This exception is limited to merchandise: booking and
booking-related payment routes still use the authoritative location selected
and verified by the booking flow.

Two legacy pack limitations also remain operationally important. Legacy Stripe
pack refill is triggered when a booking flow discovers an empty eligible credit
balance; this checkpoint does not add an independent sweep for stale legacy
pack refill reservations. If a legacy provider call has an ambiguous outcome,
CURRENT does not retry it as a new charge: recovery still depends on an exact
Stripe webhook or manual reconciliation of the original payment reference.

## What is implemented

- The catalog contains Stripe, Ryft, Revolut Merchant, Mollie, Square,
  PayPal/Braintree, Checkout.com, Adyen, Worldpay and SumUp.
- Every new merchant account must be owned directly by the studio. There is no
  Current-owned merchant account fallback.
- The historical server-global backup Stripe runtime is read-only for new
  payments. It remains available only to identify and reconcile/refund its
  already-pinned historical records; every new-charge check fails closed and
  asks for a studio-owned account.
- A studio can store more than one provider account and route new transactions
  by location. Route changes happen on the server, so replacing a route does not
  require a web or mobile app release.
- Payments and refunds are pinned to the original studio account and credential
  version. Bookings, credit and gift purchases, store orders, Vault purchases,
  membership renewals, Vault renewals, refunds, reporting, webhooks and exact
  reconciliation use provider-neutral records.
- Membership credits and Vault access are settled only after a verified payment
  success and are idempotent. Replaying a browser return, webhook or exact
  reconciliation result must not grant the entitlement twice.
- A processor success is not reported as cleanly fulfilled until the exact
  local booking, credit/gift, Vault or store finalizer has succeeded. Every
  terminal checkout is first written with
  `PROVIDER_SETTLEMENT_RETRY_REQUIRED`; the local-only finalizer then clears
  that marker. A failure remains visible to reconciliation and retries the
  pinned finalizer without another provider charge. Alert on overdue markers.
  With provider infrastructure disabled, that recovery is intentionally
  deferred rather than querying the new payment tables.
- Unknown provider writes are held for exact-reference reconciliation. They are
  not retried as a fresh charge.
- Signed dispute events are recorded only after an exact same-account Payment
  match. Unknown statuses and unmatched/manual-review inbox events block
  account disablement and retirement, and the dispute worker never changes
  entitlements or Payment status. This local ledger does not certify provider
  dispute reconciliation; owner attestation is still required.
- Membership and pack workers repair committed success/failure states locally
  before considering a new provider call. A confirmed charge that survived a
  server crash can still grant its exact entitlement once; a stale nonterminal
  result remains able to accept a later exact success.
- A successful provider-neutral booking refund atomically queues its local
  booking cancellation. If that local step fails, the worker retries only the
  exact cancellation side effect and never sends another refund request.
- A full refund of a credit-bearing payment revokes any unused credits and
  related Vault access through the local entitlement finalizer. A partial
  refund is allowed only when it matches an immutable booking cash allocation;
  otherwise it fails closed for manual entitlement review. There is no safe
  automatic rule yet for dividing a pack or membership's remaining credits
  after an arbitrary partial refund.
- Credential, account or capability loss proved before a refund provider call
  closes the refund attempt as a pre-write failure. A timeout after a possible
  provider write is kept separate and cannot overwrite a webhook-confirmed
  result.
- Provider reporting describes successful-payment cash evidence less successful
  refunds. New payments are dated at their first confirmed success and refunds
  at refund completion, so a delayed success does not rewrite the period in
  which its checkout was merely created. Historical payments without a durable
  settlement timestamp use their creation time and are explicitly approximate.
  This is not processor net settlement or payout reconciliation and excludes
  processor fees, reserves, foreign exchange, taxes, disputes and chargebacks.
  The main studio revenue dashboard intentionally remains a sale-cohort report:
  it groups a sale by settlement time and later refunds restate that original
  sale period. The provider payment report is the separate cash-activity view,
  dating refunds when they complete. The two definitions must stay visible and
  must not be presented as interchangeable payout totals.

## What remains certification-gated

The account-validation adapters are present for all ten catalog providers, but
the catalog deliberately reports `certified: false` for every provider. New
live account creation and new live route activation are denied unless the
provider is explicitly listed in `PAYMENT_LIVE_PROVIDER_ALLOWLIST`.

The ten-provider catalog is not the same thing as ten-provider feature parity.
The current executable, client-consumable sandbox matrix is deliberately
fail-closed and reports:

- hosted web and mobile checkout for 6 of 10 providers;
- verified saved-payment-method setup for 1 of 10 providers (Stripe);
- acquisition of new recurring authority for 1 of 10 providers (Stripe);
- charging an already verified recurring authority for 7 of 10 providers;
- full and partial refund execution for 7 of 10 providers;
- exact payment-state reconciliation for 6 of 10 providers;
- authenticated, normalized webhooks for 9 of 10 providers; and
- processor-managed subscription lifecycle support for 0 of 10 providers.

These counts are code-derived capability checks, not sandbox or live
certification evidence. In particular, most non-Stripe studios cannot yet
start a new recurring membership or recover a lost recurring payment method
through this layer. A flow remains unavailable unless the adapter, server and
client can all complete it safely; the platform must not silently fall back to
a different merchant account.

That allowlist is only a server-side go-live switch. It is not proof of
certification. Each provider still needs reviewed sandbox and live evidence for
credentials, account ownership, hosted or native checkout, saved methods where
supported, recurring charges, refunds, webhook signatures, exact account
scoping, reconciliation and the currencies that will be sold. Providers do not
all expose the same capabilities; a route must not be enabled for a flow that
its adapter and account do not support.

Ryft, Revolut, Checkout.com and Worldpay can authenticate the supplied
credential in code, but their current account checks do not independently
prove that the owner-entered account or channel identifier is the exact legal
merchant scope. Treat that identifier as owner-supplied evidence and keep
these providers uncertified until a sandbox/live ownership review proves the
scope end to end.

OAuth token refresh is also certification-gated. This branch records and
enforces token expiry and gives owners an advance warning, but it does not
automatically exchange refresh tokens. Until a provider-specific refresh flow
has been implemented and certified, an owner must rotate the credential before
expiry.

PayPal/Braintree is not offered through OAuth in this branch. It requires the
studio's public/private key pair so the same studio-owned credential can verify
Braintree webhook signatures. Braintree transaction reads, captures, voids,
and refunds also require the returned transaction's `merchantAccountId` to
exactly match both the configured Merchant Account ID and Current account
scope. Capture, void, and refund mutations stop before the write when that
preflight check is missing or mismatched.

## Provider switching limits

- Saved cards and provider customer IDs are not portable. A replacement
  provider normally requires the customer to enter a new payment method and
  accept new recurring terms. Any provider-approved vault migration must be a
  separately reviewed process.
- A planned location switch is blocked in full while any provider-managed
  subscription in that location may still charge. Audit every external
  schedule, then migrate it or confirm its cancellation with the processor
  before previewing again. When that blocker is clear, the location switch
  pauses current-scheduled agreements and requires new authority. An
  account-loss transition instead marks current-scheduled agreements broken,
  revokes their mandates, inactivates their saved methods, moves Vault
  subscribers to `payment_method_required`, and moves Vault bundles to manual
  review. Provider-managed subscriptions on a lost account require external
  reconciliation; local status does not prove they stopped charging.
- Existing credits are platform entitlements. Switching a payment route does
  not delete, duplicate or recreate them.
- In-flight payments, unknown operations, refunds, disputes and reconciliation
  stay pinned to the original account. Keep historical credentials available
  for that work unless a security incident requires revocation.

## Safe production rollout

1. Back up the target database, prove restore, apply the additive migration in
   an isolated and then staging database, and verify schema parity, row-level
   security, restrictive grants and migration idempotence. If the migration
   stops on incompatible legacy payment-operation rows, classify those rows;
   do not bypass the guard.
   Never test a Prisma baseline by overriding only `DATABASE_URL`: Prisma CLI
   can prefer the schema's `DIRECT_URL`. Use `payments:migrate:test-local` with
   the dedicated `PAYMENT_MIGRATION_TEST_DATABASE_URL`; the runner rejects
   non-loopback hosts and non-disposable database names, pins both Prisma URLs,
   confirms the server-reported database identity, applies the migration twice,
   checks schema parity, and verifies all 13 payment tables have RLS with no
   public-role grants.
2. Configure and review the credential vault, encryption keyring and sensitive
   SQL logging before any studio secret is entered.
3. Certify one provider and flow at a time in sandbox, then with a controlled
   live transaction and refund. Add a provider to the live allowlist only after
   its evidence is approved.
4. Configure one studio account and one location route at a time. Confirm the
   selected location resolves to the expected account before taking payment.
5. Keep internal rebilling off while existing subscriptions are reconciled.
   Enable only explicitly approved studios, retain the amount and initial-due
   limits, keep the shared provider-call cap small, and verify
   `INTERNAL_REBILLING_ALLOW_ALL_STUDIOS` remains unset/false.
6. Never turn old missed renewals into a bulk catch-up run. Produce a read-only
   report, then verify each provider-managed subscription against its exact
   merchant account, subscription and invoice or charge history. Local rows
   cannot prove that a provider-managed schedule is actually collecting money.
   Classify each subscription and agree a customer-safe recovery path before
   any charge is attempted.
7. Schedule and monitor both the automation and provider-webhook workers before
   enabling a route. Treat identity mismatches, dead letters and unknown
   outcomes as manual-review incidents. Also alert on overdue
   `PROVIDER_SETTLEMENT_RETRY_REQUIRED` operations: they mean the provider
   result is terminal but local fulfillment has not yet been confirmed.
8. For a location switch, use the preview and treat any provider-managed
   subscription count as a blocker for the whole operation. Audit each external
   schedule and migrate it or confirm its cancellation before previewing again.
   Then use the exact owner confirmation. Do not delete the old account or
   assume its subscriptions and saved cards moved.

## Validation evidence to collect

- Provider contract, capability and credential-validation tests for every
  adapter.
- Location-routing, account ownership, credential rotation and live-gate tests.
- Booking, credits, gifts, store and Vault checkout success, failure, replay and
  mobile/web return tests.
- Membership and Vault renewal tests covering first payment, days 3/5/7 soft
  retries, hard decline, customer action, amount/window limits and shared run
  budget.
- Delayed success and `OUTCOME_UNKNOWN` tests proving exact reconciliation,
  exact-once entitlement settlement and no duplicate provider call.
- Partial/full refund, ambiguous refund recovery, webhook replay and reporting
  tests.
- Account-switch and account-loss tests for current-scheduled and
  provider-managed agreements, in-flight payments and saved-method invalidation.
- Real PostgreSQL end-to-end tests plus fresh-database migration, repeat-apply,
  schema-diff, row-level-security and grant checks. The migration replay must
  use `payments:migrate:test-local`; ad hoc `prisma db push` commands are not
  accepted as rollout evidence.
- Web, Expo and native iOS checkout compatibility, type checks, lint and a
  production build.

The supported local replay command is:

```bash
PAYMENT_MIGRATION_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/current_provider_payment_migration_test_finalcheck \
PAYMENT_MIGRATION_BASELINE_SCHEMA=/absolute/path/to/baseline-schema.prisma \
PAYMENT_MIGRATION_TEST_CONFIRM=APPLY_TO_DISPOSABLE_LOCAL_DATABASE \
pnpm payments:migrate:test-local
```

Create the disposable database and the non-login `anon`, `authenticated` and
`service_role` roles first. Supply the URL directly to this process; do not save
it in `.env` or `.env.local`. A local trust connection without a password is
preferred. Direct Prisma or psql commands are not accepted as migration
verification evidence.

## Local-only verification checkpoint — 2026-08-05

After the no-database checkpoint above, database testing resumed against a
temporary PostgreSQL 16 server bound only to `127.0.0.1`. No staging or
production database, deployment, merchant account or provider API was used.
`main` was not checked out or changed. The existing 60-plus subscriptions were
not read, changed or charged.

The following local evidence passed on the provider branch:

- every registered non-PostgreSQL `test:payments:*` contract and safety test;
- the backlog reconciliation, legacy rebilling, credit/refund and Vault safety
  suites, including the shared provider-call budget;
- React Native payment confirmation, saved-card recovery, provider checkout
  and credit-booking tests;
- web/server and React Native TypeScript checks;
- payment-file ESLint and React Native lint;
- a full Next.js production build with provider infrastructure disabled and
  database variables pinned to the disposable local database;
- all 13 native Swift package tests;
- the guarded additive migration applied twice to a fresh disposable database,
  with a clean Prisma schema diff, RLS on all 13 provider tables and no public
  role grants;
- two independent full PostgreSQL payment E2E runs covering location routing,
  bookings, credit packs, memberships, Vault, retry/dunning, refunds,
  reconciliation, saved-method replacement, account switching/loss, late
  in-flight success, webhook replay and reporting; and
- the separate PostgreSQL refund-reconciliation E2E covering exact reads,
  manual review, signed webhooks and provider-write idempotency.

### Deep concurrency hardening addendum — 2026-08-05

A second hardening pass expanded the full PostgreSQL test with simultaneous
workers and then repeated it from fresh migrated schemas. It now proves that:

- eight identical customer checkout starts converge on one Payment, one
  operation and one provider checkout, while the same key with changed purchase
  details fails before another provider call;
- eight membership renewal callers converge on one exact period charge and one
  entitlement grant;
- eight zero-credit pack callers converge on one exact refill charge and one
  credit grant, including the first refill after a provider/account recovery;
- four webhook workers process each event once, including duplicate success
  events with different event IDs and an older failure arriving after success;
- eight refund workers produce one provider refund and safe replays; and
- delayed success, local-settlement crash recovery, account loss and route
  replacement keep using the originally pinned merchant account.

This pass found and fixed three real races before release: simultaneous
membership callers could collide while reserving the deterministic Payment;
an in-flight pack replay could mistake its own newly linked operation for
tampering; and a waiting pack caller could carry a timestamp captured before
the plan lock and reject authority activated milliseconds later by the lock
winner. Membership reservation is now serialized by its exact studio and
operation key. Pack replay accepts only an absent link during the tiny pre-link
gap or the exact persisted operation ID, and its default clock is observed
after the plan lock. Static regression checks and the repeated database E2E
exercise all three protections.

After these fixes, the expanded full payment E2E passed repeatedly on a fresh
database and the separate refund-reconciliation E2E passed on another fresh
database. Each database was created in a temporary PostgreSQL 16 cluster bound
only to `127.0.0.1`; the guarded migration was applied twice before testing,
and the cluster was destroyed afterward. No staging, production, live provider
or real subscription was contacted.

The repository-wide web lint command still reports four pre-existing
`no-explicit-any` errors in
`imports/reformed/apply-membership-reconciliation-2026-07-01.ts` and three
unrelated warnings. No payment file reports a lint error. This local evidence
does not replace staging validation or per-provider sandbox/live certification.
