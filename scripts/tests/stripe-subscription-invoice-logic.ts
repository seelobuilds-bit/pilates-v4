import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type Stripe from "stripe"
import {
  paymentIntentIdFromClientSecret,
  resolveSubscriptionInvoicePaymentIntent,
  subscriptionLatestInvoiceId,
} from "../../src/lib/stripe-subscription-invoice"

function invoice(fields: Record<string, unknown>) {
  return fields as unknown as Stripe.Invoice
}

assert.equal(
  paymentIntentIdFromClientSecret("pi_test_123_secret_abc"),
  "pi_test_123",
  "payment intent ids should be parsed from Stripe client secrets"
)

assert.equal(
  paymentIntentIdFromClientSecret("seti_test_123_secret_abc"),
  null,
  "setup intent client secrets must not be treated as payment intents"
)

assert.equal(subscriptionLatestInvoiceId("in_123"), "in_123")
assert.equal(subscriptionLatestInvoiceId(invoice({ id: "in_expanded" })), "in_expanded")
assert.equal(subscriptionLatestInvoiceId(null), null)

assert.deepEqual(
  resolveSubscriptionInvoicePaymentIntent(invoice({
    id: "in_expanded",
    payment_intent: {
      id: "pi_expanded",
      client_secret: "pi_expanded_secret_123",
    },
  })),
  {
    id: "pi_expanded",
    clientSecret: "pi_expanded_secret_123",
    source: "expanded_payment_intent",
  },
  "expanded invoice payment_intent should remain the preferred source"
)

assert.deepEqual(
  resolveSubscriptionInvoicePaymentIntent(invoice({
    id: "in_confirmation_secret",
    confirmation_secret: {
      type: "payment_intent",
      client_secret: "pi_from_confirmation_secret_456",
    },
  })),
  {
    id: "pi_from_confirmation",
    clientSecret: "pi_from_confirmation_secret_456",
    source: "confirmation_secret",
  },
  "Stripe invoice confirmation_secret should unlock subscription PaymentIntent confirmation"
)

assert.equal(
  resolveSubscriptionInvoicePaymentIntent(invoice({
    id: "in_setup_intent",
    confirmation_secret: {
      type: "setup_intent",
      client_secret: "seti_test_123_secret_abc",
    },
  })),
  null,
  "non-payment-intent confirmation secrets should stay blocked"
)

const webhookRoute = readFileSync(
  join(process.cwd(), "src/app/api/webhooks/stripe/route.ts"),
  "utf8"
)
const creditLifecycle = readFileSync(
  join(process.cwd(), "src/lib/location-scoped-credits.ts"),
  "utf8"
)
const handlerStart = webhookRoute.indexOf(
  "async function handleClassBookingSubscriptionInvoicePayment"
)
const handlerEnd = webhookRoute.indexOf(
  "async function handleSubscriptionUpdated",
  handlerStart
)
assert.ok(handlerStart >= 0 && handlerEnd > handlerStart)
const classInvoiceHandler = webhookRoute.slice(handlerStart, handlerEnd)

