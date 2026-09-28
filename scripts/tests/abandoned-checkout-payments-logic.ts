import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  ABANDONED_CHECKOUT_MIN_AGE_MS,
  classifyPendingStripePayment,
  isAbandonedPaymentIntentStatus,
  isPastAbandonedCheckoutGrace,
  isVaultSubscriptionIntent,
} from "../../src/lib/abandoned-checkout-payments"

// --- Stripe state → outcome ------------------------------------------------------
assert.equal(classifyPendingStripePayment({ status: "requires_payment_method", amountReceived: 0 }), "ABANDONED")
assert.equal(classifyPendingStripePayment({ status: "canceled", amountReceived: 0 }), "ABANDONED")
assert.equal(classifyPendingStripePayment({ status: "succeeded", amountReceived: 6000 }), "SUCCEEDED_UNRECORDED")
// Money received is never "abandoned", whatever the status says.
assert.equal(classifyPendingStripePayment({ status: "canceled", amountReceived: 100 }), "OTHER")
// In-flight or customer-action states need a person, never an automatic close.
for (const status of ["requires_action", "requires_confirmation", "processing", "requires_capture"]) {
  assert.equal(classifyPendingStripePayment({ status, amountReceived: 0 }), "OTHER", status)
  assert.equal(isAbandonedPaymentIntentStatus(status), false, status)
}
assert.equal(isAbandonedPaymentIntentStatus("UNKNOWN"), false)
// Vault subscription checkouts are never closed: a late payment could not be recorded.
assert.equal(
  classifyPendingStripePayment({ status: "requires_payment_method", amountReceived: 0, metadataType: "vault_subscription" }),
  "OTHER"
)
assert.equal(classifyPendingStripePayment({ status: "canceled", amountReceived: 0, metadataType: "booking" }), "ABANDONED")
assert.equal(isVaultSubscriptionIntent("vault_subscription"), true)
assert.equal(isVaultSubscriptionIntent(null), false)

// --- 48-hour grace ---------------------------------------------------------------
const now = Date.parse("2026-09-25T12:00:00.000Z")
assert.equal(isPastAbandonedCheckoutGrace(new Date(now - ABANDONED_CHECKOUT_MIN_AGE_MS), now), true)
assert.equal(isPastAbandonedCheckoutGrace(new Date(now - ABANDONED_CHECKOUT_MIN_AGE_MS + 1), now), false)
assert.equal(isPastAbandonedCheckoutGrace("not a date", now), false)

// --- Wiring guards -----------------------------------------------------------------
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")
const script = read("scripts/close-abandoned-checkout-payments.ts")
const route = read("src/app/api/studio/clients/[clientId]/payments/[paymentId]/provider/route.ts")
const loader = read("src/lib/reporting/entity-loaders.ts")
const page = read("src/app/(dashboard)/studio/clients/[clientId]/page.tsx")

// The script and the staff page read Stripe through the same helper.
assert.match(script, /retrieveStripePaymentIntentSnapshot/)
assert.match(route, /retrieveStripePaymentIntentSnapshot\(payment\)/)
assert.doesNotMatch(route, /async function providerPaymentSnapshot/)

// Dry run is a read-only transaction; apply needs an approved report and a count.
assert.match(script, /SET TRANSACTION READ ONLY/)
assert.match(script, /--apply needs --expect/)
// The only write is PENDING → FAILED with the fixed message, guarded on status.
assert.match(script, /status: "PENDING",\s*stripePaymentIntentId: row\.paymentIntentId,\s*\},\s*data: \{\s*status: "FAILED",\s*failureMessage: ABANDONED_CHECKOUT_FAILURE_MESSAGE,\s*\}/)
// It never grants credits, creates bookings, refunds or cancels anything in Stripe.
assert.doesNotMatch(script, /creditGrant\.create|creditLedger\.create|booking\.create|refunds\.create|paymentIntents\.cancel|\$executeRaw\s*`|\.update\(\{/)

// Closed abandoned checkouts stay off the client payment list (with a NULL-safe filter).
assert.match(loader, /\{ failureMessage: null \},\s*\{ failureMessage: \{ not: ABANDONED_CHECKOUT_FAILURE_MESSAGE \} \}/)
// The staff page does not hide pending rows by itself: it has no linked-record data, so
// it could hide a held seat, and checking pending rows first pushed refund checks out.
assert.doesNotMatch(page, /isOldAbandonedCheckout|isAbandonedPaymentIntentStatus/)
// Special-offer holds count as linked records, like promotion redemptions.
assert.match(script, /payment\.specialOfferRedemption,/)

console.log("Abandoned checkout payment logic: ok")
