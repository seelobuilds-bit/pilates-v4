import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const checkoutRoute = readSource("src/app/api/booking/[subdomain]/store/checkout/route.ts")
const cartPage = readSource("src/app/(booking)/[subdomain]/store/cart/page.tsx")
const stripeWebhook = readSource("src/app/api/webhooks/stripe/route.ts")
const storeApi = readSource("src/app/api/store/route.ts")
const mobileStoreApi = readSource("src/app/api/mobile/store/route.ts")

assert.match(checkoutRoute, /resolveStripePaymentRoute/, "Public store checkout should resolve primary or backup Stripe routing")
assert.match(checkoutRoute, /verifyStripePaymentRouteCanCharge/, "Public store checkout should verify that the selected processor can charge")
assert.match(checkoutRoute, /getStripeRequestOptions\(runtime\)/, "Public store checkout should derive direct-or-Connect request options from the runtime")
assert.match(checkoutRoute, /stripeProcessor:\s*paymentRoute\??\.processor/, "Public store checkout should persist the processor that owns the payment")
assert.match(checkoutRoute, /toMinorCurrencyAmount\(total, currency\)/, "Public store checkout should store payment totals in currency minor units")
assert.match(checkoutRoute, /origin:\s*"STORE"/, "Public store checkout should create STORE-origin Payment rows")
assert.match(checkoutRoute, /collectionMethod:\s*"ONLINE"/, "Public store checkout should mark public store payments as online")
assert.match(checkoutRoute, /stripe\.checkout\.sessions\.create/, "Public store checkout should create a Stripe Checkout Session")
assert.match(checkoutRoute, /source:\s*"public_store_checkout"/, "Public store checkout should tag Stripe metadata for webhook routing")
assert.match(checkoutRoute, /restoreVariantStock\(db, stockReservations\)/, "Public store checkout should restore stock when Stripe session creation fails")
assert.match(checkoutRoute, /checkoutUrl/, "Public store checkout should return a redirect URL for Stripe payment")

assert.match(cartPage, /window\.location\.assign\(data\.checkoutUrl\)/, "Cart page should redirect customers to Stripe Checkout")
assert.match(cartPage, /Payment was not completed/, "Cart page should explain cancelled checkout without clearing the cart")
assert.match(cartPage, /Continue to Payment/, "Cart CTA should reflect the payment step")

assert.match(stripeWebhook, /case "checkout\.session\.expired"/, "Stripe webhook should handle expired store checkout sessions")
assert.match(stripeWebhook, /handleStoreCheckoutComplete/, "Stripe webhook should branch public store checkout completion")
assert.match(stripeWebhook, /handleStorePaymentFailed/, "Stripe webhook should branch public store payment failures")
assert.match(stripeWebhook, /restoreMerchOrderStock/, "Stripe webhook should restore reserved inventory for abandoned or failed store payments")
assert.match(stripeWebhook, /paymentStatus:\s*"paid"/, "Stripe webhook should mark paid store orders")
assert.match(stripeWebhook, /paymentStatus:\s*"failed"/, "Stripe webhook should mark failed store orders")
assert.match(stripeWebhook, /paymentStatus:\s*"refunded"/, "Stripe webhook should mark refunded store orders")

assert.match(storeApi, /_sum:\s*\{\s*total:\s*true\s*\}/, "Store dashboard revenue should sum paid order totals, not nullable studio earnings")
assert.match(mobileStoreApi, /_sum:\s*\{\s*total:\s*true\s*\}/, "Mobile store revenue should sum paid order totals, not nullable studio earnings")

console.log("public-store-checkout-logic passed")
