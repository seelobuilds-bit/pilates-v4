# Recurring billing and provider switching

Provider-neutral recurring billing is opt-in per membership. Historical Stripe
columns are not copied into the new records and a Stripe saved card is never
treated as portable.

## Creating recurring authority

The platform records a reusable method only after all of the following are
true:

1. The customer completed a customer-initiated payment on the same
   studio-owned provider account.
2. The provider returned the exact customer, payment-method and transaction
   references.
3. The customer accepted versioned recurring terms. The platform stores the
   consent time, source and SHA-256 hash of those terms.
4. The saved method is marked reusable by the provider.

`recordVerifiedStoredPaymentAuthority` creates the local `ProviderCustomer`,
`ProviderPaymentMethod` and `StoredPaymentMandate` records without exposing or
copying provider tokens. Replaying it with different customer, method, initial
payment or terms identities fails closed.

`createVerifiedProviderBillingAgreement` then creates either:

- `CURRENT_SCHEDULED`: CURRENT owns the schedule and uses the adapter's
  off-session charge operation; or
- `PROVIDER_MANAGED`: the processor owns the schedule and the local agreement
  stores the already-verified external subscription ID.

Each provider write creates a local `Payment` and `PaymentOperation` first.
That operation pins the studio account and credential version. An ambiguous
provider response becomes `OUTCOME_UNKNOWN` and is not automatically charged
again.

Client Vault subscriptions use the same verified authority and agreement. Each
renewal period is stored as an immutable Payment settlement plan. A definitive
recognised soft decline may create a distinct attempt after 3 and 5 days from the
first failure; a hard decline, lost account, missed window, required customer
action, or unknown provider outcome pauses the agreement without another
charge. A successful period advances access exactly once. A full refund only
revokes access when that exact Payment still funds the current period.

The historical Stripe renewal worker explicitly excludes any plan that has a
provider-neutral billing agreement. This prevents a replacement provider plan
from falling through to an old Stripe customer or card token.

## Delayed and unknown payment results

Membership and client Vault renewals now use the provider-neutral recurring
billing path. Before calling a processor, CURRENT records the exact billing
period, amount, currency, agreement, studio-owned account, credential version,
Payment and PaymentOperation. A confirmed membership payment grants that
period's credits exactly once. A confirmed Vault payment advances that
subscription's access exactly once.

If the processor gives a definite soft decline, the worker may create separate
retry attempts on days 3 and 5. A hard decline, unrecognised or missing code, required customer action,
lost authority, missed billing window or amount above the safety limit stops
automatic charging and leaves the item paused or ready for review.

The recurring worker repairs local crash states before it starts any new
provider call. For memberships, it can finish an exact successful operation
whose Payment was committed but whose credits were not yet granted. It can
also finish the local failure, cancellation or customer-action cleanup for the
same pinned period. A stale processing result is paused for review but remains
nonterminal, so a later exact provider success can still grant the paid credits
once. These repair lanes do not consume the provider-call budget and never
create a replacement charge.

The membership period reservation is serialized by an exact PostgreSQL
transaction advisory lock derived from the studio and operation key. Multiple
workers requesting the same deterministic period therefore read or create one
Payment and one operation instead of racing on their unique identities. The
provider idempotency key remains unchanged and only one worker can perform the
provider write.

Pack refills have the same separation between local repair and provider work.
A stale pre-operation claim can safely re-enter the original idempotent refill,
while a committed terminal result is settled locally without calling the
processor again. The scheduled recovery lane is bounded by the shared worker
lease and provider-call budget whenever it really must resume a pre-write
attempt.

Vault renewals also run a bounded local terminal-result recovery before any
new provider charge is considered. An exact successful Vault operation can
finish access settlement even when recurring charging is disabled for the
studio or the shared provider-call budget is exhausted, because this lane does
not call a provider. It still respects the separate provider-infrastructure
kill switch: when that switch is false the worker does not query the new
provider-payment tables, so recovery is deferred. Operators must alert on a
failed local Vault recovery rather than issuing a replacement charge.

