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
      { capability: "WEBHOOKS", status: "AVAILABLE" },
      { capability: "FULL_REFUNDS", status: "AVAILABLE" },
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
    providerAccount: { ...route.providerAccount, acceptsNewPayments: false },
    existingRoutes: [route],
  }),
  {
    locationId: "loc_dublin",
    locationScopeKey: "location:loc_dublin",
    currency: "eur",
    purpose: "ON_SESSION",
    environment: "LIVE",
    version: 4,
    requiredCapabilities: ["PAYMENTS", "HOSTED_CHECKOUT", "WEBHOOKS", "FULL_REFUNDS"],
    retireRouteIds: ["route_1"],
  }
)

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
  /credentialVersions:\s*\{[\s\S]*?authScheme:\s*true/,
  "route activation and read surfaces must load the active credential scheme"
)
const activationStart = routingService.indexOf(
  "export async function activateStudioPaymentRoute"
)
const retirementStart = routingService.indexOf(
  "export async function retireStudioPaymentRoute",
  activationStart
)
const activationSource = routingService.slice(activationStart, retirementStart)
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
assert.match(routeApi, /await activateStudioPaymentRoute\(/)

console.log("strict provider payment routing logic passed")
