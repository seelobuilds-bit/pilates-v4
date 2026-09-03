import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"

const SNAPSHOT_VERSION = 1
const REPAIR_LOCK_KEY = "future-membership-current-first-reallocation-v1"
const SNAPSHOT_HASH_PATTERN = /^[a-f0-9]{64}$/
const STUDIO_SUBDOMAIN_PATTERN = /^[a-z0-9-]+$/

const reservationSelect = Prisma.validator<Prisma.ClientCreditLedgerSelect>()({
  id: true,
  delta: true,
  balanceAfter: true,
  reason: true,
  source: true,
  metadata: true,
  createdAt: true,
  studioId: true,
  clientId: true,
  locationId: true,
  bookingId: true,
  clientBookingPlanId: true,
  studio: {
    select: {
      id: true,
      subdomain: true,
      locationScopedCreditsEnabled: true,
    },
  },
  clientBookingPlan: {
    select: {
      id: true,
      kind: true,
      status: true,
      nextChargeAt: true,
    },
  },
  booking: {
    select: {
      id: true,
      studioId: true,
      clientId: true,
      status: true,
      paymentId: true,
      classSessionId: true,
      classSession: {
        select: {
          studioId: true,
          locationId: true,
          startTime: true,
        },
      },
      creditLedger: {
        where: { delta: { lt: 0 } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          reason: true,
          source: true,
          delta: true,
        },
      },
    },
  },
})

type ReservationRecord = Prisma.ClientCreditLedgerGetPayload<{
  select: typeof reservationSelect
}>

type Target = "staging" | "production"

type Arguments = {
  apply: boolean
  target: Target
  studios: string[]
  expectedCount: number | null
  expectedSnapshot: string | null
}

type GetClientCreditBalance =
  typeof import("../src/lib/location-scoped-credits").getClientCreditBalance
type ReallocateReservation =
  typeof import("../src/lib/client-booking-plans").reallocateFutureMembershipReservationToCurrentCredit

type LogicalReservation = {
  ledgerId: string
  bookingId: string
  classSessionId: string
  classStartTime: string
  reservedAt: string
  studioId: string
  studioSubdomain: string
  clientId: string
  locationId: string | null
  planId: string
  nextChargeAt: string
  balanceWhenReserved: number
  currentCreditsNow: number
}

type BlockedReservation = LogicalReservation & {
  safetyIssues: string[]
}

type Snapshot = {
  hash: string
  payload: {
    version: number
    studios: string[]
    actionable: LogicalReservation[]
    blocked: BlockedReservation[]
  }
  actionableRecords: ReservationRecord[]
}

function argumentValue(argv: string[], name: string) {
  const prefix = `--${name}=`
  return argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || null
}

function parseStudios(value: string | null) {
  const studios = [
    ...new Set(
      (value || "")
        .split(",")
        .map((studio) => studio.trim().toLowerCase())
        .filter(Boolean)
    ),
  ].sort()
  if (studios.length === 0) {
    throw new Error("An explicit --studios=<comma-separated allowlist> is required")
  }
  const invalid = studios.filter((studio) => !STUDIO_SUBDOMAIN_PATTERN.test(studio))
  if (invalid.length > 0) {
    throw new Error(`Invalid studio subdomain(s): ${invalid.join(", ")}`)
  }
  return studios
}

function parseExpectedCount(value: string | null) {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

export function parseArguments(argv: string[]): Arguments {
  const apply = argv.includes("--apply")
  const target = argumentValue(argv, "target")
  if (target !== "staging" && target !== "production") {
    throw new Error("An explicit --target=staging or --target=production is required")
  }
  const studios = parseStudios(argumentValue(argv, "studios"))
  const expectedCount = parseExpectedCount(argumentValue(argv, "expected-count"))
  const expectedSnapshot = argumentValue(argv, "expected-snapshot")?.toLowerCase() || null
  if (apply && expectedCount === null) {
    throw new Error("Refusing to apply without --expected-count=<exact dry-run count>")
  }
  if (apply && !expectedSnapshot?.match(SNAPSHOT_HASH_PATTERN)) {
    throw new Error("Refusing to apply without --expected-snapshot=<exact dry-run SHA-256 hash>")
  }
  return { apply, target, studios, expectedCount, expectedSnapshot }
}

function configureDatabaseTarget(target: Target) {
  loadLocalEnv()
  const directUrl =
    target === "staging"
      ? process.env.SUPABASE_STAGING_DIRECT_URL || process.env.SUPABASE_STAGING_DATABASE_URL
      : process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL
  if (!directUrl) {
    throw new Error(`Missing direct database URL for explicit ${target} target`)
  }
  process.env.DATABASE_URL = directUrl
  process.env.DIRECT_URL = directUrl
}

function jsonObject(value: Prisma.JsonValue | null) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Prisma.JsonObject)
    : null
}

