import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { decrementClientCredit, incrementClientCredit } from "../../src/lib/location-scoped-credits"
import {
  applyManualCreditAdjustment,
  ManualCreditAdjustmentError,
  parseManualCreditDelta,
  parseManualCreditType,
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
const demoProfileRoute = readSource("src/app/api/demo/clients/[clientId]/route.ts")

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
  /maxWait: 10_000,[\s\S]*timeout: 30_000/,
  "Manual adjustments must allow their reconciliation checks to outlive Prisma's five-second default"
)
assert.match(
  manualAdjustment,
  /error instanceof Prisma\.PrismaClientKnownRequestError && error\.code === "P2034"/,
  "Serializable write conflicts should be retried"
)
assert.match(
  creditEngine,
  /automatic_legacy_credit_balance_materialization[\s\S]*kind: ClientCreditGrantKind\.LEGACY/,
  "The shared grant writer should preserve a real legacy balance before every first grant-backed write"
)
assert.match(
  manualAdjustment,
  /ClientCreditGrantKind\.MANUAL/,
  "Positive owner adjustments should create manual credit grants"
)
assert.match(
  creditRoute,
  /parseManualCreditType\(body\.creditType\)[\s\S]*creditType,[\s\S]*membershipPlanId,/,
  "Owner adjustments should parse and forward the explicit credit target"
)
assert.match(
  creditRoute,
  /body\.membershipPlanId !== undefined &&[\s\S]*body\.membershipPlanId !== null &&[\s\S]*typeof body\.membershipPlanId !== "string"/,
  "A null membership selection should remain a valid general-credit request"
)
assert.match(
  manualAdjustment,
  /kind: membershipGrantPlan[\s\S]*ClientCreditGrantKind\.MEMBERSHIP[\s\S]*ClientCreditGrantKind\.MANUAL/,
  "Owner membership additions should create membership grants without changing general grants"
)
assert.match(
  manualAdjustment,
  /clientBookingPlanId: membershipGrantPlan\?\.id \|\| null/,
  "A studio-added membership credit should retain exact plan lineage"
)
assert.match(
  manualAdjustment,
  /startsAt: membershipGrantPlan \? now : null,[\s\S]*expiresAt: membershipGrantPlan\?\.expiresAt \|\| null/,
  "A studio-added membership credit should be bounded to the current membership period"
)
assert.match(
  manualAdjustment,
  /status: \{ in: \["active", "ending"\] \}[\s\S]*membershipPlan\.locationId !== location\?\.id/,
  "Membership credit validation should require a current plan in the selected location"
)
assert.match(
  manualAdjustment,
  /existingCreditType !== creditType[\s\S]*existingLocationId !== \(location\?\.id \|\| null\)[\s\S]*existingPlanId !== membershipPlanId/,
  "Operation replay checks should cover credit type, location, and membership plan"
)
assert.match(
  manualAdjustment,
  /input\.source !== "studio_manual_credit_adjustment" \|\| input\.actor\.role !== "OWNER"/,
  "Teacher and non-owner paths must not create membership credits"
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
  creditEngine,
  /clientLocationCreditBalance\.findUnique[\s\S]*kind: ClientCreditGrantKind\.LEGACY/,
  "A first location grant must preserve its legacy cached balance"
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
  creditEngine,
  /grantHistory > 0\) return null/,
  "Legacy cached value must only be materialized before grant history exists"
)
assert.match(
  creditEngine,
  /pg_advisory_xact_lock[\s\S]*materializeLegacyBalanceBeforeFirstGrant/,
  "First-grant transitions must serialize against concurrent legacy debits"
)
assert.match(
  creditEngine,
  /pg_advisory_xact_lock\([\s\S]{0,180}\)::text AS "lockAcquired"/,
  "The transition lock must cast PostgreSQL void so Prisma can deserialize it"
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
  /body: JSON\.stringify\(\{[\s\S]*delta,[\s\S]*operationId: crypto\.randomUUID\(\)/,
  "The owner control should send a delta with a replay-safe operation id"
)
assert.match(
  profilePage,
  /creditType:[\s\S]*membershipPlanId:/,
  "The owner profile should submit the selected credit target and exact membership plan"
)
assert.match(
  profilePage,
  /Current membership credit[\s\S]*Choose current membership/,
  "The owner profile should offer a current-membership credit target"
)
assert.match(
  profilePage,
  /currentIntervalEnd[\s\S]*expire at the end of its current period/,
  "The owner profile should explain that membership top-ups are bounded to the current period"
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
  /applyManualCreditAdjustment\([\s\S]*balances: creditSummary\.balances\.map[\s\S]*totalCredits: creditSummary\.total/,
  "The demo credit endpoint should preserve the owner page response contract"
)
assert.doesNotMatch(
  demoProfileRoute,
  /data:\s*\{[\s\S]{0,500}\bcredits\s*,/,
  "The generic demo profile route must not bypass the canonical credit grant and ledger endpoint"
)

assert.equal(parseManualCreditDelta("4"), 4)
assert.equal(parseManualCreditDelta(1.5), null, "Fractional manual credits must fail closed")
assert.equal(parseManualCreditDelta(501), null, "Unbounded manual adjustments must fail closed")
assert.equal(parseManualCreditType(undefined), "GENERAL", "Existing callers should remain general by default")
assert.equal(parseManualCreditType("GENERAL"), "GENERAL")
assert.equal(parseManualCreditType("MEMBERSHIP"), "MEMBERSHIP")
assert.equal(parseManualCreditType("PACK"), null, "Unknown credit targets must fail closed")

async function runBehavioralChecks() {
  const transitionGrants: Array<Record<string, unknown>> = []
  const transitionLedgers: Array<Record<string, unknown>> = []
  const transitionTx = {
    $queryRaw: async () => [{ pg_advisory_xact_lock: "" }],
    clientCreditGrant: {
      count: async () => 0,
      create: async (args: { data: Record<string, unknown> }) => {
        transitionGrants.push(args.data)
        return { id: `grant-${transitionGrants.length}` }
      },
    },
    client: {
      findFirst: async () => ({ credits: 6 }),
      update: async () => ({ credits: 11 }),
    },
    clientCreditLedger: {
      create: async (args: { data: Record<string, unknown> }) => {
        transitionLedgers.push(args.data)
        return { id: `ledger-${transitionLedgers.length}` }
      },
    },
  } as unknown as Parameters<typeof incrementClientCredit>[0]

  const transitionResult = await incrementClientCredit(transitionTx, {
    studio: { locationScopedCreditsEnabled: false },
    studioId: "riverflow",
    clientId: "legacy-client",
    amount: 5,
    ledger: { reason: "credit_purchase", source: "stripe" },
    grant: { kind: "PACK", title: "Intro Offer" },
  })
  assert.equal(transitionResult.balanceAfter, 11)
  assert.equal(transitionGrants.length, 2, "The old cache and new purchase should become separate grants")
  assert.equal(transitionGrants[0]?.kind, "LEGACY")
  assert.equal(transitionGrants[0]?.remainingCredits, 6)
  assert.equal(transitionGrants[1]?.remainingCredits, 5)
  assert.equal(transitionLedgers[0]?.balanceAfter, 6)
  assert.equal(transitionLedgers[1]?.balanceAfter, 11)

  const globalLedgerRows: Array<{ balanceAfter: number }> = []
  const globalClientWrites: unknown[] = []
  const globalTx = {
    $queryRaw: async () => [{ pg_advisory_xact_lock: "" }],
    clientCreditGrant: {
      count: async () => 1,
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
    $queryRaw: async () => [{ pg_advisory_xact_lock: "" }],
    clientCreditGrant: {
      count: async () => 1,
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
          requestedDelta: -1,
        },
        locationId: null,
        // A general adjustment may have consumed a membership-backed grant.
        // Its lineage must not turn a GENERAL replay into a plan-targeted one.
        clientBookingPlanId: "consumed-membership-grant-plan",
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
    delta: -1,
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

  const membershipPeriodStart = new Date("2026-07-01T00:00:00.000Z")
  const membershipPeriodEnd = new Date("2026-08-01T00:00:00.000Z")
  const membershipNow = new Date("2026-07-16T12:00:00.000Z")
  const createdMembershipGrants: Array<Record<string, unknown>> = []
  const createdMembershipLedgers: Array<Record<string, unknown>> = []
  const membershipTx = {
    $queryRaw: async () => [{ pg_advisory_xact_lock: "" }],
    client: {
      findFirst: async () => ({ id: "client" }),
      update: async () => ({ credits: 3 }),
      findMany: async () => [{ id: "client", credits: 3 }],
    },
    clientBookingPlan: {
      findFirst: async () => ({
        id: "membership-plan",
        title: "Four class membership",
        locationId: null,
        currentIntervalStart: membershipPeriodStart,
        currentIntervalEnd: membershipPeriodEnd,
        nextChargeAt: membershipPeriodEnd,
      }),
    },
    clientCreditLedger: {
      findFirst: async () => null,
      create: async (args: { data: Record<string, unknown> }) => {
        createdMembershipLedgers.push(args.data)
        return { id: "membership-ledger" }
      },
    },
    clientCreditGrant: {
      count: async () => 1,
      create: async (args: { data: Record<string, unknown> }) => {
        createdMembershipGrants.push(args.data)
        return { id: "membership-top-up" }
      },
      aggregate: async () => ({ _sum: { remainingCredits: 3 } }),
      findMany: async () => [],
      groupBy: async (args: { _sum?: unknown }) =>
        args._sum
          ? [{ clientId: "client", _sum: { remainingCredits: 3 } }]
          : [{ clientId: "client" }],
    },
    payment: {
      findMany: async () => [],
    },
  } as unknown as Parameters<typeof applyManualCreditAdjustment>[0]

  const membershipResult = await applyManualCreditAdjustment(membershipTx, {
    studio: { id: "riverflow", locationScopedCreditsEnabled: false },
    clientId: "client",
    delta: 1,
    operationId: "membership-operation-1",
    source: "studio_manual_credit_adjustment",
    actor: { userId: "owner", role: "OWNER" },
    creditType: "MEMBERSHIP",
    membershipPlanId: "membership-plan",
    now: membershipNow,
  })
  assert.equal(membershipResult.total, 3)
  assert.equal(createdMembershipGrants.length, 1)
  assert.equal(createdMembershipGrants[0]?.kind, "MEMBERSHIP")
  assert.equal(createdMembershipGrants[0]?.clientBookingPlanId, "membership-plan")
  assert.equal(createdMembershipGrants[0]?.paymentId, null)
  assert.deepEqual(createdMembershipGrants[0]?.startsAt, membershipNow)
  assert.deepEqual(createdMembershipGrants[0]?.expiresAt, membershipPeriodEnd)
  assert.equal(
    (createdMembershipGrants[0]?.metadata as Record<string, unknown>)?.manualMembershipTopUp,
    true
  )
  assert.equal(createdMembershipLedgers[0]?.clientBookingPlanId, "membership-plan")
  assert.equal(createdMembershipLedgers[0]?.locationId, null)

  await assert.rejects(
    applyManualCreditAdjustment(membershipTx, {
      studio: { id: "riverflow", locationScopedCreditsEnabled: false },
      clientId: "client",
      delta: -1,
      operationId: "membership-remove",
      source: "studio_manual_credit_adjustment",
      actor: { userId: "owner", role: "OWNER" },
      creditType: "MEMBERSHIP",
      membershipPlanId: "membership-plan",
      now: membershipNow,
    }),
    (error) =>
      error instanceof ManualCreditAdjustmentError &&
      error.message === "Membership credits can only be added",
    "Membership-specific adjustments must never enter the generic removal path"
  )

  await assert.rejects(
    applyManualCreditAdjustment(membershipTx, {
      studio: { id: "riverflow", locationScopedCreditsEnabled: false },
      clientId: "client",
      delta: 1,
      operationId: "teacher-membership-add",
      source: "teacher_manual_credit_adjustment",
      actor: { userId: "teacher", role: "TEACHER", teacherId: "teacher" },
      creditType: "MEMBERSHIP",
      membershipPlanId: "membership-plan",
      now: membershipNow,
    }),
    (error) =>
      error instanceof ManualCreditAdjustmentError &&
      error.message === "Only studio owners can add membership credits",
    "Teacher adjustments must remain general credits"
  )

  const mismatchedLocationTx = {
    client: { findFirst: async () => ({ id: "client" }) },
    clientCreditLedger: { findFirst: async () => null },
    clientBookingPlan: {
      findFirst: async () => ({
        id: "membership-plan",
        title: "Membership",
        locationId: "other-location",
        currentIntervalStart: membershipPeriodStart,
        currentIntervalEnd: membershipPeriodEnd,
        nextChargeAt: membershipPeriodEnd,
      }),
    },
  } as unknown as Parameters<typeof applyManualCreditAdjustment>[0]
  await assert.rejects(
    applyManualCreditAdjustment(mismatchedLocationTx, {
      studio: { id: "reformed", locationScopedCreditsEnabled: true },
      clientId: "client",
      delta: 1,
      operationId: "wrong-location",
      source: "studio_manual_credit_adjustment",
      actor: { userId: "owner", role: "OWNER" },
      location: { id: "enniskillen", name: "Enniskillen" },
      creditType: "MEMBERSHIP",
      membershipPlanId: "membership-plan",
      now: membershipNow,
    }),
    (error) =>
      error instanceof ManualCreditAdjustmentError &&
      error.message === "The membership does not match the selected location",
    "Location-scoped membership credits must not cross locations"
  )

  const expiredMembershipTx = {
    client: { findFirst: async () => ({ id: "client" }) },
    clientCreditLedger: { findFirst: async () => null },
    clientBookingPlan: {
      findFirst: async () => ({
        id: "membership-plan",
        title: "Membership",
        locationId: null,
        currentIntervalStart: new Date("2026-06-01T00:00:00.000Z"),
        currentIntervalEnd: new Date("2026-07-01T00:00:00.000Z"),
        nextChargeAt: new Date("2026-07-01T00:00:00.000Z"),
      }),
    },
  } as unknown as Parameters<typeof applyManualCreditAdjustment>[0]
  await assert.rejects(
    applyManualCreditAdjustment(expiredMembershipTx, {
      studio: { id: "riverflow", locationScopedCreditsEnabled: false },
      clientId: "client",
      delta: 1,
      operationId: "expired-membership",
      source: "studio_manual_credit_adjustment",
      actor: { userId: "owner", role: "OWNER" },
      creditType: "MEMBERSHIP",
      membershipPlanId: "membership-plan",
      now: membershipNow,
    }),
    (error) =>
      error instanceof ManualCreditAdjustmentError &&
      error.message === "This membership does not have a current credit period",
    "Ended membership periods must not receive a current-period grant"
  )

  const membershipReplayTx = {
    client: {
      findFirst: async () => ({ id: "client" }),
      findMany: async () => [{ id: "client", credits: 2 }],
    },
    clientCreditLedger: {
      findFirst: async () => ({
        metadata: {
          manualCreditOperationId: "membership-replay",
          requestedDelta: 1,
          requestedCreditType: "MEMBERSHIP",
        },
        locationId: null,
        clientBookingPlanId: "membership-plan",
      }),
    },
    clientCreditGrant: {
      groupBy: async (args: { _sum?: unknown }) =>
        args._sum
          ? [{ clientId: "client", _sum: { remainingCredits: 2 } }]
          : [{ clientId: "client" }],
      findMany: async () => [],
    },
    payment: { findMany: async () => [] },
    clientBookingPlan: {
      findFirst: async () => {
        throw new Error("An exact replay should not need to revalidate a later plan state")
      },
    },
  } as unknown as Parameters<typeof applyManualCreditAdjustment>[0]

  const membershipReplay = await applyManualCreditAdjustment(membershipReplayTx, {
    studio: { id: "riverflow", locationScopedCreditsEnabled: false },
    clientId: "client",
    delta: 1,
    operationId: "membership-replay",
    source: "studio_manual_credit_adjustment",
    actor: { userId: "owner", role: "OWNER" },
    creditType: "MEMBERSHIP",
    membershipPlanId: "membership-plan",
    now: membershipNow,
  })
  assert.equal(membershipReplay.total, 2)

  await assert.rejects(
    applyManualCreditAdjustment(membershipReplayTx, {
      studio: { id: "riverflow", locationScopedCreditsEnabled: false },
      clientId: "client",
      delta: 1,
      operationId: "membership-replay",
      source: "studio_manual_credit_adjustment",
      actor: { userId: "owner", role: "OWNER" },
      creditType: "MEMBERSHIP",
      membershipPlanId: "different-plan",
      now: membershipNow,
    }),
    (error) => error instanceof ManualCreditAdjustmentError && error.status === 409,
    "An operation id cannot be replayed against a different membership"
  )
}

runBehavioralChecks()
  .then(() => console.log("Client manual credit adjustment logic passed"))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
