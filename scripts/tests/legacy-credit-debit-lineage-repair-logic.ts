import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
  LEGACY_DEBIT_LINEAGE_REPAIR_SOURCE,
  LEGACY_DEBIT_LINEAGE_REPAIR_TITLE,
  buildLegacyDebitRepairSnapshot,
  deterministicLegacyGrantId,
  legacyGrantCreateData,
  parseRepairArguments,
  type LegacyDebitCandidateRecord,
} from "../repair-legacy-credit-debit-lineage"

const now = new Date("2026-07-16T12:00:00.000Z")
const debitCreatedAt = new Date("2026-07-09T15:09:18.605Z")

function pendingCandidate(): LegacyDebitCandidateRecord {
  return {
    id: "ledger_legacy_booking_1",
    delta: -1,
    balanceAfter: 2,
    reason: "booking",
    source: "client_booking",
    createdAt: debitCreatedAt,
    studioId: "studio_riverflow",
    clientId: "client_legacy",
    locationId: "location_riverflow",
    bookingId: "booking_future_1",
    paymentId: null,
    clientBookingPlanId: null,
    clientCreditGrantId: null,
    studio: {
      id: "studio_riverflow",
      subdomain: "riverflow",
      locationScopedCreditsEnabled: false,
    },
    client: {
      id: "client_legacy",
      studioId: "studio_riverflow",
      credits: 2,
      locationCreditBalances: [],
      creditGrants: [
        {
          id: "grant_current_legacy_balance",
          kind: "LEGACY",
          status: "ACTIVE",
          totalCredits: 2,
          remainingCredits: 2,
          startsAt: new Date("2026-07-11T00:00:00.000Z"),
          expiresAt: null,
          grantedAt: new Date("2026-07-11T00:00:00.000Z"),
          studioId: "studio_riverflow",
          clientId: "client_legacy",
          locationId: null,
          paymentId: null,
          clientBookingPlanId: null,
          source: "riverflow_credit_reconciliation_20260711_v1",
          updatedAt: new Date("2026-07-11T00:00:00.000Z"),
        },
      ],
    },
    location: {
      id: "location_riverflow",
      studioId: "studio_riverflow",
    },
    booking: {
      id: "booking_future_1",
      status: "CONFIRMED",
      studioId: "studio_riverflow",
      clientId: "client_legacy",
      classSessionId: "class_future_1",
      paymentId: null,
      classSession: {
        id: "class_future_1",
        studioId: "studio_riverflow",
        locationId: "location_riverflow",
        startTime: new Date("2026-08-01T09:00:00.000Z"),
      },
      creditLedger: [],
    },
    clientCreditGrant: null,
  }
}

function repairedGrant(record: LegacyDebitCandidateRecord, snapshotHash: string) {
  return {
    id: deterministicLegacyGrantId(record.id),
    kind: "LEGACY" as const,
    status: "USED" as const,
    title: LEGACY_DEBIT_LINEAGE_REPAIR_TITLE,
    totalCredits: 1,
    remainingCredits: 0,
    startsAt: record.createdAt,
    expiresAt: null,
    grantedAt: record.createdAt,
    amountPaid: null,
    currency: null,
    source: LEGACY_DEBIT_LINEAGE_REPAIR_SOURCE,
    sourceFile: null,
    sourceRow: null,
    metadata: {
      repairVersion: 1,
      sourceLedgerId: record.id,
      bookingId: record.bookingId,
      snapshotHash,
    },
    studioId: record.studioId,
    clientId: record.clientId,
    locationId: record.locationId,
    paymentId: null,
    clientBookingPlanId: null,
  }
}

const pending = pendingCandidate()
const pendingSnapshot = buildLegacyDebitRepairSnapshot(
  [pending],
  [],
  ["riverflow"],
  now
)
assert.equal(pendingSnapshot.pendingCount, 1)
assert.equal(pendingSnapshot.alreadyRepairedCount, 0)
assert.match(pendingSnapshot.hash, /^[a-f0-9]{64}$/)

const grant = repairedGrant(pending, pendingSnapshot.hash)
const repaired: LegacyDebitCandidateRecord = {
  ...pending,
  clientCreditGrantId: grant.id,
  clientCreditGrant: grant,
}
const repairedSnapshot = buildLegacyDebitRepairSnapshot(
  [repaired],
  [grant],
  ["riverflow"],
  now
)
assert.equal(repairedSnapshot.pendingCount, 0)
assert.equal(repairedSnapshot.alreadyRepairedCount, 1)
assert.equal(
  repairedSnapshot.hash,
  pendingSnapshot.hash,
  "attaching the deterministic repair grant must preserve the logical snapshot for idempotent replay"
)

