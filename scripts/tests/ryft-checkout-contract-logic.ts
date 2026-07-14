import assert from "node:assert/strict"
import {
  buildConfirmationBody,
  classifyRyftPaymentStatus,
  parseProviderPaymentReference,
  parseProviderPaymentSession,
} from "../../src/components/payments/provider-checkout-contract"

const ryft = parseProviderPaymentSession({
  provider: "RYFT",
  paymentType: "Recurring",
  paymentSessionId: "ps_test_123",
  clientSecret: "ps_test_123_secret_abc",
  publicKey: "pk_sandbox_123",
  accountId: "ac_123",
  paymentId: "local_payment_123",
  merchantName: "Test Studio",
  merchantCountryCode: "gb",
})

assert.deepEqual(ryft, {
  provider: "RYFT",
  paymentType: "Recurring",
  paymentSessionId: "ps_test_123",
  clientSecret: "ps_test_123_secret_abc",
  publicKey: "pk_sandbox_123",
  accountId: "ac_123",
  paymentId: "local_payment_123",
  merchantName: "Test Studio",
  merchantCountryCode: "GB",
})

const neutralRyft = parseProviderPaymentSession({
  provider: "RYFT",
  paymentType: "Standard",
  providerPaymentSessionId: "ps_neutral_123",
  clientSecret: "ps_neutral_123_secret_abc",
  publicKey: "pk_sandbox_123",
  paymentId: "local_payment_neutral",
})
assert.equal(neutralRyft.provider, "RYFT")
assert.equal(neutralRyft.paymentSessionId, "ps_neutral_123")
assert.equal(neutralRyft.paymentType, "Standard")

const stripe = parseProviderPaymentSession({
  provider: "STRIPE",
  clientSecret: "pi_123_secret_abc",
  publishableKey: "pk_test_123",
  connectedAccountId: "acct_123",
  paymentId: "local_payment_456",
})

assert.equal(stripe.provider, "STRIPE", "explicit emergency Stripe responses remain supported")

assert.throws(
  () => parseProviderPaymentSession({ clientSecret: "secret", publishableKey: "pk", paymentId: "local" }),
  /identify its payment provider/,
  "provider-less responses must fail closed instead of silently opening Stripe"
)

assert.throws(
  () => parseProviderPaymentSession({ provider: "RYFT", paymentType: "Standard", clientSecret: "secret", publicKey: "pk", paymentId: "local" }),
  /Payment Session ID/,
  "Ryft responses without the immutable provider session reference must be rejected"
)

assert.throws(
  () => parseProviderPaymentSession({ provider: "RYFT", paymentSessionId: "ps", clientSecret: "secret", publicKey: "pk", paymentId: "local" }),
  /Payment Session type/,
  "Ryft responses without the server-selected payment type must be rejected"
)

assert.throws(
  () => parseProviderPaymentSession({ provider: "RYFT", paymentType: "Future", paymentSessionId: "ps", clientSecret: "secret", publicKey: "pk", paymentId: "local" }),
  /Unsupported Ryft payment type/,
  "unknown Ryft payment types must fail closed"
)

assert.throws(
  () => parseProviderPaymentSession({ provider: "OTHER", clientSecret: "secret", paymentId: "local" }),
  /Unsupported payment provider/,
  "unknown providers must never silently fall back to Stripe"
)

const savedReference = parseProviderPaymentReference(
  { provider: "RYFT", paymentSessionId: "ps_saved_123" },
  "RYFT",
  "local_payment_123"
)
assert.deepEqual(savedReference, {
  provider: "RYFT",
  providerPaymentId: "ps_saved_123",
  paymentId: "local_payment_123",
})

assert.throws(
  () => parseProviderPaymentReference({ provider: "OTHER", providerPaymentId: "pay_123" }, "RYFT", "local"),
  /Unsupported payment provider/,
  "saved-card responses from an unknown provider must be rejected"
)

assert.deepEqual(buildConfirmationBody(savedReference, { trackingCode: "track_123" }), {
  provider: "RYFT",
  providerPaymentId: "ps_saved_123",
  paymentReference: "ps_saved_123",
  paymentSessionId: "ps_saved_123",
  paymentId: "local_payment_123",
  trackingCode: "track_123",
})

assert.equal(classifyRyftPaymentStatus("Captured"), "SUCCEEDED")
assert.equal(classifyRyftPaymentStatus("Approved"), "PROCESSING")
assert.equal(classifyRyftPaymentStatus("Processing"), "PROCESSING")
assert.equal(classifyRyftPaymentStatus("PendingAction"), "ACTION_REQUIRED")
assert.equal(classifyRyftPaymentStatus("PendingPayment"), "RETRYABLE")
assert.equal(classifyRyftPaymentStatus("Voided"), "FAILED")
assert.equal(classifyRyftPaymentStatus(undefined), "FAILED")

console.log("ryft checkout contract logic passed")
