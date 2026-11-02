import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  PaymentRouteResolutionError,
  listAvailablePaymentRoutes,
  paymentLocationScopeKey,
  paymentRouteCandidateIsAvailable,
  preparePaymentRouteActivation,
  resolveStrictPaymentRoute,
  type PaymentRouteCandidate,
} from "../../src/lib/payments/payment-routing"

const route: PaymentRouteCandidate = {
  id: "route_1",
  studioId: "studio_1",
  locationId: "loc_dublin",
  locationScopeKey: "location:loc_dublin",
  currency: "eur",
  purpose: "ON_SESSION",
  environment: "LIVE",
  version: 3,
  status: "ACTIVE",
  requiredCapabilities: ["FULL_REFUNDS"],
  effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
  effectiveUntil: null,
  providerAccount: {
    id: "account_1",
    studioId: "studio_1",
    provider: "MOLLIE",
    environment: "LIVE",
    externalMerchantAccountId: "org_test",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    status: "ACTIVE",
    acceptsNewPayments: true,
    defaultCurrency: "EUR",
    supportedCurrencies: ["GBP"],
    credentialVersions: [
      {
        id: "credential_1",
        authScheme: "API_KEY",
        status: "ACTIVE",
        validFrom: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: null,
        revokedAt: null,
      },
    ],
    capabilities: [
      { capability: "PAYMENTS", status: "AVAILABLE" },
      { capability: "HOSTED_CHECKOUT", status: "AVAILABLE" },
      { capability: "EMBEDDED_CHECKOUT", status: "AVAILABLE" },
      { capability: "WEBHOOKS", status: "AVAILABLE" },
      { capability: "FULL_REFUNDS", status: "AVAILABLE" },
      { capability: "PARTIAL_REFUNDS", status: "AVAILABLE" },
      { capability: "PAYMENT_RECONCILIATION", status: "AVAILABLE" },
    ],
  },
}

assert.equal(paymentLocationScopeKey(null), "STUDIO_DEFAULT")
assert.equal(paymentLocationScopeKey(" location_a "), "location:location_a")

assert.deepEqual(
  preparePaymentRouteActivation({
    studioId: "studio_1",
    locationId: "loc_dublin",
    currency: "EUR",
    purpose: "ON_SESSION",
    environment: "LIVE",
    requestedCapabilities: ["FULL_REFUNDS"],
    providerAccount: route.providerAccount,
    existingRoutes: [route],
  }),
  {
    locationId: "loc_dublin",
    locationScopeKey: "location:loc_dublin",
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "LIVE",
    version: 4,
    requiredCapabilities: [
      "PAYMENTS",
      "HOSTED_CHECKOUT",
      "EMBEDDED_CHECKOUT",
      "FULL_REFUNDS",
      "PARTIAL_REFUNDS",
      "WEBHOOKS",
      "PAYMENT_RECONCILIATION",
    ],
    retireRouteIds: ["route_1"],
  }
)