const driftedGrant = repairedGrant(pending, "a".repeat(64))
const driftedReplay: LegacyDebitCandidateRecord = {
  ...pending,
  clientCreditGrantId: driftedGrant.id,
  clientCreditGrant: driftedGrant,
}
assert.throws(
  () => buildLegacyDebitRepairSnapshot(
    [driftedReplay],
    [driftedGrant],
    ["riverflow"],
    now
  ),
  /repair metadata snapshot hash changed/,
  "idempotent replay must fail closed if its recorded confirmation hash drifted"
)

const createData = legacyGrantCreateData(pending, pendingSnapshot.hash)
assert.equal(createData.id, deterministicLegacyGrantId(pending.id))
assert.equal(createData.kind, "LEGACY")
assert.equal(createData.status, "USED")
assert.equal(createData.totalCredits, 1)
assert.equal(createData.remainingCredits, 0)
assert.equal(createData.paymentId, null)
assert.equal(createData.clientBookingPlanId, null)
assert.equal(createData.expiresAt, null)
assert.equal(createData.startsAt, debitCreatedAt)

assert.deepEqual(
  parseRepairArguments(["--target=staging", "--studios=riverflow"]),
  {
    apply: false,
    target: "staging",
    studios: ["riverflow"],
    expectedCount: null,
    expectedSnapshot: null,
  },
  "dry-run must remain the default"
)
assert.throws(
  () => parseRepairArguments(["--target=staging", "--studios=riverflow", "--apply"]),
  /expected-count/
)
assert.throws(
  () => parseRepairArguments([
    "--target=staging",
    "--studios=riverflow",
    "--apply",
    "--expected-count=1",
  ]),
  /expected-snapshot/
)
assert.throws(
  () => parseRepairArguments(["--target=staging", "--studios="]),
  /allowlist/
)

const wrongLocation: LegacyDebitCandidateRecord = {
  ...pending,
  locationId: "location_wrong",
}
assert.throws(
  () => buildLegacyDebitRepairSnapshot([wrongLocation], [], ["riverflow"], now),
  /location/
)

const reversed: LegacyDebitCandidateRecord = {
  ...pending,
  booking: pending.booking && {
    ...pending.booking,
    creditLedger: [
      {
        id: "reversal_1",
        delta: 1,
        reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
        clientCreditGrantId: null,
      },
    ],
  },
}
assert.throws(
  () => buildLegacyDebitRepairSnapshot([reversed], [], ["riverflow"], now),
  /already has a credit-debit reversal/
)

const mismatchedFastBalance: LegacyDebitCandidateRecord = {
  ...pending,
  client: {
    ...pending.client,
    credits: 3,
  },
}
assert.throws(
  () => buildLegacyDebitRepairSnapshot([mismatchedFastBalance], [], ["riverflow"], now),
  /fast balance does not match canonical grants/,
  "the lineage-only repair must never proceed while cached value is disputed"
)

const repoRoot = join(__dirname, "..", "..")
const source = readFileSync(
  join(repoRoot, "scripts", "repair-legacy-credit-debit-lineage.ts"),
  "utf8"
)

assert.match(source, /const apply = argv\.includes\("--apply"\)/)
assert.match(source, /An explicit --studios=<comma-separated allowlist> is required/)
assert.match(source, /Refusing to apply without --expected-snapshot=<exact dry-run SHA-256 hash>/)
assert.match(source, /delta: -1,[\s\S]*source: "client_booking",[\s\S]*reason: "booking"/)
assert.match(
  source,
  /paymentId: null,[\s\S]*clientBookingPlanId: null,[\s\S]*clientCreditGrantId: null/
)
assert.match(source, /none: \{ reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON \}/)
assert.match(
  source,
  /pg_try_advisory_xact_lock[\s\S]*advisoryLock\[0\]\.locked !== true[\s\S]*another legacy debit lineage repair is running/,
  "the production repair lock must return a Prisma-supported boolean and fail without waiting"
)
assert.match(
  source,
  /FROM "ClassSession"[\s\S]*FOR UPDATE[\s\S]*FROM "Booking"[\s\S]*FOR UPDATE[\s\S]*FROM "ClientCreditLedger"[\s\S]*FOR UPDATE/
)
assert.match(source, /Prisma\.TransactionIsolationLevel\.Serializable/)
assert.match(
  source,
  /kind: ClientCreditGrantKind\.LEGACY,[\s\S]*status: ClientCreditGrantStatus\.USED,[\s\S]*remainingCredits: 0/
)
assert.match(
  source,
  /clientCreditLedger\.updateMany\([\s\S]*clientCreditGrantId: null[\s\S]*data: \{ clientCreditGrantId: expectedGrantId \}/
)
assert.match(source, /assertSnapshotMatches\(postApplySnapshot/)
assert.doesNotMatch(source, /tx\.client\.update/)
assert.doesNotMatch(source, /clientLocationCreditBalance\.(?:update|upsert)/)

console.log("legacy credit debit lineage repair safety checks passed")
