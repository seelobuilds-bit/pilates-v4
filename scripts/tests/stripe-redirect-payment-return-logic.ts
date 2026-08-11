import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  buildStripePaymentReturnUrl,
  parseStripePaymentReturnKind,
  parseStripePaymentReturnSource,
  stripePaymentConfirmationPath,
  stripePaymentReturnDestination,
} from "../../src/lib/stripe-payment-return"

assert.equal(
  buildStripePaymentReturnUrl({
    origin: "https://staging.thecurrent.app/",
    subdomain: "river flow",
    paymentId: "payment_123",
    kind: "booking",
    source: "book",
  }),
  "https://staging.thecurrent.app/river%20flow/payment-return?payment_id=payment_123&checkout_intent=booking&return_source=book"
)

assert.equal(parseStripePaymentReturnKind("booking"), "booking")
assert.equal(parseStripePaymentReturnKind("credits"), "credits")
assert.equal(parseStripePaymentReturnKind("subscription"), "subscription")
assert.equal(parseStripePaymentReturnKind("refund"), null)
assert.equal(parseStripePaymentReturnSource("embed"), "embed")
assert.equal(parseStripePaymentReturnSource("unexpected"), "book")

assert.equal(
  stripePaymentConfirmationPath("riverflow", "booking"),
  "/api/booking/riverflow/confirm-payment"
)
assert.equal(
  stripePaymentConfirmationPath("riverflow", "credits"),
  "/api/booking/riverflow/confirm-credit-purchase"
)
assert.equal(
  stripePaymentConfirmationPath("riverflow", "subscription"),
  "/api/booking/riverflow/confirm-subscription"
)
assert.equal(stripePaymentReturnDestination("riverflow", "embed"), "/riverflow/embed")
assert.equal(stripePaymentReturnDestination("riverflow", "account"), "/riverflow/account")

const sources = [
  {
    path: "src/app/(booking)/[subdomain]/book/page.tsx",
    source: "book",
  },
  {
    path: "src/app/(booking)/[subdomain]/embed/page.tsx",
    source: "embed",
  },
  {
    path: "src/app/(booking)/[subdomain]/account/page.tsx",
    source: "account",
  },
]

for (const entry of sources) {
  const source = readFileSync(path.join(process.cwd(), entry.path), "utf8")
  const expectedConfirmations = entry.source === "account" ? 3 : 2
  assert.equal(
    source.match(/confirmParams:\s*\{\s*return_url:/g)?.length,
    expectedConfirmations,
    `${entry.path} should provide a return URL to every payment confirmation path`
  )
  assert.equal(
    source.match(new RegExp(`source: "${entry.source}"`, "g"))?.length,
    2,
    `${entry.path} should preserve its checkout return destination`
  )
  assert.doesNotMatch(
    source,
    /stripe\.confirmPayment\(\{\s*elements,\s*redirect:/,
    `${entry.path} must not confirm without confirmParams`
  )
}

for (const routePath of [
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts",
]) {
  const source = readFileSync(path.join(process.cwd(), routePath), "utf8")
  assert.match(source, /allow_redirects: "always"/)
  assert.doesNotMatch(source, /allow_redirects: "never"/)
}

const returnClient = readFileSync(
  path.join(
    process.cwd(),
    "src/app/(booking)/[subdomain]/payment-return/payment-return-client.tsx"
  ),
  "utf8"
)
assert.match(returnClient, /storedClientAuthHeaders\(subdomain\)/)
assert.match(returnClient, /stripePaymentConfirmationPath\(subdomain, kind\)/)
assert.match(returnClient, /body: JSON\.stringify\(\{ paymentIntentId, paymentId \}\)/)
assert.match(returnClient, /Payment status is verified directly with Stripe/)

console.log("Stripe redirect payment return checks passed")
