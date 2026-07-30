import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  getClientCreditSummaries,
  isCreditPaymentSnapshotEligible,
} from "../../src/lib/location-scoped-credits"
import { buildClientVisibleLocations } from "../../src/lib/client-visible-locations"

const routeSource = readFileSync(path.join(process.cwd(), "src", "app", "api", "studio", "clients", "route.ts"), "utf8")
const pageSource = readFileSync(path.join(process.cwd(), "src", "app", "(dashboard)", "studio", "clients", "page.tsx"), "utf8")
const hqStudioRoute = readFileSync(
  path.join(process.cwd(), "src", "app", "api", "hq", "studios", "[studioId]", "route.ts"),
  "utf8"
)
const publicClientsRoute = readFileSync(
  path.join(process.cwd(), "src", "app", "api", "public", "v1", "clients", "route.ts"),
  "utf8"
)

assert.match(
  routeSource,
  /locationScopedCreditsEnabled: true/,
  "Client list API should read whether the studio uses location-scoped credits"
)
assert.match(
  routeSource,
  /getClientCreditSummaries\(db,/,
  "Client list API should use the same authoritative projection as booking"
)
assert.match(
  routeSource,
  /creditBalances = creditSummary\.balances\.map/,
  "Client list API should expose projected per-location balances"
)
assert.match(
  routeSource,
  /buildClientVisibleLocations\(\{/,
  "Client list API should derive visible locations without exposing historical markers"
)
assert.match(
  routeSource,
  /credits: creditSummary\.total/,
  "Client list API must not return stale cached totals"
)
assert.match(
  pageSource,
  /creditBalances\?: Array<\{/,
  "Client list UI type should include location credit balances"
)
assert.match(
  pageSource,
  /function getClientCreditTotal\(client: Client\)/,
  "Client list UI should derive the visible total from location balances"
)
assert.match(
  pageSource,
  /function ClientCredits\(/,
  "Client list UI should render credits through the shared credit display"
)
assert.doesNotMatch(
  pageSource,
  /\{client\.credits\} credits/,
  "Client list UI should not show the legacy credit field directly on mobile"
)
assert.match(
  hqStudioRoute,
  /locationScopedCreditsEnabled !== existingStudio\.locationScopedCreditsEnabled[\s\S]*clientCreditGrant\.count[\s\S]*clientCreditLedger\.count[\s\S]*credits: \{ not: 0 \}[\s\S]*clientLocationCreditBalance\.count[\s\S]*clientBookingPlan\.count[\s\S]*giftPurchase\.count[\s\S]*bookingSettlementPlan: \{ not: Prisma\.DbNull \}/,
  "HQ must inspect every durable credit authority before changing a studio's credit scope"
)
assert.match(
  hqStudioRoute,
  /CREDIT_SCOPE_MIGRATION_REQUIRED[\s\S]*status: 409/,
  "An established studio must require an audited migration instead of silently changing credit scope"
)
assert.match(
  publicClientsRoute,
  /getClientCreditSummaries\(db,[\s\S]*credits: creditSummaries\.get\(client\.id\)\?\.total \?\? client\.credits[\s\S]*data: visibleClients/,
  "Public client exports should expose canonical credits instead of a location-blind cache"
)

const settledPayment = {
  amount: 11_000,
  currency: "gbp",
  status: "SUCCEEDED",
}
assert.equal(
  isCreditPaymentSnapshotEligible({
    ...settledPayment,
    refunds: [{ amountMinor: 11_000, currency: "gbp", status: "SUCCEEDED" }],
  }),
  false,
  "a completed full refund must be hidden even while Payment.status still lags"
)
assert.equal(
  isCreditPaymentSnapshotEligible({
    ...settledPayment,
    status: "PARTIALLY_REFUNDED",
    refunds: [{ amountMinor: 5_000, currency: "gbp", status: "SUCCEEDED" }],
  }),
  true,
  "a completed partial refund must retain the remaining purchase entitlement"
)
assert.equal(
  isCreditPaymentSnapshotEligible({
    ...settledPayment,
    refunds: [{ amountMinor: 5_000, currency: "gbp", status: "PENDING" }],
  }),
  false,
  "an in-flight refund must hide the purchase while its result is undecided"
)
assert.equal(
  isCreditPaymentSnapshotEligible({
    ...settledPayment,
    refunds: [{ amountMinor: 11_000, currency: "gbp", status: "FAILED" }],
  }),
  true,
  "a failed refund attempt must not remove a settled entitlement"
)
assert.equal(
  isCreditPaymentSnapshotEligible(null),
  true,
  "manual and legacy grants without payments remain eligible"
)

assert.deepEqual(
  buildClientVisibleLocations({
    bookingLocations: [{ id: "enniskillen", name: "Enniskillen" }],
    creditBalances: [
      { locationId: "enniskillen", locationName: "Enniskillen", credits: 0 },
      { locationId: "donegal", locationName: "Donegal Town", credits: 0 },
    ],
    bookingPlans: [
      {
        status: "cancelled",
        locationId: "donegal",
        locationName: "Donegal Town",
      },
    ],
    sourceLocations: [
      { id: "enniskillen", name: "Enniskillen" },
      { id: "donegal", name: "Donegal Town" },
    ],
  }),
  [{ id: "enniskillen", name: "Enniskillen" }],
  "zero-credit source markers and cancelled plans must not tag a client with both locations"
)

assert.deepEqual(
  buildClientVisibleLocations({
    bookingLocations: [],
    creditBalances: [
      { locationId: "donegal", locationName: "Donegal Town", credits: 0 },
    ],
    bookingPlans: [],
    sourceLocations: [{ id: "donegal", name: "Donegal Town" }],
  }),
  [{ id: "donegal", name: "Donegal Town" }],
  "a single unambiguous migrated home-location marker should remain visible"
)

assert.deepEqual(
  buildClientVisibleLocations({
    bookingLocations: [],
    creditBalances: [
      { locationId: "enniskillen", locationName: "Enniskillen", credits: 0 },
      { locationId: "donegal", locationName: "Donegal Town", credits: 0 },
    ],
    bookingPlans: [],
    sourceLocations: [
      { id: "enniskillen", name: "Enniskillen" },
      { id: "donegal", name: "Donegal Town" },
    ],
  }),
  [],
  "conflicting zero-credit markers must not claim that the client belongs to both locations"
)

assert.deepEqual(
  buildClientVisibleLocations({
    bookingLocations: [],
    creditBalances: [
      { locationId: "donegal", locationName: "Donegal Town", credits: 3 },
    ],
    bookingPlans: [
      {
        status: "ending",
        locationId: "enniskillen",
        locationName: "Enniskillen",
      },
    ],
    sourceLocations: [],
  }),
  [
    { id: "donegal", name: "Donegal Town" },
    { id: "enniskillen", name: "Enniskillen" },
  ],
  "positive credits and current plans should remain legitimate visible associations"
)

async function runBehavioralChecks() {
  let activeWhere: unknown = null
  const tx = {
    clientCreditGrant: {
      findMany: async () => [],
      groupBy: async (args: { _sum?: unknown; where: unknown }) => {
        if (args._sum) {
          activeWhere = args.where
          return [
            {
              clientId: "client_1",
              locationId: "enniskillen",
              _sum: { remainingCredits: 3 },
            },
            {
              clientId: "client_1",
              locationId: "legacy_location",
              _sum: { remainingCredits: 4 },
            },
          ]
        }
        return [
          { clientId: "client_1", locationId: "enniskillen" },
          { clientId: "client_1", locationId: "donegal" },
        ]
      },
    },
    clientLocationCreditBalance: {
      findMany: async () => [
        {
          clientId: "client_1",
          locationId: "enniskillen",
          credits: 7,
          location: { id: "enniskillen", name: "Enniskillen" },
        },
        {
          clientId: "client_1",
          locationId: "donegal",
          credits: 5,
          location: { id: "donegal", name: "Donegal" },
        },
        {
          clientId: "client_1",
          locationId: "legacy_location",
          credits: 2,
          location: { id: "legacy_location", name: "Legacy Location" },
        },
      ],
    },
    payment: {
      findMany: async () => [
        {
          id: "payment_fully_refunded",
          ...settledPayment,
          refunds: [
            { amountMinor: 11_000, currency: "gbp", status: "SUCCEEDED" },
          ],
        },
      ],
    },
    location: {
      findMany: async () => [
        { id: "donegal", name: "Donegal" },
        { id: "enniskillen", name: "Enniskillen" },
      ],
    },
    client: {},
    clientCreditLedger: {},
    clientBookingPlan: {},
  }

  const summaries = await getClientCreditSummaries(
    tx as unknown as Parameters<typeof getClientCreditSummaries>[0],
    {
      studio: { locationScopedCreditsEnabled: true },
      studioId: "reformed",
      clientIds: ["client_1"],
      now: new Date("2026-07-13T12:00:00.000Z"),
    }
  )
  assert.deepEqual(summaries.get("client_1"), {
    locationScoped: true,
    total: 3,
    balances: [
      { locationId: "donegal", locationName: "Donegal", credits: 0 },
      { locationId: "enniskillen", locationName: "Enniskillen", credits: 3 },
    ],
  }, "inactive locations must not inflate usable totals or current location displays")
  assert.deepEqual(
    (activeWhere as {
      AND: Array<{
        OR?: Array<{ paymentId?: null | { notIn?: string[] } }>
      }>
    }).AND[1].OR,
    [
      { paymentId: null },
      { paymentId: { notIn: ["payment_fully_refunded"] } },
    ],
    "the batched projection must exclude a proven full refund without hiding paymentless credits"
  )
}

runBehavioralChecks()
  .then(() => console.log("Client list location credit logic passed"))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
