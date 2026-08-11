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

## Forced read-only production audit — 2026-08-10

The owner later authorised a production audit only. The supplied production
URLs use a privileged PostgreSQL role, so every audit session forced
`default_transaction_read_only=on`, opened an explicit `BEGIN READ ONLY`, used
short statement and lock timeouts, and first proved that even a zero-row UPDATE
was rejected. No production row or schema was changed and no provider was
called.

The live snapshot found 69 overdue auto-renewing memberships: 67 for Reformed
and 2 for Riverflow. Production still has no provider-neutral payment tables,
and `MembershipBillingAttempt` contains no rows. Both studios had the legacy
HQ backup switch selected. Booking payments continued mainly through backup
Stripe, while the memberships remained pinned to PRIMARY authority and were
therefore paused by the incident safety guard. The latest legacy attempt marker
was 2026-07-16. These rows are a migration/reauthorisation backlog, not a safe
bulk-charge queue.

The same snapshot also found active credit grants past their expiry date,
long-stale PENDING payments, and two nonterminal backup refunds. Those groups
must be reconciled separately; none may be fixed as a side effect of moving
membership payment authority.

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

- The connection catalog contains six studio-owned processors: Stripe, Revolut
  Merchant, Mollie, Square, direct PayPal and SumUp. Ryft, Braintree,
  Checkout.com, Adyen and Worldpay are retained only as historical enum values
  so old transactions and reports remain readable; they cannot be newly
  connected or routed.
- Every normal merchant account must be owned directly by the studio. The only
  exception is the HQ-controlled emergency Stripe incident rail described
  below; it is not selectable by studio owners and is not a permanent route.
- The server-global backup Stripe runtime can take new one-time incident
  payments only when both the global kill switch and the exact studio HQ switch
  are enabled and the account identity, charge capability and webhook secret
  verify. It overrides normal routes for new attempts, pauses recurring workers,
  and remains available after failback for pinned refunds and reconciliation.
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
- New route activation is server-restricted to customer checkout, saved-method
  setup and Current-scheduled renewal purposes. Historical processor-managed
  subscription and card-present routes remain readable and retireable, but the
  API rejects attempts to create replacements for them before touching the
  database.
- A Stripe signature alone does not mark a newly entered endpoint ready. For a
  direct Account event destination, CURRENT also retrieves the exact payment,
  refund, setup, dispute or other supported resource with that studio's API key.
  A validly signed but account-unbound event remains audit evidence and cannot
  unlock webhook-dependent payment routes.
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

The account-validation adapters are present for all six connection-catalog
providers, but the catalog deliberately reports `certified: false` for every provider. New
live account creation and new live route activation are denied unless the
provider is explicitly listed in `PAYMENT_LIVE_PROVIDER_ALLOWLIST`.

The current executable, client-consumable six-provider sandbox matrix is deliberately
fail-closed and reports:

- hosted web and mobile checkout for 6 of 6 providers;
- verified saved-payment-method setup and replacement for 6 of 6 providers;
- acquisition of new recurring authority for 6 of 6 providers: inside the
  initial hosted purchase for Stripe and Mollie, and through a fail-closed
  post-payment secure setup for Revolut, Square, direct PayPal and SumUp;
- charging an already verified recurring authority for 6 of 6 providers;
- full and partial refund execution with a verified settlement path for 6 of 6 providers;
- exact payment-state reconciliation for 6 of 6 providers (direct PayPal uses
  exact Orders reads immediately and its potentially delayed Transaction Search
  feed for broad reconciliation);
- authenticated, normalized webhooks for 6 of 6 providers; and
- processor-managed subscription lifecycle support for 0 of 6 providers.

These counts are code-derived capability checks, not sandbox or live
certification evidence. Square, Revolut, direct PayPal and SumUp deliberately
keep renewal disabled after the paid checkout until their separate secure setup
has returned and the exact reusable authority is verified. A flow remains
unavailable unless the
adapter, server and client can all complete it safely; the platform must not
silently fall back to a different merchant account.