Each Vault retry records the exact predecessor operation. Once a successor
exists, local failure recovery treats that predecessor as consumed and never
reopens it. This prevents an already successful successor from being reported
as a fresh charge on every worker run, while preserving the provider
idempotency key and exact operation history.

An owner-scheduled membership pause is consumed while the exact plan and
billing agreement are locked. That period advances without a Payment, provider
call or credits, and any unpaid future reservations that depended on that
period are released. If billing authority changed before this boundary, the
worker stops instead of applying the pause to a different agreement.

If a provider request may have reached the processor but its result is not
known, the operation becomes `OUTCOME_UNKNOWN`. CURRENT does not create a new
charge attempt for that billing period. The webhook and reconciliation workers
check the original studio account and exact provider reference; they do not
match by amount or date alone. If that exact operation is later confirmed as
successful, the same idempotent membership or Vault finalizer settles the
existing Payment without another provider call. An identity mismatch, refund
conflict, missing settlement plan or result that still cannot be proved remains
in manual review and grants no new credits or access.

## Switching or losing an account

### Emergency backup Stripe is not a silent subscription migration

HQ may temporarily route new attempts through CURRENT's standalone emergency
Stripe account. This is an incident exception to the studio-owned-account
model. It sits above the studio's normal routes for new attempts, while every
already-created payment, refund and webhook remains pinned to its original
account.

Turning on emergency backup pauses both legacy PRIMARY renewals and
provider-neutral membership/pack renewals before they create a billing claim
or provider call. It does not copy a customer, card, mandate or subscription to
backup Stripe, and it never bulk-charges overdue periods. A customer who pays
on backup creates separate backup-owned payment authority.

Backup-funded packs and memberships use the one-period safety policy: packs do
not auto-renew and memberships end at the paid period boundary. Returning to a
permanent processor therefore keeps the existing CURRENT plan, paid credits,
bookings and history, but requires a fresh customer card/mandate and consent on
that permanent studio-owned account before the next renewal can be enabled.

Before failback, stop new backup attempts and drain every pending or processing
backup payment. Keep the backup credential and webhook available for historical
refunds and reconciliation. Do not resume the original recurring worker until
each plan has exactly one named owner for its next period: the old account, a
newly authorised replacement account, or a deliberately paused/ending plan.

There are two deliberately different planned-switch workflows:

- **Location switch:** use this when one processor account is shared by more
  than one location, by Vault, or by transactions without a location. It
  changes only the selected location and currency.
- **Whole-account switch:** use this only when the account has one billing
  scope and the studio intends to stop the entire merchant account. A planned
  whole-account switch now fails closed when CURRENT detects more than one
  location/non-location scope.

For a location switch, first activate every replacement route for that exact
location, currency and environment. In particular, the replacement account
must own the active `OFF_SESSION` and `SAVED_METHOD_SETUP` routes, and no
active route in that scope may still point at the source account. Then preview
with:

`GET /api/studio/payment-providers/accounts/{sourceAccountId}/location-switch?replacementProviderAccountId={replacementAccountId}&locationId={locationId}&currency=EUR&environment=LIVE`

The matching POST requires the exact confirmation
`SWITCH LOCATION {locationId} TO {replacementAccountId}`. It runs at a
serializable, locked boundary shared with renewals, cancellation, route
activation, saved-method invalidation and payment-method recovery.

When the preview is clear, the location switch pauses only exact, unambiguous
`CURRENT_SCHEDULED` agreements attached to provider-neutral memberships or
packs at the selected location/currency. Those plans become
`payment_method_required`, stop auto-renewing, and can resume only after the
customer authorises a new method on the replacement account. Saved methods
and mandates are not copied or revoked. Existing credits, payments, refunds
and operation lineage are not rewritten.

It refuses to run while an operation or billing attempt is open, a provider
outcome is unknown, a successful renewal has not finished granting its exact
entitlement, billing authority is ambiguous, or an unpaid future membership
reservation cannot be bounded to one exact renewal period. Safely bounded
unpaid future reservations are released atomically with the pause; paid
credits and paid bookings are untouched.

