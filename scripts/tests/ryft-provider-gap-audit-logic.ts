import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8")

function walkRoutes(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) return walkRoutes(absolute)
    return entry.name === "route.ts"
      ? [path.relative(root, absolute).split(path.sep).join("/")]
      : []
  })
}

function walkTypeScript(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) return walkTypeScript(absolute)
    return entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")
      ? [path.relative(root, absolute).split(path.sep).join("/")]
      : []
  })
}

const directStripeCall =
  /(?:\bstripe|\b[A-Za-z][A-Za-z0-9]*\.stripe)\.(?:paymentIntents|checkout|subscriptions|refunds|customers|accounts|accountSessions|setupIntents|charges|balance|payouts|transfers)\./

const providerRoutedRoutes = [
  "src/app/api/booking/[subdomain]/charge-saved-card/route.ts",
  "src/app/api/booking/[subdomain]/checkout/route.ts",
  "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts",
  "src/app/api/booking/[subdomain]/my-subscriptions/route.ts",
  "src/app/api/booking/[subdomain]/store/checkout/route.ts",
  "src/app/api/booking/[subdomain]/vault/courses/[courseId]/payment-session/route.ts",
  "src/app/api/mobile/payments/route.ts",
  "src/app/api/mobile/schedule/book/route.ts",
  "src/app/api/studio/clients/[clientId]/store-purchases/route.ts",
  "src/app/api/studio/stripe/charge/route.ts",
] as const

const recordPinnedRoutes = [
  "src/app/api/booking/[subdomain]/cancel-subscription/route.ts",
  "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts",
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
  "src/app/api/booking/[subdomain]/confirm-subscription/route.ts",
  "src/app/api/booking/[subdomain]/renew-subscription/route.ts",
  "src/app/api/booking/[subdomain]/vault/courses/[courseId]/confirm-payment/route.ts",
  "src/app/api/mobile/schedule/confirm-payment/route.ts",
] as const

const explicitStripeManagementRoutes = [
  "src/app/api/hq/studios/[studioId]/stripe-accounts/route.ts",
  "src/app/api/studio/stripe/account-session/route.ts",
  "src/app/api/studio/stripe/accounts/[accountRecordId]/route.ts",
  "src/app/api/studio/stripe/accounts/route.ts",
  "src/app/api/studio/stripe/connect/route.ts",
] as const

const nonProductionRoutes = ["src/app/api/debug-stripe/route.ts"] as const
const classifiedRoutes = new Set<string>([
  ...providerRoutedRoutes,
  ...recordPinnedRoutes,
  ...explicitStripeManagementRoutes,
  ...nonProductionRoutes,
])
const discoveredDirectStripeRoutes = walkRoutes(path.join(root, "src/app/api"))
  .filter((route) => !route.startsWith("src/app/api/webhooks/"))
  .filter((route) => directStripeCall.test(read(route)))
  .sort()

assert.deepEqual(
  discoveredDirectStripeRoutes,
  Array.from(classifiedRoutes).sort(),
  "every non-webhook direct Stripe API route must be deliberately classified"
)

for (const route of providerRoutedRoutes) {
  if (route === "src/app/api/studio/clients/[clientId]/store-purchases/route.ts") {
    assert.match(
      read(route),
      /resolveStorePaymentRoute\(access\.studio, \{ locationId \}\)/,
      `${route} must delegate provider selection to the shared store payment router`
    )
    continue
  }
  assert.match(
    read(route),
    /resolvePaymentProviderForStudio/,
    `${route} must resolve the configured provider before its Stripe branch`
  )
}

