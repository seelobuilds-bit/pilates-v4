import assert from "node:assert/strict"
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

console.log("Stripe subscription invoice logic passed")