Any `PROVIDER_MANAGED` subscription that may still charge blocks the entire
location switch before it changes a plan or agreement. CURRENT does
not treat leaving an external schedule on the source account as a safe partial
switch. The studio must audit every external schedule in the processor, then
migrate it or confirm its cancellation at an exact provider boundary. After
that external work is reflected in canonical local state, the owner must
preview the whole location switch again. A local `PAUSED`, `BROKEN`, or
`SUPERSEDED` label is not proof that an external schedule stopped charging.

Other locations and Vault agreements remain unchanged, and neither merchant
account is disabled. The source must remain studio-owned, non-legacy,
accessible and credentialed. If the studio has lost that account, it must use
the `ACCOUNT_LOST` workflow and external reconciliation instead of a planned
location switch.

Owners can preview an account transition with:

`GET /api/studio/payment-providers/accounts/{accountId}/transition?mode=PLANNED_SWITCH`

or `mode=ACCOUNT_LOST`. The preview reports active routes, in-flight or
ambiguous payments, the two subscription modes, reusable methods, mandates,
memberships and Vault subscriptions.

Executing a planned switch requires the exact confirmation
`STOP NEW PAYMENTS`. Executing a lost-account transition requires
`MARK ACCOUNT LOST`.

The transition retires new-payment routes and disables new payments on the old
account. It does not delete credentials, move saved cards, recreate credits,
retry ambiguous payments, or move provider subscriptions.

- On a planned switch, current-scheduled agreements pause and linked
  memberships require new payment details. Existing credits remain unchanged.
- If the account is lost, current-scheduled agreements are marked broken, old
  mandates are revoked, and saved methods are made inactive. Linked
  memberships and packs require payment-method recovery; Vault subscribers
  become `payment_method_required`, while Vault bundles require manual review
  because bundle authority is not automatically migrated.
- A planned **location** switch is blocked in full while any provider-managed
  schedule in that location may still charge. Audit each external schedule and
  migrate it or confirm its cancellation before previewing again. The separate
  whole-account transition does not prove those external schedules stopped.
- If the account is lost, provider-managed agreements are marked broken and
  require external reconciliation; they are not described as canceled.
- In-flight payments and refunds remain pinned to the original account.
- The replacement account requires a new customer payment method and new
  consent. A provider-approved vault migration, if ever offered, must be a
  separate reviewed process and is not performed here.

Payment-method recovery for an account-lost membership or pack is allowed
only when the old agreement still has the exact `ACCOUNT_LOST` audit marker,
the plan has no open, unknown or paid-but-unsettled renewal, and one
replacement studio-owned account holds both the active `SAVED_METHOD_SETUP`
and `OFF_SESSION` routes for the same location, currency and environment.
After the provider verifies the new method, CURRENT atomically activates the
replacement agreement and marks the old local agreement `SUPERSEDED`, keeping
its original account-loss evidence and replacement lineage. Provider-managed
subscriptions never use this recovery path.

Superseding one agreement does not revoke its saved mandate while any other
nonterminal agreement still depends on that mandate. A pack can switch only at
the zero-usable-credit boundary; the presence of an expiry date does not make
remaining paid credits safe to abandon or recreate.

A replacement pack agreement created before that boundary remains dormant
with no effective date. At the first exact zero-credit refill, CURRENT locks
the plan, credit scope, agreement and switch evidence, then records the
replacement agreement's effective date before the provider write. The final
pre-write check requires that effective date. If the evidence changed, the
charge stops; if the operation is replayed, the same refill and provider
idempotency key are reused.

Concurrent pack callers are expected during browser retries and scheduled
worker overlap. A replay may observe either the tiny gap before the exact
operation ID is written into the plan metadata or that exact operation ID; any
different ID still stops the plan. The default eligibility time is captured
only after the plan row lock, so a waiting caller cannot falsely reject a
replacement agreement that the lock winner activated while it was waiting.
An explicitly supplied worker/test time is still honored.