assert.throws(
  () =>
    preparePaymentRouteActivation({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      providerAccount: { ...route.providerAccount, acceptsNewPayments: false },
      existingRoutes: [route],
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
  "an account marked to stop new payments must not be given a new route"
)
assert.throws(
  () =>
    preparePaymentRouteActivation({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      providerAccount: {
        ...route.providerAccount,
        capabilities: route.providerAccount.capabilities.filter(
          (entry) => entry.capability !== "EMBEDDED_CHECKOUT"
        ),
      },
      existingRoutes: [],
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_CAPABILITY_MISSING",
  "a web checkout route must verify embedded card fields before activation"
)
assert.throws(
  () =>
    preparePaymentRouteActivation({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      providerAccount: {
        ...route.providerAccount,
        capabilities: route.providerAccount.capabilities.filter(
          (entry) => entry.capability !== "PAYMENT_RECONCILIATION"
        ),
      },
      existingRoutes: [],
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_CAPABILITY_MISSING",
  "a checkout route must not accept money without broad reconciliation"
)

for (const provider of ["STRIPE", "MOLLIE"] as const) {
  const unrefreshableOAuthAccount = structuredClone(route.providerAccount)
  unrefreshableOAuthAccount.provider = provider
  unrefreshableOAuthAccount.connectionType = "OAUTH"
  unrefreshableOAuthAccount.credentialVersions[0].authScheme = "OAUTH2"
  assert.throws(
    () =>
      preparePaymentRouteActivation({
        studioId: "studio_1",
        locationId: "loc_dublin",
        currency: "EUR",
        purpose: "ON_SESSION",
        environment: "LIVE",
        providerAccount: unrefreshableOAuthAccount,
        existingRoutes: [route],
      }),
    (error) =>
      error instanceof PaymentRouteResolutionError &&
      error.code === "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
    `${provider} OAuth credentials without automatic refresh must not own a new route`
  )
}

assert.deepEqual(
  resolveStrictPaymentRoute({
    studioId: "studio_1",
    locationId: "loc_dublin",
    currency: "EUR",
    purpose: "ON_SESSION",
    environment: "LIVE",
    routes: [route],
    at: new Date("2026-08-04T00:00:00.000Z"),
  }),
  {
    routeId: "route_1",
    routeVersion: 3,
    providerAccountId: "account_1",
    provider: "MOLLIE",
    externalMerchantAccountId: "org_test",
    environment: "LIVE",
    studioId: "studio_1",
    locationId: "loc_dublin",
    locationScopeKey: "location:loc_dublin",
    currency: "eur",
    purpose: "ON_SESSION",
  }
)

function expectRouteError(
  code: PaymentRouteResolutionError["code"],
  change: (candidate: PaymentRouteCandidate) => void,
  overrides: Partial<Parameters<typeof resolveStrictPaymentRoute>[0]> = {}
) {
  const candidate = structuredClone(route)
  change(candidate)
  assert.throws(
    () =>
      resolveStrictPaymentRoute({
        studioId: "studio_1",
        locationId: "loc_dublin",
        currency: "EUR",
        purpose: "ON_SESSION",
        environment: "LIVE",
        routes: [candidate],
        at: new Date("2026-08-04T00:00:00.000Z"),
        ...overrides,
      }),
    (error) => error instanceof PaymentRouteResolutionError && error.code === code
  )
}

expectRouteError("PAYMENT_ROUTE_NOT_FOUND", () => {}, { locationId: "loc_cork" })
expectRouteError("PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE", (candidate) => {
  candidate.providerAccount.ownership = "LEGACY_PLATFORM_MANAGED"
})
expectRouteError("PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE", (candidate) => {
  candidate.providerAccount.acceptsNewPayments = false
})
expectRouteError("PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE", (candidate) => {
  candidate.providerAccount.connectionType = "LEGACY_CONNECT"
})
expectRouteError("PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE", (candidate) => {
  candidate.providerAccount.credentialVersions[0].expiresAt = new Date("2026-08-04T00:00:00.000Z")
})
expectRouteError("PAYMENT_ROUTE_CAPABILITY_MISSING", (candidate) => {
  candidate.providerAccount.capabilities = candidate.providerAccount.capabilities.filter(
    (entry) => entry.capability !== "FULL_REFUNDS"
  )
})
assert.throws(
  () =>
    preparePaymentRouteActivation({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      providerAccount: {
        ...route.providerAccount,
        capabilities: route.providerAccount.capabilities.filter(
          (entry) => entry.capability !== "HOSTED_CHECKOUT"
        ),
      },
      existingRoutes: [],
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_CAPABILITY_MISSING"
)
expectRouteError("PAYMENT_ROUTE_CURRENCY_UNAVAILABLE", (candidate) => {
  candidate.providerAccount.defaultCurrency = "USD"
  candidate.providerAccount.supportedCurrencies = []
})
expectRouteError("PAYMENT_ROUTE_SCOPE_MISMATCH", (candidate) => {
  candidate.providerAccount.studioId = "another_studio"
})

const legacyBraintreeOAuthRoute = structuredClone(route)
legacyBraintreeOAuthRoute.id = "legacy_braintree_oauth_route"
legacyBraintreeOAuthRoute.providerAccount.id = "legacy_braintree_oauth_account"
legacyBraintreeOAuthRoute.providerAccount.provider = "PAYPAL_BRAINTREE"
legacyBraintreeOAuthRoute.providerAccount.connectionType = "OAUTH"
legacyBraintreeOAuthRoute.providerAccount.credentialVersions[0].authScheme = "OAUTH2"
assert.throws(
  () =>
    preparePaymentRouteActivation({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      providerAccount: legacyBraintreeOAuthRoute.providerAccount,
      existingRoutes: [route],
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE",
  "a legacy Braintree OAuth account must not replace an existing working route"
)
assert.equal(route.status, "ACTIVE")
assert.throws(
  () =>
    resolveStrictPaymentRoute({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      routes: [legacyBraintreeOAuthRoute],
      at: new Date("2026-08-04T00:00:00.000Z"),
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_ACCOUNT_UNAVAILABLE"
)
assert.equal(
  paymentRouteCandidateIsAvailable(
    legacyBraintreeOAuthRoute,
    new Date("2026-08-04T00:00:00.000Z")
  ),
  false
)
assert.deepEqual(
  listAvailablePaymentRoutes(
    [legacyBraintreeOAuthRoute],
    new Date("2026-08-04T00:00:00.000Z")
  ),
  []
)

const duplicate = structuredClone(route)
duplicate.id = "route_2"
assert.throws(
  () =>
    resolveStrictPaymentRoute({
      studioId: "studio_1",
      locationId: "loc_dublin",
      currency: "EUR",
      purpose: "ON_SESSION",
      environment: "LIVE",
      routes: [route, duplicate],
    }),
  (error) =>
    error instanceof PaymentRouteResolutionError &&
    error.code === "PAYMENT_ROUTE_AMBIGUOUS"
)

const availabilityNow = new Date("2026-08-04T00:00:00.000Z")
assert.equal(paymentRouteCandidateIsAvailable(route, availabilityNow), true)
for (const mutate of [
  (candidate: PaymentRouteCandidate) => { candidate.status = "RETIRED" },
  (candidate: PaymentRouteCandidate) => { candidate.effectiveFrom = new Date("2026-08-05T00:00:00.000Z") },
  (candidate: PaymentRouteCandidate) => { candidate.effectiveUntil = availabilityNow },
  (candidate: PaymentRouteCandidate) => { candidate.providerAccount.status = "RESTRICTED" },
  (candidate: PaymentRouteCandidate) => { candidate.providerAccount.acceptsNewPayments = false },
  (candidate: PaymentRouteCandidate) => {
    candidate.providerAccount.capabilities = candidate.providerAccount.capabilities.filter(
      (entry) => entry.capability !== "HOSTED_CHECKOUT"
    )
  },
  (candidate: PaymentRouteCandidate) => { candidate.locationScopeKey = "STUDIO_DEFAULT" },
]) {
  const candidate = structuredClone(route)
  mutate(candidate)
  assert.equal(paymentRouteCandidateIsAvailable(candidate, availabilityNow), false)
}
assert.deepEqual(listAvailablePaymentRoutes([route], availabilityNow), [route])
assert.deepEqual(listAvailablePaymentRoutes([route, duplicate], availabilityNow), [])

const routingService = readFileSync(
  join(process.cwd(), "src/lib/payments/payment-routing-service.ts"),
  "utf8"
)
assert.match(
  routingService,
  /ACTIVATABLE_PAYMENT_ROUTE_PURPOSES:[\s\S]*"ON_SESSION"[\s\S]*"SAVED_METHOD_SETUP"[\s\S]*"OFF_SESSION"/
)
assert.match(
  routingService,
  /parsePaymentRoutePurpose[\s\S]*ACTIVATABLE_PAYMENT_ROUTE_PURPOSES\.includes/,
  "the public route parser must reject historical provider-subscription and card-present route purposes"
)
assert.match(
  routingService,
  /credentialVersions:\s*\{[\s\S]*?authScheme:\s*true/,
  "route activation and read surfaces must load the active credential scheme"
)
const activationStart = routingService.indexOf(
  "async function activateStudioPaymentRoutes"
)
const retirementStart = routingService.indexOf(
  "export async function retireStudioPaymentRoute",
  activationStart
)
const activationSource = routingService.slice(activationStart, retirementStart)
assert.match(
  routingService,
  /assertActivatablePaymentRoutePurpose\(input\.purpose\)/,
  "the direct server service must reject unsupported new route purposes before touching the database"
)
assert.match(
  activationSource,
  /purposes\.forEach\(assertActivatablePaymentRoutePurpose\)/,
  "the atomic account bundle must validate every technical route before touching the database"
)
assert.match(
  routingService,
  /STUDIO_PAYMENT_ACCOUNT_ROUTE_PURPOSES[\s\S]*"ON_SESSION"[\s\S]*"SAVED_METHOD_SETUP"[\s\S]*"OFF_SESSION"/,
  "one studio account must own checkout, saved-card setup, and rebilling together"
)
const accountLockIndex = activationSource.indexOf(
  'SELECT id FROM "PaymentProviderAccount"'
)
const accountReadIndex = activationSource.indexOf(
  "const account = await tx.paymentProviderAccount.findFirst"
)
const credentialPolicyIndex = activationSource.indexOf(
  "paymentProviderAccountHasUsableCredential(account, now)"
)
const existingRouteReadIndex = activationSource.indexOf(
  "const existingRoutes = await tx.paymentRoute.findMany"
)
const routeRetirementIndex = activationSource.indexOf(
  "await tx.paymentRoute.updateMany"
)
const routeCreateIndex = activationSource.indexOf(
  "await tx.paymentRoute.create"
)
assert.ok(
  accountLockIndex >= 0 &&
    accountReadIndex > accountLockIndex &&
    credentialPolicyIndex > accountReadIndex &&
    existingRouteReadIndex > credentialPolicyIndex &&
    routeRetirementIndex > existingRouteReadIndex &&
    routeCreateIndex > routeRetirementIndex,
  "the locked server path must reject an unsupported active credential before reading or mutating replacement routes"
)

const routeApi = readFileSync(
  join(process.cwd(), "src/app/api/studio/payment-providers/routes/route.ts"),
  "utf8"
)
assert.match(routeApi, /await activateStudioPaymentAccountRoutes\(/)
assert.match(routeApi, /body\?\.applyToAllPaymentFunctions !== true/)
// One-off payments only: a single ON_SESSION route, refused while the
// location still renews through another account.
assert.match(routeApi, /body\?\.paymentFunctions === "ONE_OFF_ONLY"/)
assert.match(routeApi, /await activateStudioOneOffPaymentAccountRoute\(/)
const oneOffActivation = routingService.slice(
  routingService.indexOf("export async function activateStudioOneOffPaymentAccountRoute(")
)
assert.match(oneOffActivation, /purpose: \{ in: \["SAVED_METHOD_SETUP", "OFF_SESSION"\] \}/)
assert.match(oneOffActivation, /activateStudioPaymentRoute\(\{ \.\.\.input, purpose: "ON_SESSION" \}\)/)

console.log("strict provider payment routing logic passed")
