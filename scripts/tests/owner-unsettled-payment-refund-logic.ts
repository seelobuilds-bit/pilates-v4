import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  assessOwnerSettledStripePaymentRefund,
  assessOwnerUnsettledPaymentRefund,
  OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION,
  OWNER_UNSETTLED_REFUND_CONFIRMATION,
  ownerSettledStripeRefundOperationKey,
  ownerUnsettledRefundOperationKey,
  type OwnerSettledStripeLocalPayment,
  type OwnerUnsettledLocalPayment,
  type OwnerUnsettledProviderPayment,
} from "../../src/lib/owner-unsettled-payment-refund"

const local: OwnerUnsettledLocalPayment = {
  id: "payment_emer_duplicate",
  amount: 6_000,
  currency: "eur",
  status: "PENDING",
  origin: "BOOKING",
  stripeProcessor: "BACKUP",
  stripePaymentIntentId: "pi_emer_duplicate",
  stripeConnectedAccountId: "acct_backup",
  bookingCount: 0,
  creditGrantCount: 0,
  creditLedgerCount: 0,
  refunds: [],
}

const provider: OwnerUnsettledProviderPayment = {
  id: "pi_emer_duplicate",
  status: "succeeded",
  amount: 6_000,
  amountReceived: 6_000,
  currency: "eur",
  chargeId: "ch_emer_duplicate",
  amountRefunded: 0,
  hasRefundInFlight: false,
}

assert.deepEqual(assessOwnerUnsettledPaymentRefund(local, provider), {
  displayStatus: "CHARGED",
  refundEligible: true,
  refundBlockedReason: null,
})

for (const [label, payment] of [
  ["settled payment", { ...local, status: "SUCCEEDED" }],
  ["payment with a booking", { ...local, bookingCount: 1 }],
  ["payment with linked credits", { ...local, creditGrantCount: 1 }],
  ["payment with linked ledger", { ...local, creditLedgerCount: 1 }],
  ["primary processor payment", { ...local, stripeProcessor: "PRIMARY" }],
  ["payment with an active refund", { ...local, refunds: [{ status: "PENDING" }] }],
] as Array<[string, OwnerUnsettledLocalPayment]>) {
  const result = assessOwnerUnsettledPaymentRefund(payment, provider)
  assert.equal(result.refundEligible, false, `${label} must not expose the narrow refund action`)
  assert.ok(result.refundBlockedReason, `${label} must explain why it is blocked`)
}

const amountMismatch = assessOwnerUnsettledPaymentRefund(local, {
  ...provider,
  amountReceived: 5_999,
})
assert.equal(amountMismatch.refundEligible, false)
assert.match(amountMismatch.refundBlockedReason || "", /captured amount/)

const alreadyRefunded = assessOwnerUnsettledPaymentRefund(local, {
  ...provider,
  amountRefunded: 6_000,
})
assert.equal(alreadyRefunded.displayStatus, "REFUNDED")
assert.equal(alreadyRefunded.refundEligible, false)

const providerRefundInFlight = assessOwnerUnsettledPaymentRefund(local, {
  ...provider,
  hasRefundInFlight: true,
})
assert.equal(providerRefundInFlight.refundEligible, false)
assert.match(providerRefundInFlight.refundBlockedReason || "", /refund in progress/)

const incompleteAttempt = assessOwnerUnsettledPaymentRefund(local, {
  ...provider,
  status: "requires_payment_method",
  amountReceived: 0,
  chargeId: null,
})
assert.equal(incompleteAttempt.displayStatus, "REQUIRES PAYMENT METHOD")
assert.equal(incompleteAttempt.refundEligible, false)
assert.match(incompleteAttempt.refundBlockedReason || "", /has not confirmed.*succeeded/)

assert.equal(
  ownerUnsettledRefundOperationKey(local.id),
  ownerUnsettledRefundOperationKey(local.id),
  "refund retries must reuse the exact logical operation key"
)
assert.equal(OWNER_UNSETTLED_REFUND_CONFIRMATION, "REFUND_FULL_UNSETTLED_PAYMENT")

const settledLocal: OwnerSettledStripeLocalPayment = {
  ...local,
  status: "SUCCEEDED",
  bookingCount: 1,
  creditGrants: [],
}
assert.deepEqual(assessOwnerSettledStripePaymentRefund(settledLocal, provider), {
  displayStatus: "CHARGED",
  refundEligible: true,
  refundBlockedReason: null,
})
assert.equal(
  assessOwnerSettledStripePaymentRefund(
    { ...settledLocal, bookingCount: 2 },
    provider
  ).refundEligible,
  false,
  "multi-booking Stripe payments require a narrower refund decision"
)
assert.equal(
  assessOwnerSettledStripePaymentRefund(
    {
      ...settledLocal,
      creditGrants: [
        { status: "ACTIVE", totalCredits: 5, remainingCredits: 4 },
      ],
    },
    provider
  ).refundEligible,
  false,
  "a Stripe payment with spent credits must not expose the full refund action"
)
assert.equal(
  ownerSettledStripeRefundOperationKey(local.id),
  ownerSettledStripeRefundOperationKey(local.id),
  "settled Stripe refund retries must reuse the exact logical operation key"
)
assert.equal(
  OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION,
  "REFUND_FULL_STRIPE_PAYMENT"
)

