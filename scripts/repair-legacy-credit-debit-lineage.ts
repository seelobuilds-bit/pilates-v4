import { createHash } from "node:crypto"
import { ClientCreditGrantKind, ClientCreditGrantStatus, Prisma } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"

export const LEGACY_DEBIT_LINEAGE_REPAIR_VERSION = 1
export const LEGACY_DEBIT_LINEAGE_REPAIR_SOURCE =
  "legacy_credit_debit_lineage_repair_v1"
export const LEGACY_DEBIT_LINEAGE_REPAIR_TITLE = "Legacy booked credit lineage repair"
export const BOOKING_CREDIT_DEBIT_REVERSAL_REASON =
  "booking_credit_debit_reversal"

const REPAIR_ADVISORY_LOCK_KEY = "legacy-credit-debit-lineage-repair-v1"
const SNAPSHOT_HASH_PATTERN = /^[a-f0-9]{64}$/
const STUDIO_SUBDOMAIN_PATTERN = /^[a-z0-9-]+$/

const repairGrantSelect = Prisma.validator<Prisma.ClientCreditGrantSelect>()({
  id: true,
  kind: true,
  status: true,
  title: true,
  totalCredits: true,
  remainingCredits: true,
  startsAt: true,
  expiresAt: true,
  grantedAt: true,
  amountPaid: true,
  currency: true,
  source: true,
  sourceFile: true,
  sourceRow: true,
  metadata: true,
  studioId: true,
  clientId: true,
  locationId: true,
  paymentId: true,
  clientBookingPlanId: true,
})

const candidateSelect = Prisma.validator<Prisma.ClientCreditLedgerSelect>()({
  id: true,
  delta: true,
  balanceAfter: true,
  reason: true,
  source: true,
  createdAt: true,
  studioId: true,
  clientId: true,
  locationId: true,
  bookingId: true,
  paymentId: true,
  clientBookingPlanId: true,
  clientCreditGrantId: true,
  studio: {
    select: {
      id: true,
      subdomain: true,
      locationScopedCreditsEnabled: true,
    },
  },
  client: {
    select: {
      id: true,
      studioId: true,
      credits: true,
      locationCreditBalances: {
        orderBy: [{ locationId: "asc" }, { id: "asc" }],
        select: {
          id: true,
          studioId: true,
          clientId: true,
          locationId: true,
          credits: true,
        },
      },
      creditGrants: {
        where: {
          OR: [
            { source: null },
            { source: { not: LEGACY_DEBIT_LINEAGE_REPAIR_SOURCE } },
          ],
        },
        orderBy: { id: "asc" },
        select: {
          id: true,
          kind: true,
          status: true,
          totalCredits: true,
          remainingCredits: true,
          startsAt: true,
          expiresAt: true,
          grantedAt: true,
          studioId: true,
          clientId: true,
          locationId: true,
          paymentId: true,
          clientBookingPlanId: true,
          source: true,
          updatedAt: true,
        },
      },
    },
  },
  location: {
    select: {
      id: true,
      studioId: true,
    },
  },
  booking: {
    select: {
      id: true,
      status: true,
      studioId: true,
      clientId: true,
      classSessionId: true,
      paymentId: true,
      classSession: {
        select: {
          id: true,
          studioId: true,
          locationId: true,
          startTime: true,
        },
      },
      creditLedger: {
        where: { reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          delta: true,
          reason: true,
          clientCreditGrantId: true,
        },
      },
    },
  },
  clientCreditGrant: { select: repairGrantSelect },
})

export type LegacyDebitCandidateRecord = Prisma.ClientCreditLedgerGetPayload<{
  select: typeof candidateSelect
}>

type RepairGrantRecord = Prisma.ClientCreditGrantGetPayload<{
  select: typeof repairGrantSelect
}>

type RepairReader = Pick<
  Prisma.TransactionClient,
  "clientCreditLedger" | "clientCreditGrant"
>

export type RepairTarget = "staging" | "production"