For SumUp, the code-derived recurring flow count does not override the
per-account approval gate described below. Until `recurringPaymentsCertified`
is true, SumUp account health omits those capabilities and route activation
fails closed before a recurring checkout can charge.

That allowlist is only a server-side go-live switch. It is not proof of
certification. Each provider still needs reviewed sandbox and live evidence for
credentials, account ownership, hosted or native checkout, saved methods where
supported, recurring charges, refunds, webhook signatures, exact account
scoping, reconciliation and the currencies that will be sold. Providers do not
all expose the same capabilities; a route must not be enabled for a flow that
its adapter and account do not support.

Revolut can authenticate the supplied Merchant API key, but its account check
does not independently return the exact legal merchant identifier entered by
the owner. Treat that identifier as owner-supplied evidence and keep Revolut
uncertified until a sandbox/live ownership review proves the scope end to end.

OAuth token refresh remains provider-specific and certification-gated. This
branch records and enforces token expiry. Square accepts the studio
application's non-expiring personal/Sandbox access token; when a complete
expiring Square OAuth credential is supplied, Square and SumUp automatically
exchange and persist rotated access/refresh tokens behind a durable
single-writer lease. Other OAuth providers require owner rotation until their
own refresh contracts are implemented and certified.

Direct PayPal uses each studio's REST app Client ID, Client Secret and Webhook
ID. PayPal card vaulting additionally requires the studio account to be
approved for Expanded Checkout/advanced card payments and vaulting. A PayPal
account that cannot pass those eligibility checks must not be given saved-card
or renewal routes.

SumUp supports two studio-owned paths. A merchant API key provides the direct
server-to-server payment, refund, customer and payment-instrument access used by
CURRENT. Delegated OAuth remains available, but SumUp manually verifies its
`payments` and `payment_instruments` scopes. OAuth access tokens are short-lived,
so the studio must also provide the issuing client ID, client secret, refresh
token and exact expiry. Client-credentials OAuth tokens remain rejected because
they do not represent the merchant user required for merchant-specific reads.
An invalid refresh grant expires the credential and restricts new payments
until the studio authorises the account again.

SumUp account health intentionally withholds `CUSTOMERS`,
`SAVED_PAYMENT_METHODS` and `OFF_SESSION_PAYMENTS` unless the credential's
public configuration records `recurringPaymentsCertified: true`. The owner may
set that server-side flag only after SumUp has approved the exact merchant and
a real sandbox setup, reusable-instrument read and off-session charge have
passed. Without it, ordinary payments and refunds can remain connected, but the
account cannot satisfy CURRENT's complete location-route capability bundle or
start a recurring purchase.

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

## No-card switchover for Reformed and Riverflow

The agreed migration assumption is that CURRENT cannot import or reuse the old
saved cards or subscription authority. Treat every continuing membership as a
new card authorisation. Do not ask a customer to send card details by email,
text, phone or a form owned by the studio.

Use this order for each studio and location:

1. Connect the studio-owned replacement Stripe account before changing any
   route. Create its webhook, validate the exact account and currency, and test
   a payment and refund in the appropriate non-live environment first.
2. Configure `ON_SESSION`, `SAVED_METHOD_SETUP` and `OFF_SESSION` as one bundle
   for that location. They must all use the same account. Do not mix processors
   for one studio's normal payment journey.
3. Prove the new route with a one-off booking, pack, refund and a new test
   membership. Only then schedule the customer migration.
4. Obtain independent proof that the old subscription system cannot charge
   again. A local status change does not cancel an old external schedule.
5. Run the membership re-authorisation tool in read-only mode. Resolve every
   manual-review row before applying anything. Use a PostgreSQL client version
   that matches the server, create a readable backup first and use a shell that
   stops immediately if the backup fails.
