import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  assessOwnerUnsettledPaymentRefund,
  OWNER_UNSETTLED_REFUND_CONFIRMATION,
  ownerUnsettledRefundOperationKey,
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
assert.match(pageSource, /Only continue for the duplicate charge you intend to return/)
assert.match(pageSource, /confirmation: "REFUND_FULL_UNSETTLED_PAYMENT"/)
assert.match(pageSource, /Refund full amount/)

console.log("Owner unsettled payment refund safety checks passed")
