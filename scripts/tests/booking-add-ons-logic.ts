import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const addOnsPanel = readSource("src/components/booking/booking-add-ons-panel.tsx")
const bookPage = readSource("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = readSource("src/app/(booking)/[subdomain]/embed/page.tsx")
const bookingDataApi = readSource("src/app/api/booking/[subdomain]/data/route.ts")
const bookingFlowPage = readSource("src/app/(dashboard)/studio/booking-flow/page.tsx")
const settingsPage = readSource("src/app/(dashboard)/studio/settings/page.tsx")
const embedResize = readSource("src/lib/embed-resize.ts")
const storeApi = readSource("src/app/api/booking/[subdomain]/store/route.ts")
const storeCheckout = readSource("src/app/api/booking/[subdomain]/store/checkout/route.ts")

assert.match(addOnsPanel, /\/api\/booking\/\$\{subdomain\}\/store\?embed=true/, "Booking add-ons should load products from the public embed store API")
assert.match(addOnsPanel, /showOnBookingEmbed/, "Booking add-ons should respect the store-level embed toggle")
assert.match(addOnsPanel, /store_cart_\$\{subdomain\}/, "Booking add-ons should write into the same cart used by public store checkout")
assert.match(addOnsPanel, /studioProductId/, "Booking add-ons should persist studio product IDs for checkout attribution")
assert.match(addOnsPanel, /variantId/, "Booking add-ons should preserve product variant selection when available")
assert.match(addOnsPanel, /stockQuantity/, "Booking add-ons should carry stock limits into cart state")
assert.match(addOnsPanel, /\/\$\{subdomain\}\/store\/cart/, "Booking add-ons should provide a path to paid public checkout")
assert.match(addOnsPanel, /\/\$\{subdomain\}\/store\/\$\{product\.id\}/, "Booking add-ons should hand off multi-option products to the product detail selector")

assert.match(bookPage, /<BookingAddOnsPanel/, "Public booking checkout should render booking add-ons")
assert.match(embedPage, /<BookingAddOnsPanel/, "Embedded booking checkout should render booking add-ons")
assert.match(embedPage, /readCachedEmbedStudioData/, "Embedded booking should render from short browser-side studio data cache")
assert.match(embedPage, /writeCachedEmbedStudioData/, "Embedded booking should refresh the browser-side studio data cache")
assert.doesNotMatch(embedPage, /\/api\/booking\/\$\{subdomain\}\/data`,\s*\{\s*cache:\s*"no-store"/, "Embedded booking should not bypass public booking data caching")
assert.match(bookingDataApi, /public, max-age=60, s-maxage=300, stale-while-revalidate=600/, "Public booking data should be briefly cacheable for faster embeds")
assert.match(bookingDataApi, /configuredPaymentAccounts/, "Public booking data should expose configured location currencies before Stripe onboarding is complete")
assert.match(bookingDataApi, /locationCurrencies = multiCurrencyEnabled[\s\S]*configuredPaymentAccounts/, "Location display currencies should use configured accounts, not only charge-ready accounts")
assert.match(bookingFlowPage, /loading="eager" fetchpriority="high"/, "Booking flow embed snippet should prioritize iframe loading")
assert.match(bookingFlowPage, /buildEmbedResizeScript/, "Booking flow embed snippet should include the resize listener script")
assert.match(settingsPage, /loading="eager" fetchpriority="high"/, "Settings embed snippet should prioritize iframe loading")
assert.match(embedResize, /EMBED_RESIZE_BOTTOM_PADDING = 48/, "Embed resize should add bottom padding so flow endings are not cut off")
assert.match(embedResize, /MutationObserver/, "Embed resize should react to flow content changes after initial load")
assert.match(storeApi, /embedMode \? \{ showOnBookingEmbed: true \} : \{\}/, "Store API should filter embed products by booking add-on visibility")
assert.match(storeCheckout, /origin:\s*"STORE"/, "Add-on cart checkout should remain store-attributed")

console.log("booking-add-ons-logic passed")
