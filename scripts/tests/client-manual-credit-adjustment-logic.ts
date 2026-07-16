import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { decrementClientCredit, incrementClientCredit } from "../../src/lib/location-scoped-credits"

const repoRoot = process.cwd()

function readSource(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8")
}

const creditRoute = readSource("src/app/api/studio/clients/[clientId]/credits/route.ts")
const profileRoute = readSource("src/app/api/studio/clients/[clientId]/route.ts")
const profilePage = readSource("src/app/(dashboard)/studio/clients/[clientId]/page.tsx")
const entityLoader = readSource("src/lib/reporting/entity-loaders.ts")
const creditEngine = readSource("src/lib/location-scoped-credits.ts")
const demoCreditRoute = readSource("src/app/api/demo/clients/[clientId]/credits/route.ts")

assert.match(
  creditRoute,
  /if \(studio\.locationScopedCreditsEnabled\) \{[\s\S]*Location is required/,
  "Only location-scoped studios should require a location for manual adjustments"
)
assert.match(
  creditRoute,
  /if \(!studio\.locationScopedCreditsEnabled\) \{[\s\S]*clientCreditGrant\.count/,
  "Non-location-scoped studios should reconcile against grant history"
)
assert.match(
  creditRoute,
  /else if \(requestedLocationId\) \{[\s\S]*Location credits are not enabled for this studio/,
  "A location request must fail closed when the studio uses global credits"
)
assert.match(
  creditRoute,
  /TransactionIsolationLevel\.Serializable/,
  "Global credit adjustments should serialize legacy conversion and balance reconciliation"
)
assert.match(
  creditRoute,
  /error instanceof Prisma\.PrismaClientKnownRequestError && error\.code === "P2034"/,
  "Serializable write conflicts should be retried"
)
assert.match(
  creditRoute,
  /kind: ClientCreditGrantKind\.LEGACY/,
  "A real legacy balance should be preserved as a grant before the first grant-backed adjustment"
)
assert.match(
  creditRoute,
  /kind: ClientCreditGrantKind\.MANUAL/,
  "Positive owner adjustments should create manual credit grants"
)
assert.match(
  creditRoute,
  /source: "studio_manual_credit_adjustment"/,
  "Owner adjustments should retain an auditable ledger source"
)
assert.match(
  creditRoute,
  /reconcileFastBalanceWithGrants: true/,
  "Every manual adjustment should reconcile the raw cache before recording ledger balanceAfter"
)
assert.match(
  creditRoute,
  /decrementClientCredit\(tx,/,
  "Negative owner adjustments should debit the same grant-backed balance used by booking"
)
assert.match(
  creditRoute,
  /return \{ balances: \[\], totalCredits \}/,
  "Non-location adjustments should return their usable grant-backed total"
)
assert.match(
  creditRoute,
  /getClientCreditSummary\(tx,/,
  "The Reformed adjustment response should use the same usable balance as booking"
)
assert.match(
  creditRoute,
  /const result = await runSerializableCreditAdjustment\(adjustCredits\)/,
  "Legacy-to-grant transitions at every studio should use serializable retries"
)
assert.match(
  creditRoute,
  /else if \(location\)[\s\S]*clientLocationCreditBalance\.findUnique[\s\S]*kind: ClientCreditGrantKind\.LEGACY/,
  "A first location adjustment must preserve its legacy cached balance as a grant"
)
assert.match(
  creditEngine,
  /clientCreditGrant\.updateMany\(\{[\s\S]*remainingCredits: \{ gt: 0 \}[\s\S]*remainingCredits: \{ decrement: 1 \}/,
  "Grant debits must claim a positive balance conditionally before decrementing"
)
assert.doesNotMatch(
  creditEngine,
  /clientCreditGrant\.update\(\{\s*where: \{ id: grant\.id \},\s*data: \{ remainingCredits: \{ decrement: 1 \} \}/,
  "No grant debit should use an unguarded decrement"
)
assert.match(
  creditEngine,
  /const fastBalanceAfter = await updateFastBalance[\s\S]*reconcileFastBalanceWithActiveGrants[\s\S]*balanceAfter/,
  "Opted-in grant mutations should reconcile before persisting their ledger balanceAfter"
)

assert.doesNotMatch(
  profileRoute,
  /credits:\s*body\.credits/,
  "Generic profile updates must never overwrite a credit balance"
)
assert.match(
  profilePage,
  /fetch\(`\/api\/studio\/clients\/\$\{resolvedParams\.clientId\}\/credits`/,
  "The non-location owner control should use the transactional credit endpoint"
)
assert.match(
  profilePage,
  /body: JSON\.stringify\(\{ delta \}\)/,
  "The owner control should send a delta rather than an absolute legacy balance"
)
assert.doesNotMatch(
  profilePage,
  /credits:\s*client\.credits/,
  "Unrelated profile saves should not echo credits back to the generic profile endpoint"
)
assert.match(
  entityLoader,
  /await getClientCreditSummary\(db,/,
  "Non-location owner profiles should display the same usable grant-backed total as booking"
)
assert.match(
  entityLoader,
  /client: visibleClient/,
  "The grant-backed total should be returned in the owner profile client payload"
)
assert.match(
  demoCreditRoute,
  /where: \{ id: clientId, studioId \}/,
  "The build-generated demo mirror should have a studio-scoped compatible credit endpoint"
)
assert.match(
  demoCreditRoute,
  /return NextResponse\.json\(\{ balances: \[\], totalCredits \}\)/,
  "The demo credit endpoint should preserve the owner page response contract"
)

async function runBehavioralChecks() {
  const globalLedgerRows: Array<{ balanceAfter: number }> = []
  const globalClientWrites: unknown[] = []
  const globalTx = {
    clientCreditGrant: {
      create: async () => ({ id: "manual-grant" }),
      aggregate: async () => ({ _sum: { remainingCredits: 4 } }),
    },
    client: {
      update: async (args: { data: { credits: unknown } }) => {
        globalClientWrites.push(args.data.credits)
        return { credits: 15 }
      },
    },
    clientCreditLedger: {
      create: async (args: { data: { balanceAfter: number } }) => {
        globalLedgerRows.push({ balanceAfter: args.data.balanceAfter })
        return { id: "ledger" }
      },
    },
    payment: {
      findMany: async () => [],
    },
  } as unknown as Parameters<typeof incrementClientCredit>[0]

  const globalResult = await incrementClientCredit(globalTx, {
    studio: { locationScopedCreditsEnabled: false },
    studioId: "riverflow",
    clientId: "client",
    amount: 4,
    reconcileFastBalanceWithGrants: true,
    ledger: { reason: "manual", source: "studio_manual_credit_adjustment" },
  })

  assert.equal(globalResult.balanceAfter, 4, "Global additions should return the active grant total")
  assert.deepEqual(
    globalClientWrites,
    [{ increment: 4 }, 4],
    "A stale raw balance should be incremented under lock and then reconciled to active grants"
  )
  assert.equal(globalLedgerRows[0]?.balanceAfter, 4, "The audit ledger must record the usable balance, not stale raw credits")

  let grantSelectionCount = 0
  const lostDebitTx = {
    clientCreditGrant: {
      findFirst: async () => {
        grantSelectionCount += 1
        return grantSelectionCount === 1
          ? { id: "one-credit-grant", remainingCredits: 1, clientBookingPlanId: null }
          : null
      },
      updateMany: async () => ({ count: 0 }),
      count: async () => 1,
    },
  } as unknown as Parameters<typeof decrementClientCredit>[0]

  const lostDebit = await decrementClientCredit(lostDebitTx, {
    studio: { locationScopedCreditsEnabled: false },
    studioId: "riverflow",
    clientId: "client",
    ledger: { reason: "manual remove" },
  })
  assert.equal(lostDebit.ok, false, "A concurrently consumed final credit must not be decremented below zero")

  let reformedAggregateCalls = 0
  const reformedLedgerRows: Array<{ balanceAfter: number }> = []
  const reformedTx = {
    clientCreditGrant: {
      create: async () => ({ id: "reformed-grant" }),
      aggregate: async () => {
        reformedAggregateCalls += 1
        return { _sum: { remainingCredits: 6 } }
      },
    },
    clientLocationCreditBalance: {
      upsert: async () => ({ credits: 6 }),
    },
    clientCreditLedger: {
      create: async (args: { data: { balanceAfter: number } }) => {
        reformedLedgerRows.push({ balanceAfter: args.data.balanceAfter })
        return { id: "reformed-ledger" }
      },
    },
    payment: {
      findMany: async () => [],
    },
  } as unknown as Parameters<typeof incrementClientCredit>[0]

  const reformedResult = await incrementClientCredit(reformedTx, {
    studio: { locationScopedCreditsEnabled: true },
    studioId: "reformed",
    clientId: "client",
    locationId: "location",
    amount: 1,
    reconcileFastBalanceWithGrants: true,
    ledger: { reason: "manual location credit" },
  })
  assert.equal(reformedResult.balanceAfter, 6)
  assert.equal(reformedAggregateCalls, 1, "Location adjustments should project active grants")
  assert.equal(reformedLedgerRows[0]?.balanceAfter, 6, "Location ledgers should record the usable balance")
}

runBehavioralChecks()
  .then(() => console.log("Client manual credit adjustment logic passed"))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