const routePath = path.join(
  process.cwd(),
  "src/app/api/studio/clients/[clientId]/payments/[paymentId]/provider/route.ts"
)
const routeSource = readFileSync(routePath, "utf8")
assert.match(routeSource, /requireOwnerStudioAccess\(\)/)
assert.match(routeSource, /isDemoStudioId\(auth\.studioId\)/)
assert.match(
  routeSource,
  /id: input\.paymentId,[\s\S]*studioId: input\.studioId,[\s\S]*clientId: input\.clientId/,
  "provider reads must be scoped to the authenticated studio and exact client"
)
assert.match(routeSource, /SELECT id FROM "Payment"[\s\S]*FOR UPDATE/)
assert.match(routeSource, /reservePaymentRefundAttempt\(tx,/)
assert.match(routeSource, /executeReservedPaymentRefund\(reservation\.attempt\.id\)/)
assert.match(routeSource, /OWNER_UNSETTLED_REFUND_CONFIRMATION/)
assert.match(
  routeSource,
  /isProviderNeutralPayment\(payment\)[\s\S]*providerNeutralPaymentResponse\(payment\)/,
  "provider-neutral payments must be verified through their pinned provider account"
)
assert.match(
  routeSource,
  /requiredCapability: "FULL_REFUNDS"[\s\S]*execution\.adapter\.retrievePayment/,
  "owner refunds must require the provider's verified refund capability and exact payment read"
)
assert.match(
  routeSource,
  /providerStatus === "SUCCEEDED" \|\|[\s\S]*providerStatus === "UNKNOWN" && payment\.status === "SUCCEEDED"[\s\S]*\? "CHARGED"/,
  "a locally settled provider charge must not display UNKNOWN merely because used entitlements block a new refund check"
)
assert.match(
  routeSource,
  /REFUND_FULL_PROVIDER_PAYMENT[\s\S]*requestPaymentRefund\([\s\S]*owner-provider-full-refund:/,
  "provider-neutral owner refunds must use the idempotent provider refund ledger"
)
assert.match(
  routeSource,
  /PAYMENT_REFUND_SOURCE_BOOKING_CANCELLATION[\s\S]*finalizeProviderBookingCancellationRefund/,
  "a provider refund for one linked booking must cancel that exact booking only after refund success"
)
assert.match(
  routeSource,
  /OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION[\s\S]*ownerSettledStripeRefundOperationKey[\s\S]*requestPaymentRefund/,
  "settled backup and primary Stripe payments must use the durable refund ledger"
)
assert.match(
  routeSource,
  /ownerSettledStripeRefundOperationKey[\s\S]*finalizeSucceededBookingCancellationRefund/,
  "a settled Stripe refund must immediately finalize its exact linked booking"
)
// The route reads Stripe through the shared snapshot helper (also used by the
// abandoned-checkout clean-up script).
assert.match(routeSource, /retrieveStripePaymentIntentSnapshot\(payment\)/)
const snapshotSource = readFileSync(
  path.join(process.cwd(), "src/lib/stripe-payment-intent-snapshot.ts"),
  "utf8"
)
assert.match(
  snapshotSource,
  /paymentIntent\.status !== "succeeded"[\s\S]*chargeId: null[\s\S]*amountRefunded: 0[\s\S]*hasRefundInFlight: false/,
  "incomplete Stripe attempts must return provider status without requiring a captured charge"
)

const pagePath = path.join(
  process.cwd(),
  "src/app/(dashboard)/studio/clients/[clientId]/page.tsx"
)
const pageSource = readFileSync(pagePath, "utf8")
assert.match(pageSource, /displayStatus === "CHARGED"/)
assert.match(pageSource, /Stripe confirms this payment was charged/)
assert.match(pageSource, /Only continue for the duplicate unsettled charge you intend to return/)
assert.match(pageSource, /"REFUND_FULL_PROVIDER_PAYMENT"[\s\S]*"REFUND_FULL_UNSETTLED_PAYMENT"/)
assert.match(pageSource, /"REFUND_FULL_STRIPE_PAYMENT"/)
assert.match(
  pageSource,
  /\["PENDING", "SUCCEEDED"\]\.includes\(payment\.status\)[\s\S]*stripePaymentIntentId/,
  "the studio UI must verify settled pinned Stripe payments before exposing refunds"
)
assert.match(pageSource, /cancels the linked booking when applicable and revokes unused credits/)
assert.match(pageSource, /<DialogTitle>Refund full payment\?<\/DialogTitle>/)
assert.match(pageSource, /A confirmed refund cannot be undone/)
assert.match(pageSource, /processor status could not be verified/i)
assert.match(pageSource, /Refund full amount/)
assert.doesNotMatch(
  pageSource,
  /href=\{payment\.receiptUrl \|\| stripeDashboardUrl \|\| "#"\}/,
  "provider-neutral refunds must not render a dead Review in Stripe link"
)
assert.match(
  pageSource,
  /fetch\(`\/api\/studio\/clients\/\$\{resolvedParams\.clientId\}\?\$\{params\.toString\(\)\}`, \{[\s\S]*cache: "no-store"/,
  "owner payment and booking history must not reuse stale browser cache after a live refund"
)

console.log("Owner unsettled payment refund safety checks passed")