6. Apply the reviewed batch. This keeps existing credits and history, disables
   automatic renewal, clears the next charge and marks the customer as needing
   a new payment method. It makes no provider call and no charge.
7. Send the customer a link to sign in to CURRENT. The secure provider fields
   collect the card directly. Saving the card makes no membership charge; it
   creates new authority and schedules only the next future billing boundary.
8. Track completed and outstanding authorisations by studio and location.
   Customers who do not respond remain paused and cannot be charged.
9. Never bulk-charge the periods missed during the transition. Any exceptional
   recovery must be individually reviewed and explicitly agreed with the
   customer.
10. Keep the previous account credentials available only for pinned historical
    refunds, disputes and reconciliation until those items are closed. Do not
    route new transactions to it.

Reformed and Riverflow should be prepared independently. A location is switched
only after its own account, webhook and three-purpose route bundle are ready.
This avoids downtime for new one-off payments. Existing memberships are paused
until each customer re-authorises; that temporary gap is intentional because
there is no safe saved-card transfer.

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

### Multi-provider decline and lost-response hardening — 2026-08-06

The final no-database adapter pass added an explicit boundary between a
processor rejection and an ambiguous write. Stripe card exceptions are tied
back to their exact PaymentIntent and read canonically. Revolut, PayPal and
SumUp re-read the exact order or checkout they already created when the final
charge/capture response fails. Mollie and Revolut retain their structured
failure details, Square reads nested card errors correctly, and PayPal reads
nested capture links and capture failure states correctly.

Direct PayPal refund recovery also uses its read-only Transaction Search feed
when the create response and webhook are both unavailable. A row is accepted
only when its merchant-refund event code, refund transaction ID, original
capture ID, Current refund-attempt ID and Current idempotency reference all
agree. The feed may lag, so an absent row schedules another read rather than
another refund.

Stripe ambiguous-refund recovery now uses the narrower parent-payment path as
well: it canonically retrieves the exact PaymentIntent using the pinned studio
credential, pages through only that intent's refunds, rejects any cross-payment
child, and still requires Current's immutable metadata before accepting a
match. The account-wide reconciliation feed remains available for reporting,
but is no longer the first recovery path for a lost refund response.

The legacy Stripe cutover boundary was also audited using the compatibility
identifiers retained on provider-neutral Stripe rows. Direct calls to the old
hosted-checkout, browser confirmation, credit confirmation, saved-card charge
and owner emergency-refund endpoints now reject those rows. The historical
Stripe webhook ignores provider-neutral checkout, payment, failure and refund
deliveries as well. A Stripe ID retained for reporting can therefore never
move a new payment out of its pinned ProviderAccount, credential and operation
ledger.

An explicit 4xx payment rejection with no provider resource is recorded as a
definitive failed attempt and enters the normal capped dunning decision. It is
not labelled outcome-unknown. Timeouts, connection loss, rate limits,
idempotency conflicts and 5xx responses remain outcome-unknown and are never
blindly retried. Account-level failures such as invalid credentials or disabled
card processing stop for studio review instead of scheduling a charge against
every member.

After these changes all 66 non-PostgreSQL `test:payments:*` suites passed, as
did the focused membership-dunning suite and the web/server TypeScript check.
No database, deployment or real processor was contacted. Real six-provider
sandbox certification remains required before any provider is marked
certified or any recurring-charge allowlist is enabled.

### Staging switchover and PayPal hardening — 2026-08-08

The agreed no-card migration path was implemented and exercised on the payment
branch and the named staging test studio. No main or production resource was
used.

- All 68 non-PostgreSQL payment suites passed.
- The guarded additive migration passed from the exact pre-payment baseline,
  applied twice, produced a clean Prisma diff, enabled RLS on all 13 provider
  tables and left zero grants to the public Supabase roles.
- The full PostgreSQL payment E2E and the separate ambiguous-refund E2E passed
  on a disposable PostgreSQL 16 cluster bound only to `127.0.0.1`.
