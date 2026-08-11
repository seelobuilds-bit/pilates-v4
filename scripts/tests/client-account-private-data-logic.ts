import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  resolveKnownStripeCurrencyFromStudio,
  type StudioStripeRoutingSource,
} from "../../src/lib/studio-stripe-accounts"

const root = process.cwd()

function source(relativePath: string) {
  return readFileSync(join(root, relativePath), "utf8")
}

function getHandlerSource(routeSource: string) {
  const start = routeSource.indexOf("export async function GET")
  assert.notEqual(start, -1, "route must define a GET handler")
  const nextHandler = routeSource.indexOf("export async function ", start + 1)
  return routeSource.slice(start, nextHandler === -1 ? undefined : nextHandler)
}

for (const routePath of [
  "src/app/api/booking/[subdomain]/my-courses/route.ts",
  "src/app/api/booking/[subdomain]/my-orders/route.ts",
  "src/app/api/booking/[subdomain]/my-bookings/route.ts",
  "src/app/api/booking/[subdomain]/my-subscriptions/route.ts",
  "src/app/api/booking/[subdomain]/waitlist/route.ts",
]) {
  const getSource = getHandlerSource(source(routePath))
  assert.match(
    getSource,
    /verifyClientTokenFromRequest\(request, subdomain\)/,
    `${routePath} must accept the exact bearer token as well as its cookie`
  )
  assert.match(getSource, /privateJson\(/, `${routePath} must return private responses`)
  assert.doesNotMatch(
    getSource,
    /NextResponse\.json\(/,
    `${routePath} GET responses must not omit private no-store headers`
  )
}

const privateResponseSource = source("src/lib/private-api-response.ts")
assert.match(privateResponseSource, /private, no-store/)
assert.match(privateResponseSource, /Vary: "Authorization, Cookie"/)

const clientProfileRoute = source("src/app/api/booking/[subdomain]/me/route.ts")
assert.match(clientProfileRoute, /status: \{ not: "CANCELLED" \}/)
assert.match(clientProfileRoute, /hasPreviousBooking: Boolean\(previousBooking\)/)
for (const bookingPage of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
]) {
  assert.match(
    source(bookingPage),
    /applyClientBookingEligibility\(resolveClassBookingFlowForLocation\([\s\S]*introEligible: client\?\.hasPreviousBooking !== true/,
    `${bookingPage} must hide first-booking prices from returning signed-in clients`,
  )
}

function assertNoStoreFetch(pageSource: string, endpoint: string) {
  const marker = `/api/booking/\${subdomain}/${endpoint}`
  const start = pageSource.indexOf(marker)
  assert.notEqual(start, -1, `account page must fetch ${endpoint}`)
  assert.match(
    pageSource.slice(start, start + 240),
    /cache: "no-store"/,
    `${endpoint} browser fetch must bypass stale private data`
  )
}

const accountPage = source("src/app/(booking)/[subdomain]/account/page.tsx")
for (const endpoint of [
  "my-bookings",
  "my-subscriptions",
  "my-courses",
  "my-orders",
  "waitlist",
]) {
  assertNoStoreFetch(accountPage, endpoint)
}

const embedAccountPage = source("src/app/(booking)/[subdomain]/embed/account/page.tsx")
assertNoStoreFetch(embedAccountPage, "my-bookings")
assertNoStoreFetch(embedAccountPage, "waitlist")

const routingStudio: StudioStripeRoutingSource = {
  id: "studio_1",
  stripeAccountId: "acct_legacy",
  stripeChargesEnabled: true,
  stripePayoutsEnabled: true,
  stripeOnboardingComplete: true,
  stripeCurrency: "eur",
  multiStripeAccountsAllowed: true,
  multiStripeAccountsEnabled: true,
  stripeAccounts: [
    {
      id: "route_eur",
      label: "Euro default",
      stripeAccountId: "acct_eur",
      currency: "eur",
      locationId: null,
      isDefault: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      onboardingComplete: true,
      disabledAt: null,
      status: "ACTIVE",
    },
    {
      id: "route_gbp",
      label: "UK location",
      stripeAccountId: "acct_gbp",
      currency: "gbp",
      locationId: "location_uk",
      isDefault: false,
      chargesEnabled: true,
      payoutsEnabled: true,
      onboardingComplete: true,
      disabledAt: null,
      status: "ACTIVE",
    },
  ],
}

assert.equal(
  resolveKnownStripeCurrencyFromStudio(routingStudio, {
    locationId: "location_uk",
    paymentCurrency: "CAD",
  }),
  "cad",
  "the recorded payment currency must remain authoritative after routing changes"
)
assert.equal(
  resolveKnownStripeCurrencyFromStudio(routingStudio, { locationId: "location_uk" }),
  "gbp",
  "a payment-free cancellation must use its location account currency"
)
assert.equal(
  resolveKnownStripeCurrencyFromStudio(routingStudio, { locationId: "location_other" }),
  "eur",
  "a location without a dedicated account must use the configured default account"
)
assert.equal(
  resolveKnownStripeCurrencyFromStudio({
    ...routingStudio,
    stripeAccountId: null,
    stripeCurrency: null,
    multiStripeAccountsAllowed: false,
    multiStripeAccountsEnabled: false,
    stripeAccounts: [],
  }),
  null,
  "missing routing data must fail closed instead of silently becoming USD"
)

const mobileCancellation = source("src/app/api/mobile/schedule/cancel/route.ts")
assert.match(
  mobileCancellation,
  /resolveKnownStripeCurrencyFromStudio\(studio, \{[\s\S]{0,180}locationId: booking\.classSession\.location\.id,[\s\S]{0,120}paymentCurrency: booking\.payment\?\.currency/,
  "mobile cancellation must resolve payment then location/studio currency"
)
assert.match(mobileCancellation, /code: "CURRENCY_UNRESOLVED"/)
assert.doesNotMatch(
  mobileCancellation,
  /currency[^\n]*\|\|\s*["']usd["']/i,
  "mobile cancellation must never invent USD for missing currency data"
)

console.log("Client account private data and cancellation currency logic passed")