const storePaymentRouting = read("src/lib/store-payment-routing.ts")
const storeRouteResolverStart = storePaymentRouting.indexOf(
  "export async function resolveStorePaymentRoute"
)
const storeProviderResolution = storePaymentRouting.indexOf(
  "resolvePaymentProviderForStudio(studio)",
  storeRouteResolverStart
)
const storeStripeResolution = storePaymentRouting.indexOf(
  "resolveStripePaymentRoute(studio, options)",
  storeRouteResolverStart
)
assert.ok(storeRouteResolverStart >= 0, "the shared store payment router must remain available")
assert.ok(
  storeProviderResolution > storeRouteResolverStart &&
    storeStripeResolution > storeProviderResolution,
  "the shared store payment router must select the configured provider before entering Stripe routing"
)
assert.match(
  storePaymentRouting,
  /resolveRyftPaymentAccountRoute\(\{[\s\S]*?studioId: studio\.id,[\s\S]*?locationId: requestedLocationId/,
  "store previews and staff charges must resolve a Ryft account without requiring browser checkout configuration"
)

for (const route of recordPinnedRoutes) {
  assert.match(
    read(route),
    /(?:subscription|payment)\.paymentProvider|payment\.provider/,
    `${route} must select Stripe only from the immutable origin record`
  )
}

const legacyCheckout = read("src/app/api/booking/[subdomain]/checkout/route.ts")
assert.match(
  legacyCheckout,
  /resolvePaymentProviderForStudio\(studio\) === "RYFT"[\s\S]*?status: 410/,
  "the legacy hosted checkout must stop before Stripe when Ryft is selected"
)

const subscriptionListing = read("src/app/api/booking/[subdomain]/my-subscriptions/route.ts")
assert.match(subscriptionListing, /shouldDiscoverLegacyStripeSubscriptions[\s\S]*?resolvePaymentProviderForStudio\(studio\) === "STRIPE"/)
assert.match(subscriptionListing, /const customerMappings = shouldDiscoverLegacyStripeSubscriptions/)
assert.match(subscriptionListing, /const stripeSyncTargets = shouldDiscoverLegacyStripeSubscriptions/)

const dashboard = read("src/app/(dashboard)/studio/payments/page.tsx")
const dashboardLoaderStart = dashboard.indexOf("const loadDashboard")
const dashboardLoaderEnd = dashboard.indexOf("}, [legacyStripeRequested, router])", dashboardLoaderStart)
assert.ok(dashboardLoaderStart >= 0 && dashboardLoaderEnd > dashboardLoaderStart)
const dashboardLoader = dashboard.slice(dashboardLoaderStart, dashboardLoaderEnd)
assert.ok(
  dashboardLoader.indexOf('fetch("/api/studio/ryft/provider"') <
    dashboardLoader.indexOf("await Promise.all([fetchStripeStatus(), fetchStripeAccounts()])"),
  "the payments dashboard must resolve the provider before loading Stripe"
)
assert.match(
  dashboardLoader,
  /if \(!legacyStripeRequested\)[\s\S]*?router\.replace\("\/studio\/payments\/ryft"\)[\s\S]*?return/,
  "the ordinary studio payments entry point must remain Ryft-first"
)
assert.doesNotMatch(
  dashboardLoader,
  /catch[\s\S]*?setPaymentProvider\("STRIPE"\)/,
  "provider lookup failures must not silently fall back to Stripe"
)
assert.match(
  read("src/components/payments/ryft-account-manager.tsx"),
  /href="\/studio\/payments\?provider=stripe"/
)
assert.match(
  read("src/components/payments/ryft-account-manager.tsx"),
  /const ryftIsActive = ryftProviderSelected && Boolean\(activeDefault\)/,
  "a new Ryft-selected studio must remain visibly blocked until its global default is ready"
)

const ownerProviderRoute = read("src/app/api/studio/ryft/provider/route.ts")
const ownerStripeRejection = ownerProviderRoute.indexOf('if (provider === "STRIPE")')
const ownerStudioLookup = ownerProviderRoute.indexOf("const studio = await db.studio.findUnique", ownerStripeRejection)
assert.ok(ownerStripeRejection >= 0 && ownerStudioLookup > ownerStripeRejection)
assert.match(
  ownerProviderRoute.slice(ownerStripeRejection, ownerStudioLookup),
  /Only a platform administrator can activate emergency Stripe routing for new payments\.[\s\S]*status: 403/,
  "studio owners must be rejected before any provider-routing state is loaded or changed"
)
assert.doesNotMatch(
  ownerProviderRoute,
  /isStripeEmergencyFallbackEnabled|db\.studio\.update/,
  "the owner route must not expose a hidden environment-gated path back to Stripe"
)

const settings = read("src/app/(dashboard)/studio/settings/page.tsx")
const initialSettingsEffectStart = settings.indexOf("useEffect(() => {")
const initialSettingsEffectEnd = settings.indexOf("}, [])", initialSettingsEffectStart)
assert.ok(initialSettingsEffectStart >= 0 && initialSettingsEffectEnd > initialSettingsEffectStart)
const initialSettingsEffect = settings.slice(initialSettingsEffectStart, initialSettingsEffectEnd)
assert.doesNotMatch(
  initialSettingsEffect,
  /fetchStripeStatus|fetchMultiStripeAccounts/,
  "ordinary settings loads must not initialize legacy Stripe administration"
)
assert.match(settings, /const showLegacyStripeSettings: boolean = false/)
assert.match(settings, /href="\/studio\/payments\/ryft"/)
assert.match(
  read("src/components/layout/nav-config.ts"),
  /href: "\/studio\/payments\/ryft", label: "Payments & payouts"/,
  "the normal studio navigation must open Ryft administration directly"
)

const providerAccounts = read("src/app/api/studio/payments/accounts/route.ts")
assert.match(providerAccounts, /resolvePaymentProviderForStudio\(studio\)/)
assert.match(providerAccounts, /provider === "RYFT"[\s\S]*?db\.paymentAccount\.findMany/)
assert.match(providerAccounts, /db\.studioStripeAccount\.findMany/)
const publicBookingData = read("src/app/api/booking/[subdomain]/data/route.ts")
assert.match(
  publicBookingData,
  /account\.isDefault && account\.locationId === null/,
  "public Ryft readiness must require a global default rather than promoting a location account"
)
assert.match(
  publicBookingData,
  /paymentProvider === "RYFT"[\s\S]*?studio\.country === "IE" \? "eur"/,
  "an unready Ryft studio must not expose legacy Stripe currency as its default"
)
for (const surface of [
  "src/app/(dashboard)/studio/booking-flow/page.tsx",
  "src/app/(dashboard)/studio/classes/new/page.tsx",
  "src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx",
]) {
  assert.match(read(surface), /\/api\/studio\/payments\/accounts/)
  assert.doesNotMatch(read(surface), /\/api\/studio\/stripe\/accounts/)
}
assert.match(
  read("src/app/(dashboard)/studio/classes/new/page.tsx"),
  /paymentAccountsData\?\.defaultCurrency[\s\S]*?data\?\.stripeCurrency/,
  "new class pricing must prefer the configured provider's default currency"
)
assert.match(
  read("src/app/(dashboard)/studio/booking-flow/page.tsx"),
  /paymentAccountsData\?\.defaultCurrency \|\| data\.stripeCurrency/,
  "booking-flow pricing must prefer the configured provider's default currency"
)
const reportFilters = read("src/app/api/studio/reports/filters/route.ts")
assert.match(reportFilters, /resolvePaymentProviderForStudio\(studio\)/)
assert.match(reportFilters, /provider === "RYFT"[\s\S]*?defaultRyftAccount\?\.currency/)
assert.match(reportFilters, /studio\.paymentAccounts\.map\(\(account\) => account\.currency/)

for (const staffSurface of [
  "src/app/(dashboard)/studio/clients/[clientId]/page.tsx",
  "src/app/(dashboard)/teacher/clients/[clientId]/page.tsx",
]) {
  assert.doesNotMatch(read(staffSurface), /saved Stripe card/)
}

const recurring = read("src/lib/client-booking-plans.ts")
assert.match(recurring, /plan\.paymentProvider === "RYFT"/)
const staffBooking = read("src/lib/staff-class-booking.ts")
assert.match(staffBooking, /cardProvider = resolvePaymentProviderForStudio\(studio\)/)
assert.match(staffBooking, /cardProvider === "RYFT"/)
const refunds = read("src/lib/payment-refund-service.ts")
assert.match(refunds, /reservation\.payment\.provider === "RYFT"/)
assert.match(refunds, /payment origin/)

const advisoryLockFiles = walkTypeScript(path.join(root, "src")).filter((relativePath) =>
  read(relativePath).includes("pg_advisory_xact_lock")
)
assert.ok(advisoryLockFiles.length > 0, "expected financial advisory-lock call sites")
for (const relativePath of advisoryLockFiles) {
  const source = read(relativePath)
  const lockCount = (source.match(/SELECT pg_advisory_xact_lock/g) || []).length
  const safelyCastCount = (
    source.match(/SELECT pg_advisory_xact_lock[\s\S]{0,500}?::text AS "lock"/g) || []
  ).length
  assert.match(source, /Prisma\.sql`SELECT pg_advisory_xact_lock/)
  assert.equal(
    safelyCastCount,
    lockCount,
    `${relativePath} must cast every PostgreSQL void advisory-lock result before Prisma deserializes it`
  )
}

assert.match(read("src/app/api/debug-stripe/route.ts"), /NODE_ENV === "production"/)

console.log("Ryft provider gap audit assertions passed")
