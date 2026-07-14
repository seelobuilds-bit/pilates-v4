import assert from "node:assert/strict"
import fs from "node:fs"
import { buildStudioReportRequestArgs } from "../../src/lib/reporting/studio-report-request-args"
import { buildStudioReportPayload } from "../../src/lib/reporting/studio-report-payload"
import { storeOrderPaymentMatchesReportLocation } from "../../src/lib/reporting/store-order-location"

const requestArgs = buildStudioReportRequestArgs(
  "studio-location-filter",
  new URLSearchParams({
    currency: "EUR",
    locationId: "loc-central",
  })
)

assert.equal(requestArgs.locationId, "loc-central")
assert.equal(requestArgs.currency, "eur")

const allLocationArgs = buildStudioReportRequestArgs(
  "studio-location-filter",
  new URLSearchParams({
    currency: "all",
    locationId: "all",
  })
)

assert.equal(allLocationArgs.locationId, undefined)
assert.equal(allLocationArgs.currency, undefined)

const payload = buildStudioReportPayload({
  days: 30,
  startDate: new Date("2026-03-01T00:00:00.000Z"),
  reportEndDate: new Date("2026-03-31T00:00:00.000Z"),
  locationId: "loc-central",
  locations: [
    { id: "loc-central", name: "Central" },
    { id: "loc-east", name: "East" },
  ],
  revenue: { total: 100 },
  clients: { total: 10 },
  instructors: [],
  retention: {},
  classes: {},
  bookings: {},
  marketing: {},
  social: {},
})

assert.equal(payload.selectedLocationId, "loc-central")
assert.deepEqual(payload.locations, [
  { id: "loc-central", name: "Central" },
  { id: "loc-east", name: "East" },
])

const reportsPageSource = fs.readFileSync("src/app/(dashboard)/studio/reports/page.tsx", "utf8")
assert.match(
  reportsPageSource,
  /if \(locationId && locationId !== "all"\) {\s*params\.set\("locationId", locationId\)\s*}/,
  "owner reports query should include selected location ids"
)
assert.match(
  reportsPageSource,
  /<Select value={locationId} onValueChange={setLocationId}/,
  "owner reports page should expose a location selector"
)
assert.match(
  reportsPageSource,
  /reportQuery={buildReportsQuery\(period, locationId, moneyCurrency\)}/,
  "metric drilldowns should inherit the selected report location"
)
assert.match(
  reportsPageSource,
  /normalizeFillRateByDay/,
  "reports page should normalize fill-rate-by-day chart rows into a stable weekday graphic"
)
assert.match(
  reportsPageSource,
  /grid h-full grid-cols-7 items-end gap-2/,
  "class fill rate by day should render a seven-day bar chart graphic"
)
assert.match(
  reportsPageSource,
  /No class fill data yet/,
  "class fill rate by day should show a clear empty state instead of a blank chart"
)

