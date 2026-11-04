import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  CheckoutContractError,
  assertHostedCheckoutUrl,
  createCheckoutAccessToken,
  createCheckoutEnvelope,
  parseCheckoutClientCapabilities,
  selectCheckoutPresentation,
  verifyCheckoutAccessToken,
  type CheckoutPresentation,
} from "../../src/lib/payments/checkout-contract"

const secret = "checkout-test-secret-that-is-at-least-thirty-two-bytes"
const now = new Date("2026-08-04T12:00:00.000Z")
const token = createCheckoutAccessToken({
  checkoutId: "payment_1",
  purpose: "BOOKING",
  action: "STATUS",
  expiresAt: new Date("2026-08-04T13:00:00.000Z"),
  secret,
  now,
})
assert.deepEqual(verifyCheckoutAccessToken({ token, secret, expectedAction: "STATUS", now }), {
  version: 1,
  checkoutId: "payment_1",
  purpose: "BOOKING",
  action: "STATUS",
  expiresAt: 1785848400,
})
assert.throws(
  () => verifyCheckoutAccessToken({ token: `${token}x`, secret, expectedAction: "STATUS", now }),
  CheckoutContractError
)
assert.throws(
  () => verifyCheckoutAccessToken({ token, secret, expectedAction: "COMPLETE", now }),
  CheckoutContractError
)
assert.throws(
  () => verifyCheckoutAccessToken({ token, secret, expectedAction: "STATUS", now: new Date("2026-08-04T13:00:00.000Z") }),
  /expired/
)

assert.equal(
  assertHostedCheckoutUrl({
    provider: "STRIPE",
    url: "https://checkout.stripe.com/c/pay/test",
    allowedOrigins: ["https://checkout.stripe.com"],
  }),
  "https://checkout.stripe.com/c/pay/test"
)
assert.throws(
  () => assertHostedCheckoutUrl({
    provider: "STRIPE",
    url: "https://evil.example/steal",
    allowedOrigins: ["https://checkout.stripe.com"],
  }),
  /not allow-listed/
)

const hosted = {
  kind: "HOSTED_REDIRECT" as const,
  url: "https://current.test/pay/payment_1",
  expiresAt: null,
}
const native: CheckoutPresentation = {
  kind: "NATIVE_STRIPE",
  intent: "PAYMENT",
  clientSecret: "pi_secret",
  customerId: "cus_test",
  ephemeralKeySecret: "ephkey_test",
  publishableKey: "pk_test",
  stripeAccountId: "acct_test",
  merchantDisplayName: "Studio One",
  returnUrl: "current://payment-return",
  fallback: hosted,
}
assert.equal(
  selectCheckoutPresentation({
    available: native,
    capabilities: parseCheckoutClientCapabilities("native_stripe_v1"),
  }).kind,
  "NATIVE_STRIPE"
)
assert.equal(
  selectCheckoutPresentation({
    available: native,
    capabilities: parseCheckoutClientCapabilities(null),
  }).kind,
  "HOSTED_REDIRECT"
)

assert.doesNotThrow(() => createCheckoutEnvelope({
  version: 1,
  checkoutId: "payment_1",
  provider: "STRIPE",
  purpose: "BOOKING",
  status: "REQUIRES_ACTION",
  amount: { minor: 2500, currency: "eur" },
  presentation: native,
  presentUrl: "https://current.test/payments/checkouts/payment_1",
  statusUrl: "https://current.test/api/payments/payment_1/status",
  completeUrl: "https://current.test/api/payments/payment_1/complete",
  abandonUrl: "https://current.test/api/payments/payment_1/abandon",
  cancelUrl: "https://current.test/payment-cancelled",
}))
assert.throws(() => createCheckoutEnvelope({
  version: 1,
  checkoutId: "payment_1",
  provider: "STRIPE",
  purpose: "BOOKING",
  status: "SUCCEEDED",
  amount: { minor: 2500, currency: "eur" },
  presentation: hosted,
  presentUrl: "https://current.test/payments/checkouts/payment_1",
  statusUrl: "https://current.test/status",
  completeUrl: "https://current.test/complete",
  abandonUrl: "https://current.test/abandon",
  cancelUrl: null,
}), /Terminal/)

const embeddedClient = readFileSync(
  join(process.cwd(), "src/components/payments/provider-embedded-checkout.tsx"),
  "utf8"
)
assert.match(
  embeddedClient,
  /components=buttons,card-fields,applepay,googlepay/,
  "PayPal must load its account wallet, card fields, Apple Pay and Google Pay components"
)
assert.match(embeddedClient, /paypal\.Applepay\(\)|paypal\.Applepay/)
assert.match(embeddedClient, /paypal\.Googlepay\(\)|paypal\.Googlepay/)
assert.match(embeddedClient, /confirmed\.status === "PAYER_ACTION_REQUIRED"/)
assert.match(embeddedClient, /configuredAmountMinor === checkoutAmount\.minor/)
assert.match(embeddedClient, /onPaymentMethodsLoad: \(\) => methodsHere/)
assert.match(embeddedClient, /\["card", "apple_pay", "google_pay"\]/)
// SumUp leaves Apple Pay out only where its payment address says so (see
// scripts/tests/sumup-payment-host-logic.ts); otherwise every method stays.
assert.match(
  embeddedClient,
  /const methodsHere = applePayHandoff\s*\?\s*allowedPaymentMethods\.filter\(\(method\) => method !== "apple_pay"\)\s*:\s*allowedPaymentMethods/
)

console.log("provider-neutral checkout contract logic passed")