Opening the provider's saved-method form uses a two-minute operation lease. If
the provider creates the setup but the server stops before saving the result,
another request waits for that lease to expire and then replays the exact same
account, credential, request fingerprint and provider idempotency key. The
expired attempt is retained as `OUTCOME_UNKNOWN`; only the new lease owner can
save the replayed result. This setup replay cannot create a charge.

When an exact canonical setup read succeeds, CURRENT saves the complete
customer, method, account, credential, route, environment and consent evidence
on the setup operation and atomically marks it
`LOCAL_AUTHORITY_ACTIVATION_REQUIRED`. Card display fields (type, brand, last
four and expiry) are normalized into that evidence too. Creating the local
method and mandate and activating the exact replacement agreement are then a
local-only replay: they do not resolve a provider adapter, create another
setup, or charge the customer. The marker is cleared only in the same locked
transaction that verifies the exact setup-linked mandate and commits the
active replacement plan agreement or Vault subscriber authority. A stop after
the mandate but before the agreement therefore remains discoverable.

Once that activation transaction succeeds, a repeated browser or app
confirmation verifies the exact completed operation and provider setup ID
before returning the existing result. It does not reject the replay merely
because the old agreement has since moved from `PAUSED` to `SUPERSEDED`, and it
never creates another setup or charge.

The five-minute automation worker runs this bounded setup-authority recovery
before any renewal lanes. It is behind the provider-schema infrastructure gate
but independent of studio rebilling allowlists and the recurring charge-call
budget. A setup left at `REQUIRES_ACTION` for 30 minutes may receive one exact,
separately bounded canonical retrieval; that path has no provider-write or
charge operation. A failed or inconclusive unattended retrieval is not polled
again automatically, even when the cause may be a temporary provider outage;
the exact plan or Vault subscriber moves to its existing owner-facing manual
review state so an owner can retry deliberately. A changed route, account,
credential, tombstoned or expired method, incomplete evidence, or inconclusive
canonical read stays visible for owner review and is never cleared as partially
complete.

Operational SLA: alert if any activation marker is still due after two
five-minute worker runs (10 minutes), or if any action-required setup reaches
the 30-minute canonical-read lane. Treat every owner-review item as same-day
work and resolve it before enabling billing for that studio. The automation
response reports exact operation, studio, provider account, credential,
provider setup, target and parent identities; do not paste raw credentials or
provider payloads into incident notes.

A planned switch does not destroy the old account's credentials. Once every
pinned payment/refund, agreement, billing attempt, saved method, mandate and
webhook event has reached a terminal state, the owner can preview permanent
retirement with
`GET /api/studio/payment-providers/accounts/{accountId}/revoke`. The matching
POST disables local webhook ingress, destroys every local credential version,
rechecks all dependencies under the account lock, and only then marks the
account revoked. Financial records and saved-method lineage remain intact.
External webhook deletion, merchant credential/OAuth revocation, disputes and
chargebacks are owner-attested with a provider audit reference because the ten
adapters do not yet expose a provider-verified account-retirement operation.
CURRENT labels that evidence as owner-attested, never provider-verified.

## Current integration boundary

The provider-neutral membership and client Vault renewal cutovers are wired
into the guarded automation worker. They share the server-side rollout gates
and provider-call budget described in `docs/operational-cron-inventory.md`.
Provider-neutral agreements remain excluded from the historical Stripe worker,
so there is no fallback to a Stripe customer or card token when a provider
account is switched or unavailable.

The automation worker uses a cross-instance PostgreSQL single-flight lease for
all recurring lanes. Runtime must provide at least two Prisma connections so
one connection can hold the advisory lock while worker queries use another; a
one-connection configuration fails closed. Legacy Stripe pack refill remains
depletion-triggered rather than independently swept. A stale or ambiguous
legacy refill must be resolved from the exact original Stripe webhook/payment
reference or by manual reconciliation, never by issuing a replacement charge.

This does not make saved cards portable or make every processor live-certified.
The recurring path can run only when the selected provider account has the
required capabilities, the original authority is still valid, and operational
rollout gates allow that studio. Provider-managed subscriptions remain external
charging authorities until an exact cancellation or resume result is verified.
They block the full location-switch workflow; a local status change is not a
substitute for the provider audit.