const baseQuerySource = fs.readFileSync("src/lib/reporting/studio-report-base-query.ts", "utf8")
const classLocationFilters = baseQuerySource.match(/\.\.\.classSessionLocationFilter/g) || []
assert.ok(
  classLocationFilters.length >= 4,
  `expected locationId filters across report class, booking, and cancellation queries; saw ${classLocationFilters.length}`
)
assert.match(
  baseQuerySource,
  /function resolveClassSessionLocationFilter\(args: { locationId\?: string; currencyLocationIds\?: string\[\] }\)/,
  "report class/session queries should resolve combined location and currency location filters"
)
assert.match(
  baseQuerySource,
  /const locationClientFilter = locationId[\s\S]*bookings:[\s\S]*some:[\s\S]*classSession:[\s\S]*locationId/,
  "client report rows should be limited to clients with bookings at the selected location"
)
assert.match(
  baseQuerySource,
  /paymentAccounts: \{[\s\S]*provider: "RYFT"[\s\S]*providerAccountId: \{ startsWith: "ac_" \}[\s\S]*status: "ACTIVE"[\s\S]*chargesEnabled: true[\s\S]*payoutsEnabled: true[\s\S]*onboardingComplete: true[\s\S]*disabledAt: null/,
  "reporting should only use fully ready, real Ryft payment accounts"
)
assert.match(
  baseQuerySource,
  /addLocationAccountValue\(locationAccountScopesById, account\.locationId, account\.providerAccountId\)/,
  "Ryft reporting should map each location to its provider account scope"
)
assert.match(
  baseQuerySource,
  /providerContext\.paymentProvider === "STRIPE" &&[\s\S]*locationAccountScopeIds\.length === 0/,
  "only Stripe should require a location-specific account before querying store revenue"
)
assert.match(
  baseQuerySource,
  /providerContext\.paymentProvider === "RYFT"[\s\S]*provider: "RYFT" as const,[\s\S]*checkoutContext: \{[\s\S]*path: \["locationId"\],[\s\S]*equals: locationId[\s\S]*providerAccountScopeId: \{ in: locationAccountScopeIds \}[\s\S]*provider: "STRIPE" as const,[\s\S]*stripeConnectedAccountId: \{ in: locationAccountScopeIds \}/,
  "Ryft store revenue should query exact checkout location evidence with a location-account fallback while retaining the legacy Stripe filter"
)
assert.match(
  baseQuerySource,
  /storeOrderPaymentMatchesReportLocation\(\{[\s\S]*paymentProvider: providerContext\.paymentProvider,[\s\S]*locationId,[\s\S]*locationAccountScopeIds,[\s\S]*payment: order\.payment/,
  "store report results should verify exact location evidence after the provider-aware database query"
)
const storeWindowSource = baseQuerySource.slice(
  baseQuerySource.indexOf("async function fetchPaidStoreOrdersWindow"),
  baseQuerySource.indexOf("async function fetchStandalonePaymentsWindow")
)
assert.doesNotMatch(
  storeWindowSource,
  /db\.studioStripeAccount/,
  "Ryft store reporting must not resolve every location through Stripe account rows"
)
assert.match(
  baseQuerySource,
  /paymentCurrencyRows\.map\(\(row\) => row\.currency\.toLowerCase\(\)\)/,
  "provider-aware report currency options should retain historical payment currencies"
)
assert.match(
  baseQuerySource,
  /cashPaidAmountMinor: true,[\s\S]*classType:[\s\S]*name: true,[\s\S]*location:[\s\S]*id: true,[\s\S]*name: true/,
  "authoritative payment rows should retain linked class and location attribution without counting booking cash twice"
)
assert.match(
  baseQuerySource,
  /standalonePaymentLocationShare\(payment, locationId\)[\s\S]*reportingAllocationShare[\s\S]*reportingLocationId: locationId/,
  "location-filtered reports should project a shared payment to its exact location share"
)

const sharedRyftAccountId = "ac_global"
const ryftPayment = (locationId: string | null) => ({
  provider: "RYFT" as const,
  providerAccountScopeId: sharedRyftAccountId,
  stripeConnectedAccountId: null,
  checkoutContext: {
    kind: "store_order",
    ...(locationId ? { locationId } : {}),
  },
})

assert.equal(
  storeOrderPaymentMatchesReportLocation({
    paymentProvider: "RYFT",
    locationId: "loc-central",
    locationAccountScopeIds: [],
    payment: ryftPayment("loc-central"),
  }),
  true,
  "a staff sale routed through the global Ryft account should match its exact checkout location"
)
assert.equal(
  storeOrderPaymentMatchesReportLocation({
    paymentProvider: "RYFT",
    locationId: "loc-central",
    locationAccountScopeIds: [],
    payment: ryftPayment("loc-east"),
  }),
  false,
  "the same global Ryft account must not attribute another location's sale to the selected location"
)
assert.equal(
  storeOrderPaymentMatchesReportLocation({
    paymentProvider: "RYFT",
    locationId: "loc-central",
    locationAccountScopeIds: [],
    payment: ryftPayment(null),
  }),
  false,
  "a public storefront sale without location evidence must not be assigned to a location merely because it used the global Ryft account"
)
assert.equal(
  storeOrderPaymentMatchesReportLocation({
    paymentProvider: "RYFT",
    locationId: "loc-central",
    locationAccountScopeIds: ["ac_central"],
    payment: {
      ...ryftPayment(null),
      providerAccountScopeId: "ac_central",
    },
  }),
  true,
  "older Ryft sales without checkout metadata may use a location-specific account as fallback evidence"
)
assert.equal(
  storeOrderPaymentMatchesReportLocation({
    paymentProvider: "RYFT",
    locationId: "loc-central",
    locationAccountScopeIds: ["ac_central"],
    payment: {
      ...ryftPayment("loc-east"),
      providerAccountScopeId: "ac_central",
    },
  }),
  false,
  "explicit checkout location evidence must override a stale location-account association"
)
assert.equal(
  storeOrderPaymentMatchesReportLocation({
    paymentProvider: "STRIPE",
    locationId: "loc-central",
    locationAccountScopeIds: ["acct_central"],
    payment: {
      provider: "STRIPE",
      providerAccountScopeId: "acct_central",
      stripeConnectedAccountId: "acct_central",
      checkoutContext: { locationId: "loc-east" },
    },
  }),
  true,
  "Stripe location reporting should retain its connected-account behavior"
)

const staffStoreRouteSource = fs.readFileSync(
  "src/app/api/studio/clients/[clientId]/store-purchases/route.ts",
  "utf8"
)
assert.match(
  staffStoreRouteSource,
  /const buildStoreCheckoutContext = \(orderId: string\) => \(\{[\s\S]*locationId,[\s\S]*locationName: selectedLocation\?\.name \|\| null/,
  "staff store payments should persist the selected report location in checkoutContext"
)

const publicStoreCheckoutSource = fs.readFileSync(
  "src/app/api/booking/[subdomain]/store/checkout/route.ts",
  "utf8"
)
assert.doesNotMatch(
  publicStoreCheckoutSource,
  /locationId:\s*(?:selected|requested|body)/,
  "public storefront checkout has no selected studio location and must remain unassigned in location reports"
)

const dashboardSource = fs.readFileSync("src/app/(dashboard)/studio/page.tsx", "utf8")
assert.match(
  dashboardSource,
  /studio\?\.paymentProvider === "RYFT"[\s\S]*resolveProviderDefaultCurrency\(studio\)[\s\S]*studio\.paymentAccounts\.map\(\(account\) => account\.currency\.toLowerCase\(\)\)/,
  "the owner dashboard should use ready Ryft accounts for its default and configured currency options"
)

const fastReportSource = fs.readFileSync("src/lib/reporting/studio-report-fast-response.ts", "utf8")
assert.match(
  fastReportSource,
  /studio\?\.paymentProvider === "RYFT"[\s\S]*resolveProviderDefaultCurrency\(studio\)[\s\S]*studio\.paymentAccounts\.map\(\(account\) => account\.currency\.toLowerCase\(\)\)/,
  "the fast report should not derive a Ryft studio's default or configured currencies from Stripe"
)

const entityLoaderSource = fs.readFileSync("src/lib/reporting/entity-loaders.ts", "utf8")
assert.match(
  entityLoaderSource,
  /studio\?\.paymentProvider === "RYFT"[\s\S]*studio\.paymentAccounts\.find\(\(account\) => account\.locationId === args\.locationId\)\?\.currency[\s\S]*locationStripeAccount\?\.currency/,
  "location reports should prefer their ready Ryft account while retaining the Stripe branch"
)

console.log("Reporting location filter coverage logic passed")