assert.doesNotMatch(
  classInvoiceHandler,
  /client\.update\([\s\S]*credits:\s*\{\s*increment:/,
  "a paid invoice fallback must never increment the legacy raw credit cache directly"
)
assert.match(
  classInvoiceHandler,
  /pg_advisory_xact_lock\(hashtext\([\s\S]*stripePaymentIntentId: paymentIntentId/,
  "the first webhook delivery must serialize Payment creation by provider identity"
)

const paymentLockIndex = classInvoiceHandler.indexOf('FROM "Payment" WHERE id = ${paymentId} FOR UPDATE')
const refundReadIndex = classInvoiceHandler.indexOf("tx.paymentRefund.findMany")
const paymentSuccessIndex = classInvoiceHandler.indexOf('status: "SUCCEEDED"')
const fallbackGrantIndex = classInvoiceHandler.indexOf("await grantClientCredits")
const bookingCreateIndex = classInvoiceHandler.indexOf("await tx.booking.create")

assert.ok(paymentLockIndex >= 0, "invoice settlement must lock its exact Payment row")
assert.ok(refundReadIndex > paymentLockIndex, "refund rows must be read only after Payment is locked")
assert.ok(
  paymentSuccessIndex > refundReadIndex,
  "refund state must be inspected before provider success can be persisted"
)
assert.ok(
  fallbackGrantIndex > refundReadIndex && bookingCreateIndex > refundReadIndex,
  "neither fallback credits nor bookings may settle before refund checks"
)
assert.match(
  classInvoiceHandler,
  /currentPayment\.status === "REFUNDED"[\s\S]*currentPayment\.status === "PARTIALLY_REFUNDED"[\s\S]*refund\.status !== "FAILED" && refund\.status !== "CANCELED"/,
  "refunded, partially refunded, and unresolved refund states must all fail closed"
)
assert.match(
  classInvoiceHandler,
  /currentPayment\.studioId !== studioId[\s\S]*currentPayment\.clientId !== clientId[\s\S]*currentPayment\.stripePaymentIntentId !== paymentIntentId[\s\S]*currentPayment\.stripeProcessor !== context\.processor[\s\S]*currentPayment\.stripeConnectedAccountId !== context\.accountScopeId/,
  "the locked Payment must remain pinned to the exact tenant and Stripe account"
)
assert.match(
  classInvoiceHandler,
  /where: \{ stripeSubscriptionId: subscription\.id \}[\s\S]*linkedPlan\.studioId !== studioId[\s\S]*linkedPlan\.clientId !== clientId[\s\S]*linkedPlan\.stripeProcessor !== context\.processor[\s\S]*linkedPlan\.stripeConnectedAccountId !== context\.accountScopeId/,
  "a fallback credit may link only to the exact account-scoped provider plan"
)
assert.match(
  classInvoiceHandler,
  /existingPaymentBooking[\s\S]*existingPaymentGrant[\s\S]*existingPaymentCreditLedger[\s\S]*kind: "PAYMENT_REPLAY"/,
  "payment-linked booking, grant, or ledger evidence must make webhook replay idempotent"
)
assert.match(
  classInvoiceHandler,
  /const wasAlreadySucceeded = currentPayment\.status === "SUCCEEDED"[\s\S]*kind: "UNATTRIBUTED_LEGACY_REPLAY"/,
  "legacy succeeded payments without attribution must fail closed instead of duplicating raw credits"
)
assert.match(
  classInvoiceHandler,
  /grantClientCredits\(tx,[\s\S]*paymentId: currentPayment\.id,[\s\S]*clientBookingPlanId: linkedPlan\?\.id \|\| null/,
  "fallback credits must create a payment-backed grant and ledger link"
)
assert.match(
  classInvoiceHandler,
  /if \(!targetSession\)[\s\S]*grantFallbackCredit\("no_session"\)[\s\S]*if \(duplicate\) return grantFallbackCredit\("duplicate_booking"\)[\s\S]*activeBookingsCount >= targetSession\.capacity[\s\S]*grantFallbackCredit\("class_full"\)/,
  "no-session, duplicate-booking, and full-class fallbacks must share the exact payment-backed grant path"
)
assert.match(
  classInvoiceHandler,
  /paymentId: currentPayment\.id,[\s\S]*cashPaidAmountMinor: amountMinor/,
  "a booked class must preserve exact payment and seat-level cash allocation"
)
assert.match(
  classInvoiceHandler,
  /ClientCreditGrantKind\.MEMBERSHIP/,
  "the fallback entitlement must be a revocable membership credit grant"
)
assert.match(
  creditLifecycle,
  /revokeUnusedCreditsForFullyRefundedPayment[\s\S]*paymentId: input\.paymentId[\s\S]*status: "REFUNDED"[\s\S]*remainingCredits: 0/,
  "full-refund reconciliation must revoke unused payment-linked fallback credits"
)
assert.match(
  webhookRoute,
  /Failed class subscription handling:[\s\S]*Let Stripe retry[\s\S]*throw error/,
  "transient settlement failures must return a webhook error so Stripe retries idempotently"
)

console.log("Stripe subscription invoice logic passed")