function parseMetadataDate(value: unknown) {
  if (typeof value !== "string") return null
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed : null
}

function reservationWhere(
  studios: string[],
  now: Date
): Prisma.ClientCreditLedgerWhereInput {
  return {
    delta: 0,
    balanceAfter: { gt: 0 },
    reason: "membership_future_booking",
    bookingId: { not: null },
    clientBookingPlanId: { not: null },
    studio: { subdomain: { in: studios } },
    clientBookingPlan: {
      is: {
        kind: "MEMBERSHIP",
        status: "active",
        nextChargeAt: { gt: now },
      },
    },
    booking: {
      is: {
        status: { in: ["PENDING", "CONFIRMED"] },
        paymentId: null,
        classSession: { startTime: { gt: now } },
        creditLedger: { none: { delta: { lt: 0 } } },
      },
    },
  }
}

function validateReservation(
  record: ReservationRecord,
  currentCredits: number,
  now: Date
) {
  const issues: string[] = []
  const expect = (condition: boolean, message: string) => {
    if (!condition) issues.push(message)
  }
  const booking = record.booking
  const plan = record.clientBookingPlan
  const metadata = jsonObject(record.metadata)
  const intervalStart = parseMetadataDate(metadata?.intervalStart)
  const intervalEnd = parseMetadataDate(metadata?.intervalEnd)

  expect(record.delta === 0, "reservation delta is not zero")
  expect(record.balanceAfter > 0, "no current credit existed when this was reserved")
  expect(record.reason === "membership_future_booking", "reservation reason changed")
  expect(Boolean(record.bookingId && booking), "reservation booking is missing")
  expect(Boolean(record.clientBookingPlanId && plan), "reservation plan is missing")
  expect(record.studio.id === record.studioId, "studio relation mismatch")
  expect(record.studio.subdomain.length > 0, "studio subdomain is missing")
  expect(booking?.id === record.bookingId, "booking relation mismatch")
  expect(booking?.studioId === record.studioId, "booking belongs to another studio")
  expect(booking?.clientId === record.clientId, "booking belongs to another client")
  expect(
    booking?.status === "PENDING" || booking?.status === "CONFIRMED",
    "booking is no longer active"
  )
  expect(booking?.paymentId === null, "booking has a payment")
  expect(Boolean(booking && booking.classSession.startTime > now), "class is no longer upcoming")
  expect(
    booking?.classSession.studioId === record.studioId,
    "class session belongs to another studio"
  )
  expect(
    booking?.classSession.locationId === (record.locationId || null),
    "reservation and class locations differ"
  )
  expect((booking?.creditLedger.length || 0) === 0, "booking already has a credit debit")
  expect(plan?.id === record.clientBookingPlanId, "plan relation mismatch")
  expect(plan?.kind === "MEMBERSHIP", "plan is not a membership")
  expect(plan?.status === "active", "membership is no longer active")
  expect(Boolean(plan?.nextChargeAt && plan.nextChargeAt > now), "renewal is no longer upcoming")
  expect(
    Boolean(booking && plan?.nextChargeAt && booking.classSession.startTime >= plan.nextChargeAt),
    "class is not in the next membership period"
  )
  expect(
    Boolean(
      booking &&
        intervalStart &&
        intervalEnd &&
        booking.classSession.startTime >= intervalStart &&
        booking.classSession.startTime < intervalEnd
    ),
    "stored reservation interval does not contain the class"
  )
  expect(currentCredits > 0, "customer no longer has a usable current credit")
  return issues
}

function logicalReservation(
  record: ReservationRecord,
  currentCreditsNow: number
): LogicalReservation {
  if (!record.booking || !record.bookingId || !record.clientBookingPlan || !record.clientBookingPlanId) {
    throw new Error(`Reservation ${record.id} lost required relations`)
  }
  return {
    ledgerId: record.id,
    bookingId: record.bookingId,
    classSessionId: record.booking.classSessionId,
    classStartTime: record.booking.classSession.startTime.toISOString(),
    reservedAt: record.createdAt.toISOString(),
    studioId: record.studioId,
    studioSubdomain: record.studio.subdomain,
    clientId: record.clientId,
    locationId: record.locationId,
    planId: record.clientBookingPlanId,
    nextChargeAt: record.clientBookingPlan.nextChargeAt!.toISOString(),
    balanceWhenReserved: record.balanceAfter,
    currentCreditsNow,
  }
}

