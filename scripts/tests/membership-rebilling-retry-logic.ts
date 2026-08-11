import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const source = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
assert.match(
  source,
  /providerBillingAgreements: \{ none: \{\} \}/,
  "legacy Stripe rebilling must exclude every provider-neutral agreement"
)
const membershipSyncSource = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/my-subscriptions/route.ts"),
  "utf8"
)
const webhookSource = readFileSync(
  join(root, "src/app/api/webhooks/stripe/route.ts"),
  "utf8"
)
const bookPage = readFileSync(join(root, "src/app/(booking)/[subdomain]/book/page.tsx"), "utf8")
const embedPage = readFileSync(join(root, "src/app/(booking)/[subdomain]/embed/page.tsx"), "utf8")
const cronInventory = readFileSync(join(root, "docs/operational-cron-inventory.md"), "utf8")

assert.match(source, /const MEMBERSHIP_REBILL_MAX_RETRIES = MEMBERSHIP_BILLING_MAX_RETRIES/, "membership rebilling should use the shared three-retry policy")
assert.match(source, /retryOffsetsDays: \[3, 5, 7\]/, "membership retries should run only on days 3, 5, and 7")
assert.match(source, /status: "pending_payment"/, "failed renewals should move to pending_payment")
assert.match(source, /status: "pending_payment"[\s\S]*resolveMembershipRetrySweep/, "pending_payment plans should be considered by the fixed-window retry sweep")
assert.doesNotMatch(source, /failedBillingAt: \{ lte: now \}/, "imported pending-payment plans without exact retry metadata must never be charged from a fallback date")
assert.match(source, /assessLegacyMembershipRebillingSafety[\s\S]*LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE/, "unsafe legacy backlog rows should be quarantined before charging")
assert.match(source, /storedState[\s\S]*new Date\(storedState\.intervalStart\)/, "pending-payment retries should preserve the unpaid billing-period identity")
assert.match(
  source,
  /status: "active",[\s\S]{0,120}nextChargeAt: \{ gte: initialDueCutoff, lte: now \}/,
  "active memberships should only bill inside the explicit cutover window, never as an unlimited arrears catch-up"
)
assert.match(
  source,
  /INTERNAL_REBILLING_ALLOWED_STUDIOS[\s\S]*studio_rebilling_not_allowlisted/,
  "the master rebilling flag must still require an explicit studio allowlist"
)
assert.match(
  source,
  /const allowedStudioKeys[\s\S]*studio: \{[\s\S]*id: \{ in: allowedStudioKeys \}[\s\S]*subdomain: \{ in: allowedStudioKeys \}/,
  "the worker query should be scoped to allow-listed studios so blocked rows cannot starve the rollout batch"
)
assert.match(
  source,
  /providerCallsStarted >= rebillingSafety\.maxProviderCallsPerRun/,
  "each worker run should cap provider calls during rollout"
)
assert.match(
  source,
  /amountMinor > rebillingSafety\.maxAmountMinor[\s\S]*stopMembershipForConfigurationReview/,
  "unexpectedly large renewals should stop for review before a provider call"
)
assert.match(source, /attemptNumber > MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS/, "no scheduler path should exceed four total attempts")
assert.match(source, /membership_rebill_\$\{plan\.id\}_\$\{intervalStart\.getTime\(\)\}_attempt_\$\{attemptNumber\}/, "each retry should create a distinct payment attempt row")
assert.match(source, /idempotencyKey: stripeIdempotencyKey/, "Stripe attempts should be idempotent per membership interval and attempt")
assert.match(source, /clientBookingPlanId_billingPeriodStart_attemptNumber/, "a database unique key should claim each billing-period attempt once")
assert.match(source, /stripeSubscriptionId: null/, "the internal scheduler must not overlap Stripe Billing subscriptions")
assert.match(source, /cancelFutureMembershipReservationBookings/, "final failure should release reserved future-credit bookings")
assert.match(
  source,
  /metadata: mergeMembershipRebillingState\(currentPlan\.metadata, null\)/,
  "successful renewal should clear retry state without overwriting fresh plan metadata"
)
assert.match(source, /futureBookingsCancelled/, "cron result should expose released future booking count")

const renewalGuardStart = source.indexOf(
  "async function lockAndReadRenewalPaymentForWrite"
)
const renewalGuardEnd = source.indexOf(
  "async function stopRenewalPlanAfterUnsafePayment",
  renewalGuardStart
)
const renewalGuardSource = source.slice(renewalGuardStart, renewalGuardEnd)
const renewalPaymentLock = renewalGuardSource.indexOf(
  'SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE'
)
const renewalPaymentReread = renewalGuardSource.indexOf(
  "const payment = await tx.payment.findFirst"
)
const renewalRefundReread = renewalGuardSource.indexOf(
  "const refunds = await tx.paymentRefund.findMany"
)
assert.ok(renewalGuardStart >= 0 && renewalGuardEnd > renewalGuardStart)
assert.ok(
  renewalPaymentLock >= 0 &&
    renewalPaymentReread > renewalPaymentLock &&
    renewalRefundReread > renewalPaymentReread,
  "renewal settlement must lock and re-read the exact Payment before inspecting refunds"
)
assert.match(
  renewalGuardSource,
  /payment\.status === "REFUNDED"[\s\S]*payment\.status === "PARTIALLY_REFUNDED"[\s\S]*refund\.status !== "FAILED" && refund\.status !== "CANCELED"/,
  "refunded payments and every non-failed/non-cancelled refund attempt must block settlement"
)
assert.match(
  source,
  /async function stopRenewalPlanAfterUnsafePayment[\s\S]*input\.planKind === "MEMBERSHIP"[\s\S]*status: "ending"[\s\S]*status: "manual_review"[\s\S]*autoRenew: false[\s\S]*nextChargeAt: null/,
  "a refund conflict must stop future charges while preserving membership access and surfacing pack review state"
)

const packRenewalStart = source.indexOf(
  "export async function triggerClientPackAutoRenew"
)
const packRenewalEnd = source.indexOf(
  "export async function processDueClientMembershipRebilling",
  packRenewalStart
)
const packRenewalSource = source.slice(packRenewalStart, packRenewalEnd)
const packSettlementStart = packRenewalSource.indexOf(
  "const settlement = await db.$transaction"
)
const packSettlementGuard = packRenewalSource.indexOf(
  "const guard = await lockAndReadRenewalPaymentForWrite",
  packSettlementStart
)
const packSucceededWrite = packRenewalSource.indexOf(
  "await tx.payment.update",
  packSettlementGuard
)
const packCreditGrant = packRenewalSource.indexOf(
  "await grantClientCredits",
  packSucceededWrite
)
const packPlanLock = packRenewalSource.indexOf(
  "await lockAndReadRenewalPlanForSettlement",
  packCreditGrant
)
const packPlanUpdate = packRenewalSource.indexOf(
  "await tx.clientBookingPlan.update",
  packPlanLock
)
assert.ok(
  packSettlementStart >= 0 &&
    packSettlementGuard > packSettlementStart &&
    packSucceededWrite > packSettlementGuard &&
    packCreditGrant > packSucceededWrite,
  "pack settlement must reject a refund under the Payment lock before SUCCEEDED or credits are written"
)
assert.ok(
  packPlanLock > packCreditGrant && packPlanUpdate > packPlanLock,
  "pack settlement must preserve Payment -> Grant -> Plan and re-read manual cancellation state"
)
const packIdentityRead = packRenewalSource.indexOf(
  "requireSucceededRenewalPaymentIntentIdentity"
)
const packIdentityPersist = packRenewalSource.indexOf(
  "await persistSucceededRenewalPaymentIdentity"
)
assert.ok(
  packIdentityRead >= 0 &&
    packIdentityPersist > packIdentityRead &&
    packSettlementStart > packIdentityPersist,
  "pack PI and charge identity must be verified and persisted before entitlement settlement"
)
assert.doesNotMatch(
  packRenewalSource,
  /await db\.payment\.update/,
  "pack failure handling must not overwrite refund state outside the guarded transaction"
)
assert.match(
  packRenewalSource,
  /succeededPaymentIntent[\s\S]*status: "SUCCEEDED"[\s\S]*RENEWAL_SETTLEMENT_FAILURE_MESSAGE/,
  "a Stripe-success/local-settlement failure must remain SUCCEEDED and stop auto-renew for manual review"
)

const membershipSettlementStart = source.indexOf(
  "const settlement = await db.$transaction",
  source.indexOf("export async function processDueClientMembershipRebilling")
)
const membershipSettlementEnd = source.indexOf(
  "charged += 1",
  membershipSettlementStart
)
const membershipSettlementSource = source.slice(
  membershipSettlementStart,
  membershipSettlementEnd
)
const membershipBookingLock = membershipSettlementSource.indexOf(
  "await lockFutureMembershipReservationBookings"
)
const membershipPaymentGuard = membershipSettlementSource.indexOf(
  "await lockAndReadRenewalPaymentForWrite"
)
const membershipGrantExpiry = membershipSettlementSource.indexOf(
  "await expireClientCreditGrants"
)
const membershipSucceededWrite = membershipSettlementSource.indexOf(
  "await tx.payment.update"
)
const membershipCreditGrant = membershipSettlementSource.indexOf(
  "await grantClientCredits"
)
const membershipPlanLock = membershipSettlementSource.indexOf(
  "await lockAndReadRenewalPlanForSettlement",
  membershipCreditGrant
)
const membershipPlanUpdate = membershipSettlementSource.indexOf(
  "await tx.clientBookingPlan.update",
  membershipPlanLock
)
assert.ok(
  membershipBookingLock >= 0 &&
    membershipPaymentGuard > membershipBookingLock &&
    membershipGrantExpiry > membershipPaymentGuard &&
    membershipSucceededWrite > membershipPaymentGuard &&
    membershipCreditGrant > membershipPaymentGuard,
  "membership settlement must preserve Booking-first ordering and guard Payment before grant/status writes"
)
assert.ok(
  membershipPlanLock > membershipCreditGrant &&
    membershipPlanUpdate > membershipPlanLock,
  "membership settlement must preserve Payment -> Grant -> Plan and keep manual cancellation terminal"
)
const membershipRebillingSource = source.slice(
  source.indexOf("export async function processDueClientMembershipRebilling"),
  source.indexOf("async function scheduleProviderBookingPlanCancellation")
)
const membershipIdentityRead = membershipRebillingSource.indexOf(
  "requireSucceededRenewalPaymentIntentIdentity"
)
const membershipIdentityPersist = membershipRebillingSource.indexOf(
  "await persistSucceededRenewalPaymentIdentity"
)
const membershipEntitlementSettlement = membershipRebillingSource.indexOf(
  "const settlement = await db.$transaction",
  membershipIdentityPersist
)
assert.ok(
  membershipIdentityRead >= 0 &&
    membershipIdentityPersist > membershipIdentityRead &&
    membershipEntitlementSettlement > membershipIdentityPersist,
  "membership PI and charge identity must be persisted before entitlement settlement"
)
assert.equal(
  source.match(/current_payment_id: payment\.id/g)?.length,
  2,
  "PACK and MEMBERSHIP PaymentIntents must carry the local payment hint"
)
assert.match(
  source,
  /async function persistSucceededRenewalPaymentIdentity[\s\S]*runGuardedRenewalPaymentWrite[\s\S]*status: "SUCCEEDED"[\s\S]*stripePaymentIntentId: input\.paymentIntentId[\s\S]*stripeChargeId: input\.stripeChargeId/,
  "provider identity persistence must run under the same refund-aware Payment lock"
)
assert.match(
  source,
  /if \(input\.planKind === "PACK"\)[\s\S]*lockAndReadRenewalPlanForSettlement[\s\S]*status: "billing"/,
  "a succeeded pack PI must durably claim the plan before settlement so it cannot be charged again"
)
assert.match(
  source,
  /async function recordAmbiguousRenewalProviderOutcome[\s\S]*currentPayment\.status === "SUCCEEDED"[\s\S]*status: "PROCESSING" as const[\s\S]*stopRenewalPlanAfterUnsafePayment/,
  "an ambiguous provider response must preserve success or remain processing and stop automatic retries"
)
assert.match(
  source,
  /async function hasSettledRenewalPaymentGrant[\s\S]*paymentId: input\.paymentId[\s\S]*clientBookingPlanId: input\.planId[\s\S]*clientCreditGrantId: grant\.id[\s\S]*delta: \{ gt: 0 \}/,
  "a recovered renewal is complete only with an exact positive grant-ledger attribution"
)
assert.match(
  source,
  /async function recordAmbiguousRenewalProviderOutcome[\s\S]*currentPayment\.status === "SUCCEEDED" &&[\s\S]*hasSettledRenewalPaymentGrant[\s\S]*return[\s\S]*stopRenewalPlanAfterUnsafePayment/,
  "an ambiguous caller response arriving after webhook settlement must not stop the recovered plan"
)
assert.ok(
  (source.match(/succeededPaymentIntent &&[\s\S]{0,220}hasSettledRenewalPaymentGrant/g) || [])
    .length >= 2,
  "PACK and MEMBERSHIP failure handlers must not undo a webhook settlement that won the race"
)

const renewalRecoveryStart = source.indexOf(
  "export async function recoverSucceededClientBookingPlanRenewalPayment"
)
const renewalRecoveryEnd = source.indexOf(
  "function settledRenewalPlanLifecycle",
  renewalRecoveryStart
)
const renewalRecoverySource = source.slice(
  renewalRecoveryStart,
  renewalRecoveryEnd
)
assert.ok(
  renewalRecoveryStart >= 0 && renewalRecoveryEnd > renewalRecoveryStart,
  "succeeded ambiguous renewals must have a durable recovery helper"
)
assert.doesNotMatch(
  renewalRecoverySource,
  /paymentIntents\.(?:create|retrieve|confirm)/,
  "renewal recovery must consume the webhook PaymentIntent and never create or confirm another charge"
)
assert.match(
  renewalRecoverySource,
  /paymentId = paymentIntent\.metadata\?\.paymentId[\s\S]*currentPaymentId = paymentIntent\.metadata\?\.current_payment_id[\s\S]*paymentId !== currentPaymentId/,
  "recovery must require both immutable local Payment hints to agree"
)
assert.match(
  renewalRecoverySource,
  /plan\.studioId !== studioId[\s\S]*plan\.clientId !== clientId[\s\S]*plan\.stripeProcessor !== context\.processor[\s\S]*plan\.stripeConnectedAccountId !== context\.accountScopeId/,
  "recovery must pin the plan to the exact studio, client, processor, and account"
)
assert.match(
  renewalRecoverySource,
  /currentPayment\.amount !== paymentIntent\.amount[\s\S]*currentPayment\.stripePaymentIntentId[\s\S]*currentPayment\.stripeChargeId[\s\S]*paymentUsingProviderIntent\.id !== paymentId/,
  "recovery must pin amount, PaymentIntent, charge, and provider uniqueness"
)
const recoveryBookingLock = renewalRecoverySource.indexOf(
  "await lockFutureMembershipReservationBookings"
)
const recoveryPaymentGuard = renewalRecoverySource.indexOf(
  "await lockAndReadRenewalPaymentForWrite"
)
const recoveryGrantLock = renewalRecoverySource.indexOf(
  'FROM "ClientCreditGrant" WHERE "paymentId"'
)
const recoveryGrant = renewalRecoverySource.indexOf(
  "const grantResult = await grantClientCredits"
)
const recoveryPlanLock = renewalRecoverySource.indexOf(
  "await lockAndReadRenewalPlanForSettlement",
  recoveryGrant
)
assert.ok(
  recoveryBookingLock >= 0 &&
    recoveryPaymentGuard > recoveryBookingLock &&
    recoveryGrantLock > recoveryPaymentGuard &&
    recoveryGrant > recoveryGrantLock &&
    recoveryPlanLock > recoveryGrant,
  "recovery must preserve Booking -> Payment -> Grant -> Plan lock ordering"
)
assert.match(
  renewalRecoverySource,
  /guard\.kind === "REFUND_CONFLICT"[\s\S]*RENEWAL_REFUND_CONFLICT_MESSAGE/,
  "a refund or unresolved refund must block recovered entitlements"
)
assert.match(
  renewalRecoverySource,
  /where: \{ paymentId \}[\s\S]*paymentGrants\.length > 1[\s\S]*kind: "ALREADY_SETTLED"/,
  "exact Payment-backed grants must make webhook replay idempotent"
)
assert.match(
  renewalRecoverySource,
  /paymentId: \{ not: paymentId \}[\s\S]*conflictingCycleGrant[\s\S]*kind: "IDENTITY_MISMATCH"/,
  "a membership interval already funded by another Payment must never receive duplicate credits"
)
assert.match(
  renewalRecoverySource,
  /source: "stripe_webhook_recovery"[\s\S]*paymentId,[\s\S]*clientBookingPlanId: planId/,
  "recovered credits must carry exact Payment, plan, grant, and ledger attribution"
)
const webhookSucceededStart = webhookSource.indexOf(
  "async function handlePaymentSucceeded"
)
const webhookRenewalRecovery = webhookSource.indexOf(
  "recoverSucceededClientBookingPlanRenewalPayment",
  webhookSucceededStart
)
const webhookPaymentLookup = webhookSource.indexOf(
  "resolveSucceededPaymentIntentPayment",
  webhookSucceededStart
)
assert.ok(
  webhookSucceededStart >= 0 &&
    webhookRenewalRecovery > webhookSucceededStart &&
    webhookPaymentLookup > webhookRenewalRecovery,
  "the success webhook must recover metadata-pinned renewals before lookup by persisted PaymentIntent ID"
)
assert.match(
  webhookSource.slice(webhookSucceededStart, webhookPaymentLookup),
  /if \(renewalRecovery\.handled\)[\s\S]*return/,
  "a handled renewal must not fall through to generic Payment success mutation"
)
assert.match(
  source,
  /const settledRows = await tx\.clientCreditLedger\.findMany[\s\S]*settledBookingIds[\s\S]*unsettledBookingIds[\s\S]*return activeBookingIds\.length/,
  "local settlement racing webhook recovery must count an already-settled future reservation"
)
assert.match(
  packRenewalSource,
  /existingPaymentGrants[\s\S]*existingPaymentGrant[\s\S]*if \(!existingPaymentGrant\) \{[\s\S]*grantClientCredits/,
  "local PACK settlement must not duplicate a grant recovered first by the webhook"
)
assert.match(
  membershipSettlementSource,
  /paymentId: payment\.id,[\s\S]*clientBookingPlanId: plan\.id,[\s\S]*startsAt: intervalStart[\s\S]*conflictingCycleGrant/,
  "local membership settlement must reuse only the exact Payment grant and reject a different funded attempt"
)
assert.match(
  packRenewalSource,
  /providerCallStarted = true[\s\S]*paymentIntents\.create[\s\S]*paymentIntent\.status === "processing"[\s\S]*recordAmbiguousRenewalProviderOutcome/,
  "PACK processing outcomes must be pinned and stopped instead of marked failed"
)
assert.match(
  packRenewalSource,
  /catch \(error\)[\s\S]*if \(providerCallStarted && !succeededPaymentIntent\)[\s\S]*recordAmbiguousRenewalProviderOutcome[\s\S]*provider_outcome_unknown/,
  "a thrown PACK provider call must not create an automatic new-key retry"
)
assert.match(
  membershipRebillingSource,
  /providerCallStarted = true[\s\S]*paymentIntents\.(?:retrieve|create)[\s\S]*catch \(error\)[\s\S]*if \(providerCallStarted && !succeededPaymentIntent\)[\s\S]*recordAmbiguousRenewalProviderOutcome[\s\S]*continue/,
  "an ambiguous membership provider call must stop instead of scheduling a new attempt key"
)
assert.match(
  source,
  /async function recordMembershipFailure[\s\S]*clientBookingPlan\.updateMany[\s\S]*autoRenew: true[\s\S]*status: \{ notIn: \["ending", "cancelled"\] \}/,
  "failure bookkeeping must not revive a manually stopped membership"
)
assert.doesNotMatch(
  source.slice(
    source.indexOf("export async function processDueClientMembershipRebilling"),
    source.indexOf("export async function cancelClientBookingPlan")
  ),
  /await db\.payment\.update/,
  "membership failure handling must not overwrite refund state outside the guarded transaction"
)

const providerCancellationStart = source.indexOf(
  "async function scheduleProviderBookingPlanCancellation"
)
const providerCancellationEnd = source.indexOf(
  "export async function cancelClientBookingPlan",
  providerCancellationStart
)
const providerCancellationSource = source.slice(
  providerCancellationStart,
  providerCancellationEnd
)
const providerRetrieve = providerCancellationSource.indexOf(
  "subscriptions.retrieve"
)
const providerUpdate = providerCancellationSource.indexOf(
  "subscriptions.update"
)
assert.match(
  providerCancellationSource,
  /!plan\.stripeConnectedAccountId[\s\S]*plan\.stripeProcessor !== STRIPE_PROCESSOR_PRIMARY &&[\s\S]*plan\.stripeProcessor !== STRIPE_PROCESSOR_BACKUP[\s\S]*!\/\^sub_\[A-Za-z0-9\]\+\$\/\.test\(plan\.stripeSubscriptionId\)/,
  "provider-backed cancellation must fail closed without pinned scope"
)
assert.match(
  providerCancellationSource,
  /runtime\.processor !== stripeProcessor[\s\S]*runtime\.accountScopeId !== plan\.stripeConnectedAccountId/,
  "provider cancellation must verify the pinned runtime identity"
)
assert.ok(
  providerRetrieve >= 0 && providerUpdate > providerRetrieve,
  "the exact subscription must be retrieved before cancel-at-period-end is requested"
)
assert.match(
  providerCancellationSource,
  /subscription\.status === "canceled"[\s\S]*subscription\.status === "incomplete_expired"[\s\S]*subscription\.cancel_at_period_end/,
  "provider cancellation must be idempotent for terminal and already-scheduled subscriptions"
)
assert.match(
  providerCancellationSource,
  /\{ cancel_at_period_end: true \}[\s\S]*!updated\.cancel_at_period_end/,
  "Stripe must confirm cancellation at period end before local flags change"
)

const clientCancellationSource = source.slice(
  source.indexOf("export async function cancelClientBookingPlan"),
  source.indexOf("export async function pauseClientBookingPlan")
)
assert.ok(
  clientCancellationSource.indexOf("await scheduleProviderBookingPlanCancellation") <
    clientCancellationSource.indexOf("const cancellation = await db.$transaction"),
  "provider cancellation must complete before local cancellation is committed"
)
assert.match(
  clientCancellationSource,
  /SELECT id FROM "ClientBookingPlan"[\s\S]*FOR UPDATE[\s\S]*const currentPlan = await tx\.clientBookingPlan\.findFirst/,
  "manual cancellation must lock and re-read the plan before changing terminal fields"
)
assert.match(
  membershipSyncSource,
  /const providerStopped =[\s\S]*subscription\.cancel_at_period_end \|\| Boolean\(subscription\.canceled_at\)[\s\S]*const shouldRemainStopped = providerStopped \|\| locallyStopped[\s\S]*status: shouldRemainStopped \? stoppedStatus : "active"[\s\S]*autoRenew: !shouldRemainStopped/,
  "subscription synchronization must not reactivate a locally or provider-stopped plan"
)

const cancellationStart = source.indexOf(
  "async function cancelFutureMembershipReservationBookings"
)
const cancellationEnd = source.indexOf(
  "function scheduleCancelledReservationJobs",
  cancellationStart
)
const cancellationSource = source.slice(cancellationStart, cancellationEnd)
const cancellationLock = cancellationSource.indexOf('SELECT id FROM "Booking"')
const authoritativeReread = cancellationSource.indexOf("const lockedReservations")
const settledDebitCheck = cancellationSource.indexOf("const settledDebit")
const exactDebitReversal = cancellationSource.indexOf(
  "await reverseClientCreditDebitForBooking"
)
const bookingCancellation = cancellationSource.indexOf(
  "const cancelled = await tx.booking.updateMany"
)
assert.ok(cancellationStart >= 0 && cancellationEnd > cancellationStart)
assert.match(
  cancellationSource,
  /bookingIds[\s\S]*\.sort\(\)[\s\S]*FOR UPDATE/,
  "future reservation cancellation should lock booking rows in deterministic order"
)
assert.ok(
  cancellationLock >= 0 &&
    authoritativeReread > cancellationLock &&
    settledDebitCheck > authoritativeReread &&
    exactDebitReversal > settledDebitCheck &&
    bookingCancellation > exactDebitReversal,
  "future reservation cancellation should lock, re-read, reverse a committed settlement debit, then cancel"
)
assert.match(
  cancellationSource,
  /reason: "membership_future_booking_settled"[\s\S]*delta: \{ lt: 0 \}/,
  "only a committed settlement debit should trigger exact credit reversal"
)

const scheduledPauseStart = source.indexOf(
  "const cancelledBookingIds = await db.$transaction",
  source.indexOf("const scheduledPause")
)
const scheduledPauseCancellation = source.indexOf(
  "await cancelFutureMembershipReservationBookings",
  scheduledPauseStart
)
const scheduledPauseGrantExpiry = source.indexOf(
  "await expireClientCreditGrants",
  scheduledPauseStart
)
assert.ok(
  scheduledPauseCancellation >= 0 &&
    scheduledPauseGrantExpiry > scheduledPauseCancellation,
  "scheduled pause should lock/cancel reservations before any grant expiry mutation"
)

assert.match(bookPage, /still fails after retries/, "booking page should explain future reservations are released after retries")
assert.match(embedPage, /still fails after retries/, "embed booking page should explain future reservations are released after retries")
assert.match(cronInventory, /days 3, 5, and 7/, "cron inventory should document the retry policy")

console.log("Membership rebilling retry logic passed")
