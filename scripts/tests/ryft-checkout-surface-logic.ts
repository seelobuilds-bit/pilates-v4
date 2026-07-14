import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8")

const checkout = read("src/components/payments/provider-payment-checkout.tsx")
assert.match(checkout, /RyftProvider/)
assert.match(checkout, /CardForm/)
assert.match(checkout, /ApplePay/)
assert.match(checkout, /GooglePay/)
assert.match(checkout, /manuallyHandleActions=\{false\}/)
assert.match(checkout, /completedRef/)
assert.match(checkout, /resultKeysRef/)
assert.match(
  checkout,
  /type RyftCheckoutProps = Omit<[\s\S]{0,180}"savedPaymentMethod" \| "chargeSavedPaymentMethod"/
)
const ryftForm = checkout.slice(
  checkout.indexOf("function RyftCheckoutForm"),
  checkout.indexOf("function RyftCheckout(")
)
assert.doesNotMatch(
  ryftForm,
  /savedPaymentMethod|chargeSavedPaymentMethod/,
  "the normal Ryft card-entry session must not expose the incompatible saved-card action"
)
const providerDispatch = checkout.slice(
  checkout.indexOf("export function ProviderPaymentCheckout")
)
assert.doesNotMatch(
  providerDispatch,
  /savedPaymentMethod|chargeSavedPaymentMethod/,
  "saved-card props must not be forwarded into the Ryft checkout"
)
const stripeForm = checkout.slice(
  checkout.indexOf("function StripePaymentForm"),
  checkout.indexOf("function StripeCheckout(")
)
assert.match(stripeForm, /SavedCardButton/)
assert.match(stripeForm, /chargeSavedPaymentMethod/)

for (const page of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
  "src/app/(booking)/[subdomain]/account/page.tsx",
  "src/app/(booking)/[subdomain]/store/cart/page.tsx",
  "src/app/(booking)/[subdomain]/vault/[slug]/page.tsx",
]) {
  assert.match(read(page), /ProviderPaymentCheckout|BookingProviderCheckout|SubscriptionProviderCheckout/, `${page} must use the shared provider checkout`)
}

const vault = read("src/app/(booking)/[subdomain]/vault/[slug]/page.tsx")
assert.doesNotMatch(vault, /demo_\$\{Date\.now\(\)\}/, "paid Vault enrollment must never fabricate a transaction")
assert.match(vault, /vault\/courses\/\$\{course\.id\}\/payment-session/)
assert.match(vault, /vault\/courses\/\$\{course\.id\}\/confirm-payment/)

const store = read("src/app/(booking)/[subdomain]/store/cart/page.tsx")
assert.match(store, /data\.checkoutUrl/, "Stripe hosted-checkout fallback must remain available during migration")
assert.match(store, /store\/confirm-payment/, "embedded provider checkout must be confirmed server-side")

console.log("ryft checkout surface logic passed")