async function collectSnapshot(
  reader: Pick<
    Prisma.TransactionClient,
    | "clientCreditLedger"
    | "clientCreditGrant"
    | "clientLocationCreditBalance"
    | "clientBookingPlan"
    | "client"
    | "payment"
    | "$queryRaw"
  >,
  getClientCreditBalance: GetClientCreditBalance,
  studios: string[],
  now: Date
): Promise<Snapshot> {
  const records = await reader.clientCreditLedger.findMany({
    where: reservationWhere(studios, now),
    orderBy: { id: "asc" },
    select: reservationSelect,
  })
  const actionable: LogicalReservation[] = []
  const blocked: BlockedReservation[] = []
  const actionableRecords: ReservationRecord[] = []
  const seenBookingIds = new Set<string>()

  for (const record of records) {
    const currentCredits = await getClientCreditBalance(reader, {
      studio: record.studio,
      studioId: record.studioId,
      clientId: record.clientId,
      locationId: record.locationId,
    })
    const logical = logicalReservation(record, currentCredits)
    const issues = validateReservation(record, currentCredits, now)
    if (seenBookingIds.has(logical.bookingId)) {
      issues.push("booking has more than one future reservation")
    }
    seenBookingIds.add(logical.bookingId)
    if (issues.length > 0) {
      blocked.push({ ...logical, safetyIssues: issues })
    } else {
      actionable.push(logical)
      actionableRecords.push(record)
    }
  }

  const payload = {
    version: SNAPSHOT_VERSION,
    studios: [...studios].sort(),
    actionable,
    blocked,
  }
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex")
  return { hash, payload, actionableRecords }
}

function assertExpectedSnapshot(
  snapshot: Snapshot,
  expectedCount: number,
  expectedHash: string,
  stage: string
) {
  if (snapshot.payload.actionable.length !== expectedCount) {
    throw new Error(
      `Refusing to apply: ${stage} count ${snapshot.payload.actionable.length} does not match ${expectedCount}`
    )
  }
  if (snapshot.hash !== expectedHash) {
    throw new Error(`Refusing to apply: ${stage} snapshot hash changed`)
  }
  if (snapshot.payload.blocked.length > 0) {
    throw new Error(
      `Refusing to apply while ${snapshot.payload.blocked.length} reservation(s) require manual review`
    )
  }
}

async function applySnapshot(
  db: Prisma.TransactionClient & {
    $transaction<T>(
      operation: (tx: Prisma.TransactionClient) => Promise<T>,
      options: {
        isolationLevel: Prisma.TransactionIsolationLevel
        maxWait: number
        timeout: number
      }
    ): Promise<T>
  },
  getClientCreditBalance: GetClientCreditBalance,
  reallocateReservation: ReallocateReservation,
  studios: string[],
  expectedCount: number,
  expectedHash: string
) {
  return db.$transaction(
    async (tx) => {
      const lock = await tx.$queryRaw<Array<{ locked: boolean }>>(
        Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtext(${REPAIR_LOCK_KEY})) AS locked`
      )
      if (lock.length !== 1 || lock[0].locked !== true) {
        throw new Error("Refusing to apply: another future-credit reallocation is running")
      }
      const lockedSnapshot = await collectSnapshot(tx, getClientCreditBalance, studios, new Date())
      assertExpectedSnapshot(lockedSnapshot, expectedCount, expectedHash, "locked")

      const results = []
      for (const record of lockedSnapshot.actionableRecords) {
        results.push(
          await reallocateReservation(tx, {
            reservationLedgerId: record.id,
            studioId: record.studioId,
          })
        )
      }
      return results
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 30_000,
    }
  )
}

async function main() {
  const args = parseArguments(process.argv.slice(2))
  configureDatabaseTarget(args.target)
  const [{ db }, { getClientCreditBalance }, { reallocateFutureMembershipReservationToCurrentCredit }] =
    await Promise.all([
      import("../src/lib/db"),
      import("../src/lib/location-scoped-credits"),
      import("../src/lib/client-booking-plans"),
    ])

  try {
    const snapshot = await collectSnapshot(db, getClientCreditBalance, args.studios, new Date())
    const report = {
      mode: args.apply ? "apply" : "dry-run",
      target: args.target,
      studios: args.studios,
      actionableCount: snapshot.payload.actionable.length,
      blockedCount: snapshot.payload.blocked.length,
      snapshotHash: snapshot.hash,
      actionable: snapshot.payload.actionable,
      blocked: snapshot.payload.blocked,
    }
    if (!args.apply) {
      console.log(JSON.stringify(report, null, 2))
      return
    }
    if (args.expectedCount === null || !args.expectedSnapshot) {
      throw new Error("Apply confirmation unexpectedly missing after argument validation")
    }
    assertExpectedSnapshot(snapshot, args.expectedCount, args.expectedSnapshot, "preflight")
    if (snapshot.payload.actionable.length === 0) {
      throw new Error("Refusing to apply an empty reallocation snapshot")
    }
    const results = await applySnapshot(
      db as typeof db & Prisma.TransactionClient,
      getClientCreditBalance,
      reallocateFutureMembershipReservationToCurrentCredit,
      args.studios,
      args.expectedCount,
      args.expectedSnapshot
    )
    console.log(JSON.stringify({ ...report, results }, null, 2))
  } finally {
    await db.$disconnect()
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
