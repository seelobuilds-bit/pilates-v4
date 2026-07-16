import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { decrementClientCredit, incrementClientCredit } from "../../src/lib/location-scoped-credits"
import {
  applyManualCreditAdjustment,
  ManualCreditAdjustmentError,
  parseManualCreditDelta,
} from "../../src/lib/manual-credit-adjustment"

const repoRoot = process.cwd()

function readSource(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8")
}

const creditRoute = readSource("src/app/api/studio/clients/[clientId]/credits/route.ts")
const manualAdjustment = readSource("src/lib/manual-credit-adjustment.ts")
const teacherRoute = readSource("src/app/api/teacher/clients/[clientId]/route.ts")
const teacherPage = readSource("src/app/(dashboard)/teacher/clients/[clientId]/page.tsx")
const clientCollectionRoute = readSource("src/app/api/studio/clients/route.ts")
const newClientPage = readSource("src/app/(dashboard)/studio/clients/new/page.tsx")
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
  /applyManualCreditAdjustment\(tx,/,
  "Owner adjustments should use the shared canonical manual-credit write path"
)
assert.match(
  creditRoute,
  /else if \(requestedLocationId\) \{[\s\S]*Location credits are not enabled for this studio/,
  "A location request must fail closed when the studio uses global credits"
)
assert.match(
  manualAdjustment,
  /TransactionIsolationLevel\.Serializable/,
  "Manual adjustments should serialize legacy conversion, idempotency, and reconciliation"
)
assert.match(
  manualAdjustment,
  /error instanceof Prisma\.PrismaClientKnownRequestError && error\.code === "P2034"/,
  "Serializable write conflicts should be retried"
)
assert.match(
  manualAdjustment,
  /kind: ClientCreditGrantKind\.LEGACY/,
  "A real legacy balance should be preserved as a grant before the first grant-backed adjustment"
)
assert.match(
  manualAdjustment,
  /kind: ClientCreditGrantKind\.MANUAL/,
  "Positive owner adjustments should create manual credit grants"
)
assert.match(
  creditRoute,
  /source: "studio_manual_credit_adjustment"/,
  "Owner adjustments should retain an auditable ledger source"
)
assert.match(
  manualAdjustment,
  /reconcileFastBalanceWithGrants: true/,
  "Every manual adjustment should reconcile the raw cache before recording ledger balanceAfter"
)
assert.match(
  manualAdjustment,
  /decrementClientCredit\(tx,/,
  "Negative owner adjustments should debit the same grant-backed balance used by booking"
)
assert.match(
  creditRoute,
  /totalCredits: creditSummary\.total/,
  "Owner adjustments should return their usable canonical total"
)
assert.match(
  manualAdjustment,
  /return getClientCreditSummary\(tx,/,
  "The Reformed adjustment response should use the same usable balance as booking"
)
assert.match(
  creditRoute,
  /runSerializableManualCreditTransaction/,
  "Legacy-to-grant transitions at every studio should use serializable retries"
)
assert.match(
  manualAdjustment,
  /clientLocationCreditBalance\.findUnique[\s\S]*kind: ClientCreditGrantKind\.LEGACY/,
  "A first location adjustment must preserve its legacy cached balance as a grant"
)
assert.match(
  manualAdjustment,
  /TransactionIsolationLevel\.Serializable[\s\S]*manualCreditOperationId/,
  "Serializable retries and a durable operation id should make request replay safe"
)
assert.doesNotMatch(
  manualAdjustment,
  /SELECT id FROM "Client"[\s\S]*FOR UPDATE/,
  "Manual removal must not lock Client before a purchased grant's Payment"
)
assert.match(
  manualAdjustment,
  /grantHistory === 0/,
  "Legacy cached value must only be materialized before grant history exists"
)
assert.match(
  teacherRoute,
  /applyManualCreditAdjustment\(tx,[\s\S]*source: "teacher_manual_credit_adjustment"/,
  "Teacher adjustments should use the same grant and ledger authority as owner adjustments"
)
assert.doesNotMatch(
  teacherRoute,
  /data:\s*\{[\s\S]{0,120}credits:\s*nextCredits/,
  "Teacher adjustments must never directly overwrite Client.credits"
)
assert.match(
  teacherRoute,
  /teacher\.studio\.locationScopedCreditsEnabled[\s\S]*Location is required/,
  "Teacher adjustments must require an explicit location in location-scoped studios"
)
assert.match(
  teacherPage,
  /operationId: crypto\.randomUUID\(\)[\s\S]*locationId: creditAdjustLocationId/,
  "Teacher controls should send a replay-safe operation id and selected location"
)
assert.match(
  clientCollectionRoute,
  /credits: 0,[\s\S]*incrementClientCredit\(tx,[\s\S]*source: "studio_initial_manual_credit"/,
  "Starting credits should be created as a grant and ledger entry in the client transaction"
)
assert.doesNotMatch(
  clientCollectionRoute,
  /credits:\s*credits\s*\|\|\s*0/,
  "Studio client creation must not seed an untracked raw credit balance"
)
assert.match(
  clientCollectionRoute,
  /studio\.locationScopedCreditsEnabled[\s\S]*Location is required for starting credits/,
  "Location-scoped starting credits should fail closed without a valid location"
)
assert.match(
  newClientPage,
  /Credit Location/,
  "The new-client screen should show the scope for location-specific starting credits"
)
assert.match(
  newClientPage,
  /locationId: creditLocationId/,
  "The selected starting-credit location should be sent to the server"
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
  /body: JSON\.stringify\(\{ delta, operationId: crypto\.randomUUID\(\) \}\)/,
  "The owner control should send a delta with a replay-safe operation id"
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

assert.equal(parseManualCreditDelta("4"), 4)
assert.equal(parseManualCreditDelta(1.5), null, "Fractional manual credits must fail closed")
assert.equal(parseManualCreditDelta(501), null, "Unbounded manual adjustments must fail closed")

async function runBehavioralChecks() {
  const globalLedgerRows: Array<{ balanceAfter: number }> = []
  const globalClientWrites: unknown[] = []
  const globalTx = {
    clientCreditGrant: {
      create: async () => ({ id: "manual-grant" }),
      aggregate: async () => ({ _sum: { remainingCredits: 4 } }),
      findMany: async () => [],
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
    $queryRaw: async () => [{ id: "one-credit-grant" }],
    clientCreditGrant: {
      findFirst: async () => {
        grantSelectionCount += 1
        return grantSelectionCount === 1
          ? { id: "one-credit-grant", remainingCredits: 1, clientBookingPlanId: null }
          : null
      },
      updateMany: async () => ({ count: 0 }),
      count: async () => 1,
      findMany: async () => [
        {
          id: "one-credit-grant",
          kind: "MANUAL",
          status: "ACTIVE",
          totalCredits: 1,
          remainingCredits: 1,
          startsAt: new Date("2026-01-01T00:00:00.000Z"),
          expiresAt: null,
          source: "manual",
          metadata: null,
          studioId: "riverflow",
          studio: { locationScopedCreditsEnabled: false },
          clientId: "client",
          locationId: null,
          paymentId: null,
          clientBookingPlanId: null,
          payment: null,
          ledger: [],
        },
      ],
    },
    payment: {
      findUnique: async () => null,
      findMany: async () => [],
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
      findMany: async () => [],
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

  let replayMutationCount = 0
  const replayTx = {
    $queryRaw: async () => [{ id: "client" }],
    clientCreditLedger: {
      findFirst: async () => ({
        metadata: {
          manualCreditOperationId: "operation-1",
          requestedDelta: 1,
        },
      }),
      create: async () => {
        replayMutationCount += 1
      },
    },
    clientCreditGrant: {
      groupBy: async (args: { _sum?: unknown }) =>
        args._sum
          ? [{ clientId: "client", _sum: { remainingCredits: 5 } }]
          : [{ clientId: "client" }],
      create: async () => {
        replayMutationCount += 1
      },
      findMany: async () => [],
    },
    client: {
      findFirst: async () => ({ id: "client" }),
      findMany: async () => [{ id: "client", credits: 99 }],
    },
    payment: {
      findMany: async () => [],
    },
  } as unknown as Parameters<typeof applyManualCreditAdjustment>[0]

  const replay = await applyManualCreditAdjustment(replayTx, {
    studio: { id: "riverflow", locationScopedCreditsEnabled: false },
    clientId: "client",
    delta: 1,
    operationId: "operation-1",
    source: "studio_manual_credit_adjustment",
    actor: { userId: "owner", role: "OWNER" },
  })
  assert.equal(replay.total, 5, "A replay should return the current canonical grant total")
  assert.equal(replayMutationCount, 0, "A replayed operation must not grant or debit credits twice")

  await assert.rejects(
    applyManualCreditAdjustment(replayTx, {
      studio: { id: "riverflow", locationScopedCreditsEnabled: false },
      clientId: "client",
      delta: 2,
      operationId: "operation-1",
      source: "studio_manual_credit_adjustment",
      actor: { userId: "owner", role: "OWNER" },
    }),
    (error) =>
      error instanceof ManualCreditAdjustmentError &&
      error.status === 409,
    "Reusing an operation id for a different delta must fail with a conflict"
  )
}

runBehavioralChecks()
  .then(() => console.log("Client manual credit adjustment logic passed"))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