- The staging credential Vault passed encrypted create, read, replace and
  delete with no retained test secret.
- A staging membership was quarantined with zero provider calls, zero charges,
  unchanged legacy credits and a secure PayPal payment-method setup. The plan
  remained non-chargeable while the setup awaited customer approval.
- Direct PayPal checkout creation and cancellation passed. Its false account
  failure was traced to using PayPal Transaction Search over an interval that
  was too recent for that delayed reporting feed. The health probe now checks a
  completed historical interval; exact checkout state still comes from the
  immediate Orders API.
- A customer attempting to confirm PayPal setup before PayPal approval now gets
  the recoverable `SETUP_NOT_CONFIRMED` response. No method, mandate or active
  billing agreement can be written from an unapproved token.
- Three simultaneous Mollie checkout initialisations retained their exact
  location, purpose, amount and currency. Client request versioning prevents a
  slower obsolete response from replacing the currently selected purchase and
  abandons the stale checkout.

That PayPal customer-approval step was subsequently completed in the sandbox
UI. CURRENT recorded the reusable authority, activated the membership only
after approval, and later completed a real off-session PayPal sandbox renewal.

### Six-provider staging hardening checkpoint — 2026-08-09

The named staging studio was rechecked after completing the provider journeys.
Main and Production were not opened, deployed, queried, or changed.

- All 69 non-PostgreSQL `test:payments:*` suites passed, followed by all 28
  selected booking, credits, membership, cancellation and mobile-payment
  suites. The staging credential Vault create/read/replace/revoke round trip
  passed with no retained test secret. The disposable staging dunning E2E
  passed four soft-decline attempts, customer authentication handling, one
  successful renewal and complete cleanup.
- Stripe, Revolut Merchant, Mollie, Square and direct PayPal revalidated as
  active sandbox accounts with a verified webhook endpoint and complete route
  capabilities. SumUp revalidated as an active one-time/refund account but
  intentionally withheld saved-card and off-session capabilities until SumUp
  approves and the exact merchant passes recurring certification.
- Active routing was re-read from the database: Donegal EUR uses PayPal,
  Enniskillen EUR and GBP use Mollie, Workshop EUR uses Square, and the
  studio-level EUR fallback uses Stripe. Each route activates `ON_SESSION`,
  `SAVED_METHOD_SETUP` and `OFF_SESSION` together; a studio cannot split those
  functions across processors.
- A fresh Stripe sandbox membership completed the customer-facing embedded
  card journey and saved reusable authority. Its exact plan was moved into a
  guarded test billing window, then the authenticated automation endpoint ran
  with that one `membershipPlanId`, a one-call ceiling, and every other worker
  lane disabled. The result was one EUR 30.60 provider charge, one successful
  billing attempt, one successful operation with one provider write, one
  credit grant, one matching ledger entry and one seven-day cadence advance.
- Real saved-method billing evidence now exists for every provider CURRENT is
  allowed to route for recurring sales: Stripe, Revolut, Square and PayPal each
  have a successful membership billing attempt, while Mollie has one successful
  GBP `CHARGE_SAVED_METHOD` pack refill with one provider write and one exact
  five-credit grant. SumUp is intentionally excluded until the processor grants
  recurring approval; no local flag or adapter capability may bypass that gate.
- The general provider worker is deliberately bounded to five webhook events
  and two payment/refund reconciliation candidates per invocation; provider
  HTTP calls time out after 12 seconds. Exact refund recovery accepts one
  `refundId`, and exact membership certification accepts one
  `membershipPlanId`. These controls prevent a support or QA request from
  becoming an unbounded Vercel invocation or broad subscription charge run.
- Old abandoned sandbox checkout pages were expired without issuing new
  provider writes. Deliberately ambiguous Square payment reads, SumUp refund
  probes and unfinished saved-method setup records remain visible for bounded
  reconciliation/manual review; they were not guessed, deleted or silently
  treated as successful.