export type RepairArguments = {
  apply: boolean
  target: RepairTarget
  studios: string[]
  expectedCount: number | null
  expectedSnapshot: string | null
}

type LogicalCandidate = {
  ledgerId: string
  expectedGrantId: string
  bookingId: string
  classSessionId: string
  classStartTime: string
  studioId: string
  studioSubdomain: string
  locationScopedCreditsEnabled: boolean
  clientId: string
  locationId: string
  debitCreatedAt: string
  debitBalanceAfter: number
  clientCredits: number
  locationBalances: Array<{
    id: string
    studioId: string
    clientId: string
    locationId: string
    credits: number
  }>
  nonRepairGrants: Array<{
    id: string
    kind: string
    status: string
    totalCredits: number
    remainingCredits: number
    startsAt: string
    expiresAt: string | null
    grantedAt: string
    studioId: string
    clientId: string
    locationId: string | null
    paymentId: string | null
    clientBookingPlanId: string | null
    source: string | null
    updatedAt: string
  }>
}

export type LegacyDebitRepairSnapshot = {
  hash: string
  payload: {
    version: number
    studios: string[]
    candidates: LogicalCandidate[]
  }
  pendingCount: number
  alreadyRepairedCount: number
  records: LegacyDebitCandidateRecord[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function argumentValue(argv: string[], name: string) {
  const prefix = `--${name}=`
  return argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || null
}

function parseExpectedCount(value: string | null) {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function parseStudios(value: string | null) {
  const studios = [...new Set(
    (value || "")
      .split(",")
      .map((studio) => studio.trim().toLowerCase())
      .filter(Boolean)
  )].sort()
  if (studios.length === 0) {
    throw new Error("An explicit --studios=<comma-separated allowlist> is required")
  }
  const invalid = studios.filter((studio) => !STUDIO_SUBDOMAIN_PATTERN.test(studio))
  if (invalid.length > 0) {
    throw new Error(`Invalid studio subdomain(s): ${invalid.join(", ")}`)
  }
  return studios
}

export function parseRepairArguments(argv: string[]): RepairArguments {
  const apply = argv.includes("--apply")
  const targetValue = argumentValue(argv, "target")
  if (targetValue !== "staging" && targetValue !== "production") {
    throw new Error("An explicit --target=staging or --target=production is required")
  }
  const studios = parseStudios(argumentValue(argv, "studios"))
  const expectedCountRaw = argumentValue(argv, "expected-count")
  const expectedCount = parseExpectedCount(expectedCountRaw)
  const expectedSnapshot = argumentValue(argv, "expected-snapshot")?.toLowerCase() || null

  if (apply && expectedCount === null) {
    throw new Error(
      "Refusing to apply without --expected-count=<exact dry-run candidate count>"
    )
  }
  if (apply && !expectedSnapshot?.match(SNAPSHOT_HASH_PATTERN)) {
    throw new Error(
      "Refusing to apply without --expected-snapshot=<exact dry-run SHA-256 hash>"
    )
  }

  return {
    apply,
    target: targetValue,
    studios,
    expectedCount,
    expectedSnapshot,
  }
}

export function deterministicLegacyGrantId(ledgerId: string) {
  const digest = createHash("sha256")
    .update(`legacy-credit-debit-lineage:${ledgerId}`)
    .digest("hex")
    .slice(0, 32)
  return `ccg_legacy_debit_${digest}`
}

function candidateWhere(
  studios: string[],
  now: Date
): Prisma.ClientCreditLedgerWhereInput {
  return {
    delta: -1,
    source: "client_booking",
    reason: "booking",
    paymentId: null,
    clientBookingPlanId: null,
    bookingId: { not: null },
    studio: { subdomain: { in: studios } },
    booking: {
      is: {
        status: "CONFIRMED",
        paymentId: null,
        classSession: { startTime: { gt: now } },
        creditLedger: {
          none: { reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON },
        },
      },
    },
    OR: [
      { clientCreditGrantId: null },
      {
        clientCreditGrant: {
          is: { source: LEGACY_DEBIT_LINEAGE_REPAIR_SOURCE },
        },
      },
    ],
  }
}

async function fetchCandidateBundle(
  db: RepairReader,
  studios: string[],
  now: Date
) {
  const records = await db.clientCreditLedger.findMany({
    where: candidateWhere(studios, now),
    orderBy: { id: "asc" },
    select: candidateSelect,
  })
  const expectedGrantIds = records.map((record) => deterministicLegacyGrantId(record.id))
  const deterministicGrants = expectedGrantIds.length > 0
    ? await db.clientCreditGrant.findMany({
        where: { id: { in: expectedGrantIds } },
        orderBy: { id: "asc" },
        select: repairGrantSelect,
      })
    : []
  return { records, deterministicGrants }
}

function validateExistingRepairGrant(
  record: LegacyDebitCandidateRecord,
  grant: RepairGrantRecord,
  expectedGrantId: string
) {
  const metadata = asRecord(grant.metadata)
  const errors: string[] = []
  const expect = (condition: boolean, message: string) => {
    if (!condition) errors.push(message)
  }

  expect(grant.id === expectedGrantId, "deterministic grant id changed")
  expect(grant.kind === ClientCreditGrantKind.LEGACY, "repair grant kind is not LEGACY")
  expect(grant.status === ClientCreditGrantStatus.USED, "repair grant status is not USED")
  expect(grant.title === LEGACY_DEBIT_LINEAGE_REPAIR_TITLE, "repair grant title changed")
  expect(grant.totalCredits === 1, "repair grant totalCredits changed")
  expect(grant.remainingCredits === 0, "repair grant remainingCredits changed")
  expect(grant.startsAt.getTime() === record.createdAt.getTime(), "repair grant startsAt changed")
  expect(grant.grantedAt.getTime() === record.createdAt.getTime(), "repair grant grantedAt changed")
  expect(grant.expiresAt === null, "repair grant unexpectedly expires")
  expect(grant.amountPaid === null, "repair grant unexpectedly has amountPaid")
  expect(grant.currency === null, "repair grant unexpectedly has currency")
  expect(grant.source === LEGACY_DEBIT_LINEAGE_REPAIR_SOURCE, "repair grant source changed")
  expect(grant.sourceFile === null, "repair grant unexpectedly has sourceFile")
  expect(grant.sourceRow === null, "repair grant unexpectedly has sourceRow")
  expect(grant.studioId === record.studioId, "repair grant studio scope changed")
  expect(grant.clientId === record.clientId, "repair grant client scope changed")
  expect(grant.locationId === record.locationId, "repair grant location scope changed")
  expect(grant.paymentId === null, "repair grant unexpectedly has a payment")
  expect(grant.clientBookingPlanId === null, "repair grant unexpectedly has a plan")
  expect(
    metadata?.repairVersion === LEGACY_DEBIT_LINEAGE_REPAIR_VERSION,
    "repair metadata version changed"
  )
  expect(metadata?.sourceLedgerId === record.id, "repair metadata ledger changed")
  expect(metadata?.bookingId === record.bookingId, "repair metadata booking changed")

  return errors
}

function validateCandidateRecord(
  record: LegacyDebitCandidateRecord,
  studioAllowlist: ReadonlySet<string>,
  now: Date,
  deterministicGrantById: ReadonlyMap<string, RepairGrantRecord>
) {
  const errors: string[] = []
  const expect = (condition: boolean, message: string) => {
    if (!condition) errors.push(message)
  }
  const expectedGrantId = deterministicLegacyGrantId(record.id)
  const deterministicGrant = deterministicGrantById.get(expectedGrantId) || null

  expect(record.delta === -1, "delta is not exactly -1")
  expect(record.source === "client_booking", "source is not client_booking")
  expect(record.reason === "booking", "reason is not booking")
  expect(record.paymentId === null, "ledger has a payment")
  expect(record.clientBookingPlanId === null, "ledger has a booking plan")
  expect(Boolean(record.bookingId), "ledger has no booking id")
  expect(Boolean(record.locationId), "ledger has no location id")
  expect(studioAllowlist.has(record.studio.subdomain), "studio is outside the allowlist")
  expect(record.studio.id === record.studioId, "ledger/studio relation mismatch")
  expect(record.client.id === record.clientId, "ledger/client relation mismatch")
  expect(record.client.studioId === record.studioId, "client belongs to another studio")
  expect(record.location?.id === record.locationId, "ledger/location relation mismatch")
  expect(record.location?.studioId === record.studioId, "location belongs to another studio")
  expect(record.booking?.id === record.bookingId, "ledger/booking relation mismatch")
  expect(record.booking?.studioId === record.studioId, "booking belongs to another studio")
  expect(record.booking?.clientId === record.clientId, "booking belongs to another client")
  expect(record.booking?.paymentId === null, "booking unexpectedly has a payment")
  expect(record.booking?.status === "CONFIRMED", "booking is no longer CONFIRMED")
  expect(
    record.booking?.classSession.studioId === record.studioId,
    "class session belongs to another studio"
  )
  expect(
    record.booking?.classSession.locationId === record.locationId,
    "ledger location does not match the booked class"
  )
  expect(
    Boolean(record.booking && record.booking.classSession.startTime > now),
    "booked class is no longer in the future"
  )
  expect(
    (record.booking?.creditLedger.length || 0) === 0,
    "booking already has a credit-debit reversal"
  )

  // This repair must only add missing lineage, never reconcile value. Prove
  // that the client's existing fast balance already equals the paymentless,
  // currently usable grant total before allowing the row into a snapshot.
  // Payment-backed active grants require the full refund ledger to classify,
  // so this narrowly-scoped repair fails closed if one is present.
  const usableScopeGrants = record.client.creditGrants.filter((grant) =>
    grant.status === ClientCreditGrantStatus.ACTIVE &&
    grant.remainingCredits > 0 &&
    grant.startsAt <= now &&
    (!grant.expiresAt || grant.expiresAt > now) &&
    (!record.studio.locationScopedCreditsEnabled || grant.locationId === record.locationId)
  )
  expect(
    usableScopeGrants.every((grant) => grant.paymentId === null),
    "active balance includes payment-backed grants that this repair cannot classify"
  )
  const canonicalPaymentlessBalance = usableScopeGrants.reduce(
    (total, grant) => total + grant.remainingCredits,
    0
  )
  if (record.studio.locationScopedCreditsEnabled) {
    const locationBalance = record.client.locationCreditBalances.find(
      (balance) => balance.locationId === record.locationId
    )
    expect(Boolean(locationBalance), "location-scoped fast balance is missing")
    expect(
      locationBalance?.credits === canonicalPaymentlessBalance,
      "location-scoped fast balance does not match canonical grants"
    )
  } else {
    expect(
      record.client.credits === canonicalPaymentlessBalance,
      "client fast balance does not match canonical grants"
    )
  }

  if (record.clientCreditGrantId === null) {
    expect(record.clientCreditGrant === null, "null grant id has a non-null relation")
    expect(deterministicGrant === null, "deterministic grant id is already occupied")
  } else {
    expect(
      record.clientCreditGrantId === expectedGrantId,
      "ledger is linked to a non-repair grant"
    )
    expect(Boolean(record.clientCreditGrant), "linked repair grant is missing")
    if (record.clientCreditGrant) {
      errors.push(
        ...validateExistingRepairGrant(record, record.clientCreditGrant, expectedGrantId)
      )
    }
    expect(
      deterministicGrant?.id === record.clientCreditGrantId,
      "deterministic repair grant lookup mismatch"
    )
  }

  return errors
}

function logicalCandidate(record: LegacyDebitCandidateRecord): LogicalCandidate {
  if (!record.booking || !record.bookingId || !record.locationId) {
    throw new Error(`Candidate ${record.id} lost required scope after validation`)
  }
  return {
    ledgerId: record.id,
    expectedGrantId: deterministicLegacyGrantId(record.id),
    bookingId: record.bookingId,
    classSessionId: record.booking.classSessionId,
    classStartTime: record.booking.classSession.startTime.toISOString(),
    studioId: record.studioId,
    studioSubdomain: record.studio.subdomain,
    locationScopedCreditsEnabled: record.studio.locationScopedCreditsEnabled,
    clientId: record.clientId,
    locationId: record.locationId,
    debitCreatedAt: record.createdAt.toISOString(),
    debitBalanceAfter: record.balanceAfter,
    clientCredits: record.client.credits,
    locationBalances: record.client.locationCreditBalances.map((balance) => ({
      id: balance.id,
      studioId: balance.studioId,
      clientId: balance.clientId,
      locationId: balance.locationId,
      credits: balance.credits,
    })),
    nonRepairGrants: record.client.creditGrants.map((grant) => ({
      id: grant.id,
      kind: grant.kind,
      status: grant.status,
      totalCredits: grant.totalCredits,
      remainingCredits: grant.remainingCredits,
      startsAt: grant.startsAt.toISOString(),
      expiresAt: grant.expiresAt?.toISOString() || null,
      grantedAt: grant.grantedAt.toISOString(),
      studioId: grant.studioId,
      clientId: grant.clientId,
      locationId: grant.locationId,
      paymentId: grant.paymentId,
      clientBookingPlanId: grant.clientBookingPlanId,
      source: grant.source,
      updatedAt: grant.updatedAt.toISOString(),
    })),
  }
}

export function buildLegacyDebitRepairSnapshot(
  records: LegacyDebitCandidateRecord[],
  deterministicGrants: RepairGrantRecord[],
  studios: string[],
  now: Date
): LegacyDebitRepairSnapshot {
  const normalizedStudios = [...new Set(studios.map((studio) => studio.toLowerCase()))].sort()
  const studioAllowlist = new Set(normalizedStudios)
  const deterministicGrantById = new Map(
    deterministicGrants.map((grant) => [grant.id, grant])
  )
  const orderedRecords = [...records].sort((left, right) => left.id.localeCompare(right.id))
  const errors: string[] = []
  const seenBookingIds = new Set<string>()
  const seenGrantIds = new Set<string>()

  for (const record of orderedRecords) {
    const recordErrors = validateCandidateRecord(
      record,
      studioAllowlist,
      now,
      deterministicGrantById
    )
    if (record.bookingId && seenBookingIds.has(record.bookingId)) {
      recordErrors.push("more than one candidate debit exists for the booking")
    }
    if (record.bookingId) seenBookingIds.add(record.bookingId)
    const grantId = deterministicLegacyGrantId(record.id)
    if (seenGrantIds.has(grantId)) recordErrors.push("deterministic grant id collision")
    seenGrantIds.add(grantId)
    errors.push(...recordErrors.map((error) => `${record.id}: ${error}`))
  }

  if (errors.length > 0) {
    throw new Error(`Legacy debit lineage snapshot failed closed:\n${errors.join("\n")}`)
  }

  const payload = {
    version: LEGACY_DEBIT_LINEAGE_REPAIR_VERSION,
    studios: normalizedStudios,
    candidates: orderedRecords.map(logicalCandidate),
  }
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex")

  const replayMetadataErrors = orderedRecords.flatMap((record) => {
    if (!record.clientCreditGrant) return []
    const metadata = asRecord(record.clientCreditGrant.metadata)
    return metadata?.snapshotHash === hash
      ? []
      : [`${record.id}: repair metadata snapshot hash changed`]
  })
  if (replayMetadataErrors.length > 0) {
    throw new Error(
      `Legacy debit lineage snapshot failed closed:\n${replayMetadataErrors.join("\n")}`
    )
  }

  return {
    hash,
    payload,
    pendingCount: orderedRecords.filter((record) => record.clientCreditGrantId === null).length,
    alreadyRepairedCount: orderedRecords.filter(
      (record) => record.clientCreditGrantId !== null
    ).length,
    records: orderedRecords,
  }
}

async function collectSnapshot(
  db: RepairReader,
  studios: string[],
  now: Date
) {
  const bundle = await fetchCandidateBundle(db, studios, now)
  return buildLegacyDebitRepairSnapshot(
    bundle.records,
    bundle.deterministicGrants,
    studios,
    now
  )
}

export function legacyGrantCreateData(
  record: LegacyDebitCandidateRecord,
  snapshotHash: string
): Prisma.ClientCreditGrantUncheckedCreateInput {
  if (!record.bookingId || !record.locationId) {
    throw new Error(`Candidate ${record.id} lost booking or location scope`)
  }
  return {
    id: deterministicLegacyGrantId(record.id),
    kind: ClientCreditGrantKind.LEGACY,
    status: ClientCreditGrantStatus.USED,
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
      repairVersion: LEGACY_DEBIT_LINEAGE_REPAIR_VERSION,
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

function assertSnapshotMatches(
  snapshot: LegacyDebitRepairSnapshot,
  expectedCount: number,
  expectedHash: string,
  context: string
) {
  if (snapshot.payload.candidates.length !== expectedCount) {
    throw new Error(
      `Refusing to apply: ${context} candidate count changed from ${expectedCount} to ${snapshot.payload.candidates.length}`
    )
  }
  if (snapshot.hash !== expectedHash) {
    throw new Error(
      `Refusing to apply: ${context} snapshot drifted (expected ${expectedHash}, found ${snapshot.hash})`
    )
  }
}

function uniqueSorted(values: string[]) {
  return [...new Set(values)].sort()
}

async function lockExpectedRows(
  tx: Prisma.TransactionClient,
  snapshot: LegacyDebitRepairSnapshot
) {
  const classSessionIds = uniqueSorted(
    snapshot.payload.candidates.map((candidate) => candidate.classSessionId)
  )
  const bookingIds = uniqueSorted(
    snapshot.payload.candidates.map((candidate) => candidate.bookingId)
  )
  const ledgerIds = uniqueSorted(
    snapshot.payload.candidates.map((candidate) => candidate.ledgerId)
  )
  const grantIds = uniqueSorted(
    snapshot.payload.candidates.map((candidate) => candidate.expectedGrantId)
  )

  const lockedSessions = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM "ClassSession" WHERE id IN (${Prisma.join(classSessionIds)}) ORDER BY id FOR UPDATE`
  )
  const lockedBookings = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM "Booking" WHERE id IN (${Prisma.join(bookingIds)}) ORDER BY id FOR UPDATE`
  )
  const lockedLedgers = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM "ClientCreditLedger" WHERE id IN (${Prisma.join(ledgerIds)}) ORDER BY id FOR UPDATE`
  )
  await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id IN (${Prisma.join(grantIds)}) ORDER BY id FOR UPDATE`
  )

  if (
    lockedSessions.length !== classSessionIds.length ||
    lockedBookings.length !== bookingIds.length ||
    lockedLedgers.length !== ledgerIds.length
  ) {
    throw new Error("Refusing to apply: an expected class, booking, or ledger disappeared")
  }
}

async function applySnapshot(
  db: {
    $transaction<T>(
      operation: (tx: Prisma.TransactionClient) => Promise<T>,
      options: { isolationLevel: Prisma.TransactionIsolationLevel; maxWait: number; timeout: number }
    ): Promise<T>
  },
  preflight: LegacyDebitRepairSnapshot,
  studios: string[],
  expectedCount: number,
  expectedHash: string
) {
  return db.$transaction(async (tx) => {
    const advisoryLock = await tx.$queryRaw<Array<{ locked: boolean }>>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtext(${REPAIR_ADVISORY_LOCK_KEY})) AS locked`
    )
    if (advisoryLock.length !== 1 || advisoryLock[0].locked !== true) {
      throw new Error("Refusing to apply: another legacy debit lineage repair is running")
    }
    await lockExpectedRows(tx, preflight)

    const lockedSnapshot = await collectSnapshot(tx, studios, new Date())
    assertSnapshotMatches(lockedSnapshot, expectedCount, expectedHash, "locked")

    let createdGrants = 0
    let alreadyRepaired = 0
    for (const record of lockedSnapshot.records) {
      const expectedGrantId = deterministicLegacyGrantId(record.id)
      if (record.clientCreditGrantId !== null) {
        alreadyRepaired += 1
        continue
      }

      const collision = await tx.clientCreditGrant.findUnique({
        where: { id: expectedGrantId },
        select: { id: true },
      })
      if (collision) {
        throw new Error(
          `Refusing to apply: deterministic grant ${expectedGrantId} is already occupied`
        )
      }

      await tx.clientCreditGrant.create({
        data: legacyGrantCreateData(record, expectedHash),
      })
      const attached = await tx.clientCreditLedger.updateMany({
        where: {
          id: record.id,
          delta: -1,
          source: "client_booking",
          reason: "booking",
          studioId: record.studioId,
          clientId: record.clientId,
          locationId: record.locationId,
          bookingId: record.bookingId,
          paymentId: null,
          clientBookingPlanId: null,
          clientCreditGrantId: null,
        },
        data: { clientCreditGrantId: expectedGrantId },
      })
      if (attached.count !== 1) {
        throw new Error(`Refusing to apply: ledger ${record.id} drifted before attachment`)
      }
      createdGrants += 1
    }

    const postApplySnapshot = await collectSnapshot(tx, studios, new Date())
    assertSnapshotMatches(postApplySnapshot, expectedCount, expectedHash, "post-apply")
    if (postApplySnapshot.pendingCount !== 0) {
      throw new Error(
        `Refusing to commit: ${postApplySnapshot.pendingCount} candidate ledger rows remain unlinked`
      )
    }

    return {
      createdGrants,
      alreadyRepaired,
      finalCandidateCount: postApplySnapshot.payload.candidates.length,
      finalSnapshotHash: postApplySnapshot.hash,
    }
  }, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    maxWait: 10_000,
    timeout: 30_000,
  })
}

function configureDatabaseTarget(target: RepairTarget) {
  loadLocalEnv()
  const directUrl = target === "staging"
    ? process.env.SUPABASE_STAGING_DIRECT_URL || process.env.SUPABASE_STAGING_DATABASE_URL
    : process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL
  if (!directUrl) {
    throw new Error(`Missing direct database URL for explicit ${target} target`)
  }
  process.env.DATABASE_URL = directUrl
  process.env.DIRECT_URL = directUrl
}

async function main() {
  const args = parseRepairArguments(process.argv.slice(2))
  configureDatabaseTarget(args.target)
  const { db } = await import("../src/lib/db")

  try {
    const preflight = await collectSnapshot(db, args.studios, new Date())
    const report = {
      mode: args.apply ? "apply" : "dry-run",
      target: args.target,
      studios: args.studios,
      candidateCount: preflight.payload.candidates.length,
      pendingCount: preflight.pendingCount,
      alreadyRepairedCount: preflight.alreadyRepairedCount,
      snapshotHash: preflight.hash,
      candidates: preflight.payload.candidates.map((candidate) => ({
        ledgerId: candidate.ledgerId,
        bookingId: candidate.bookingId,
        expectedGrantId: candidate.expectedGrantId,
        studioSubdomain: candidate.studioSubdomain,
        clientId: candidate.clientId,
        locationId: candidate.locationId,
        classStartTime: candidate.classStartTime,
      })),
    }

    if (!args.apply) {
      console.log(JSON.stringify(report, null, 2))
      return
    }

    if (args.expectedCount === null || !args.expectedSnapshot) {
      throw new Error("Apply confirmation unexpectedly missing after argument validation")
    }
    assertSnapshotMatches(
      preflight,
      args.expectedCount,
      args.expectedSnapshot,
      "preflight"
    )
    if (preflight.payload.candidates.length === 0) {
      throw new Error("Refusing to apply an empty repair snapshot")
    }

    const result = await applySnapshot(
      db,
      preflight,
      args.studios,
      args.expectedCount,
      args.expectedSnapshot
    )
    console.log(JSON.stringify({ ...report, result }, null, 2))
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
