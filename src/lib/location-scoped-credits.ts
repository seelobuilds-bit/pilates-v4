import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import {
  checkOneClassADayForBooking,
  loadClassDaysForBookings,
  loadOneClassADayGrants,
  loadUsedClassDays,
  OneClassADayTracker,
  orderForSpend,
  prepareOneClassADayRule,
  type OneClassADayBlock,
} from "./one-class-a-day-credits"

type CreditTx = Pick<
  Prisma.TransactionClient,
  | "client"
  | "clientLocationCreditBalance"
  | "clientCreditLedger"
  | "clientBookingPlan"
  | "clientCreditGrant"
  | "payment"
  | "$queryRaw"
>

type CreditSummaryTx = CreditTx & Pick<Prisma.TransactionClient, "location">

type BookingCreditReversalTx = CreditTx & Pick<Prisma.TransactionClient, "$queryRaw">
type RefundedPaymentCreditTx = CreditTx & Pick<Prisma.TransactionClient, "$queryRaw">
type CreditSpendTx = CreditTx &
  Pick<Prisma.TransactionClient, "$queryRaw" | "payment" | "paymentRefund">

type StudioCreditMode = {
  locationScopedCreditsEnabled?: boolean | null
}

type CreditLedgerInput = {
  reason: string
  source?: string | null
  bookingId?: string | null
  paymentId?: string | null
  clientBookingPlanId?: string | null
  metadata?: Prisma.InputJsonValue | null
}

type CreditGrantInput = {
  kind?: ClientCreditGrantKind
  title?: string | null
  startsAt?: Date | null
  expiresAt?: Date | null
  amountPaid?: number | null
  currency?: string | null
  sourceFile?: string | null
  sourceRow?: number | null
  metadata?: Prisma.InputJsonValue | null
}

export const BOOKING_CREDIT_DEBIT_REVERSAL_REASON = "booking_credit_debit_reversal"
export const DIRECT_PAYMENT_CANCELLATION_CREDIT_REASON =
  "direct_payment_cancellation_credit"
export const PAYMENT_FULL_REFUND_CREDIT_REVOCATION_REASON =
  "payment_full_refund_credit_revocation"

const HISTORICAL_CANCELLATION_CREDIT_LINEAGE = [
  ["client_cancellation", "booking_cancellation_restore"],
  ["mobile_client_cancellation", "booking_cancellation_restore"],
  ["owner_class_cancellation", "studio_class_cancellation_restore"],
  ["studio_schedule", "staff_booking_cancellation_restore"],
  ["teacher_schedule", "staff_booking_cancellation_restore"],
  [
    "manual_repair_untracked_imported_credit_booking",
    "booking_cancellation_restore",
  ],
] as const

const HISTORICAL_CREDIT_DEBIT_SOURCES = [
  "client_booking",
  "mobile_client_booking",
] as const

const creditPaymentEligibilitySelect = {
  amount: true,
  currency: true,
  status: true,
  refunds: {
    select: {
      amountMinor: true,
      currency: true,
      status: true,
    },
  },
} satisfies Prisma.PaymentSelect

/**
 * This is deliberately a flat evidence graph. Referenced debit grants are
 * loaded in batches below, so a historical cancellation chain never causes an
 * N+1 query and can be checked recursively without an unbounded Prisma include.
 */
const creditGrantEligibilityEvidenceSelect = {
  id: true,
  kind: true,
  status: true,
  totalCredits: true,
  remainingCredits: true,
  startsAt: true,
  expiresAt: true,
  source: true,
  metadata: true,
  studioId: true,
  studio: { select: { locationScopedCreditsEnabled: true } },
  clientId: true,
  locationId: true,
  paymentId: true,
  clientBookingPlanId: true,
  payment: { select: creditPaymentEligibilitySelect },
  ledger: {
    where: { delta: { gt: 0 } },
    select: {
      delta: true,
      source: true,
      reason: true,
      studioId: true,
      clientId: true,
      locationId: true,
      bookingId: true,
      paymentId: true,
      clientBookingPlanId: true,
      payment: { select: creditPaymentEligibilitySelect },
      booking: {
        select: {
          id: true,
          status: true,
          cancelledAt: true,
          cancellationReason: true,
          notes: true,
          paidAmount: true,
          cashPaidAmountMinor: true,
          studioId: true,
          clientId: true,
          classSessionId: true,
          paymentId: true,
          payment: { select: creditPaymentEligibilitySelect },
          classSession: {
            select: {
              id: true,
              studioId: true,
              locationId: true,
            },
          },
          creditLedger: {
            where: { delta: { lt: 0 } },
            select: {
              delta: true,
              reason: true,
              source: true,
              studioId: true,
              clientId: true,
              locationId: true,
              paymentId: true,
              clientCreditGrantId: true,
              payment: { select: creditPaymentEligibilitySelect },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ClientCreditGrantSelect

export type CreditGrantEligibilitySnapshot = Prisma.ClientCreditGrantGetPayload<{
  select: typeof creditGrantEligibilityEvidenceSelect
}>

type CreditGrantEvidenceTx = Pick<Prisma.TransactionClient, "clientCreditGrant">

const CREDIT_BLOCKING_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
] as const

export type CreditPaymentEligibilitySnapshot = {
  amount: number
  currency: string
  status: string
  refunds?: Array<{
    amountMinor: number
    currency: string
    status: string
  }>
}

/**
 * Read-side equivalent of the locked spend check. Compatibility fields can
 * briefly lag the canonical refund ledger, so a settled Payment is not enough:
 * successful refund rows must still total less than the original payment.
 */
export function isCreditPaymentSnapshotEligible(
  payment: CreditPaymentEligibilitySnapshot | null
) {
  if (payment === null) return true
  if (payment.status !== "SUCCEEDED" && payment.status !== "PARTIALLY_REFUNDED") {
    return false
  }
  if (!Number.isFinite(payment.amount) || payment.amount < 0) return false

  const paymentCurrency = payment.currency.trim().toLowerCase()
  if (!paymentCurrency) return false
  const refunds = payment.refunds || []
  if (
    refunds.some((refund) =>
      CREDIT_BLOCKING_REFUND_STATUSES.includes(
        refund.status as (typeof CREDIT_BLOCKING_REFUND_STATUSES)[number]
      )
    )
  ) {
    return false
  }

  let succeededRefundMinor = 0
  for (const refund of refunds) {
    if (refund.status !== "SUCCEEDED") continue
    if (
      !Number.isFinite(refund.amountMinor) ||
      refund.amountMinor < 0 ||
      refund.currency.trim().toLowerCase() !== paymentCurrency
    ) {
      return false
    }
    succeededRefundMinor += Math.round(refund.amountMinor)
  }

  const paymentAmountMinor = Math.max(0, Math.round(payment.amount))
  return paymentAmountMinor === 0
    ? succeededRefundMinor === 0
    : succeededRefundMinor < paymentAmountMinor
}

/**
 * Credits without a payment are legacy/manual entitlements. Payment-backed
 * credits are usable only while the purchase is settled and has not been fully
 * refunded. PARTIALLY_REFUNDED remains eligible because a partial cash refund
 * does not identify which credits, if any, should be removed.
 */
export function creditGrantPaymentEligibilityWhere(): Prisma.ClientCreditGrantWhereInput {
  return {
    AND: [
      creditGrantLineageEligibilityWhere(),
      {
        OR: [
          { paymentId: null },
          {
            payment: {
              is: {
                status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
                // Keep credits temporarily unavailable while a refund is being
                // decided by Stripe. A succeeded partial refund remains usable;
                // a full refund changes the Payment status to REFUNDED.
                refunds: {
                  none: { status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION"] } },
                },
              },
            },
          },
        ],
      },
    ],
  }
}

/**
 * New cancellation code reverses the exact original grant. Older production
 * cancellations instead created a detached one-credit REFUND grant, but they
 * also wrote a linked positive ledger row with a small, known set of source
 * and reason pairs. Keep only that proven historical shape usable so already
 * promised cancellation credits are not lost; arbitrary detached REFUND rows
 * still fail closed.
 */
export function creditGrantLineageEligibilityWhere(): Prisma.ClientCreditGrantWhereInput {
  return {
    OR: [
      { kind: { not: ClientCreditGrantKind.REFUND } },
      { paymentId: { not: null } },
      { clientBookingPlanId: { not: null } },
      ...HISTORICAL_CANCELLATION_CREDIT_LINEAGE.map(([source, reason]) => ({
        kind: ClientCreditGrantKind.REFUND,
        paymentId: null,
        clientBookingPlanId: null,
        totalCredits: 1,
        expiresAt: null,
        source,
        ledger: {
          some: {
            delta: 1,
            bookingId: { not: null },
            source,
            reason,
          },
        },
      })),
    ],
  }
}

function jsonObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function isManualMembershipTopUpMetadata(value: unknown) {
  return jsonObject(value)?.manualMembershipTopUp === true
}

function paymentReferenceIsEligible(
  paymentId: string | null,
  payment: CreditPaymentEligibilitySnapshot | null
) {
  if (!paymentId) return payment === null
  return Boolean(payment && isCreditPaymentSnapshotEligible(payment))
}

/**
 * SQL treats `NULL NOT IN (...)` as unknown, not true. Keep the explicit null
 * branch so excluding a refunded Payment never hides paymentless manual,
 * imported, plan-only, or historical cancellation credits.
 */
export function creditGrantPaymentExclusionWhere(
  ineligiblePaymentIds: string[]
): Prisma.ClientCreditGrantWhereInput | null {
  const paymentIds = [...new Set(ineligiblePaymentIds.filter(Boolean))]
  if (paymentIds.length === 0) return null
  return {
    OR: [
      { paymentId: null },
      { paymentId: { notIn: paymentIds } },
    ],
  }
}

function isAuditedImportedCancellationFallback(
  grant: CreditGrantEligibilitySnapshot,
  ledger: CreditGrantEligibilitySnapshot["ledger"][number]
) {
  const booking = ledger.booking
  if (!booking || booking.creditLedger.length !== 0) return false
  if (grant.source !== "client_cancellation") return false
  if (ledger.paymentId || ledger.payment || booking.paymentId || booking.payment) return false
  if (booking.cashPaidAmountMinor !== null) return false
  if (booking.paidAmount !== null && booking.paidAmount !== 0) return false

  const notes = booking.notes || ""
  const cancellationReason = booking.cancellationReason || ""
  const hasImportNote =
    notes.includes("LegitFit service used:") ||
    notes.includes("Imported from live LegitFit delta")
  return Boolean(
    hasImportNote &&
      cancellationReason.includes("Client cancelled (FREE)") &&
      cancellationReason.includes("refundStatus=CREDIT_RESTORED") &&
      cancellationReason.includes("refundAmount=0.00") &&
      cancellationReason.includes("creditBooking=true") &&
      cancellationReason.includes("untrackedImportedCreditBooking=true")
  )
}

function isCreditGrantEvidenceEligible(
  grant: CreditGrantEligibilitySnapshot,
  evidenceByGrantId: ReadonlyMap<string, CreditGrantEligibilitySnapshot>,
  visitingGrantIds: Set<string>,
  requiredValidAt?: Date
): boolean {
  if (grant.status === "REFUNDED" || grant.status === "VOID") return false
  if (!paymentReferenceIsEligible(grant.paymentId, grant.payment)) return false
  if (
    requiredValidAt &&
    (grant.startsAt > requiredValidAt ||
      Boolean(grant.expiresAt && grant.expiresAt <= requiredValidAt))
  ) {
    return false
  }
  if (grant.kind !== ClientCreditGrantKind.REFUND) return true
  if (grant.paymentId || grant.clientBookingPlanId) return true
  if (visitingGrantIds.has(grant.id)) return false
  if (
    grant.totalCredits !== 1 ||
    grant.expiresAt ||
    !grant.studioId ||
    !grant.clientId ||
    !grant.locationId
  ) {
    return false
  }

  const metadata = jsonObject(grant.metadata)
  const originalBookingId = metadata?.originalBookingId
  if (typeof originalBookingId !== "string" || !originalBookingId) return false

  const originLedgers = grant.ledger.filter((entry) =>
    HISTORICAL_CANCELLATION_CREDIT_LINEAGE.some(
      ([source, reason]) =>
        source === grant.source &&
        entry.source === source &&
        entry.reason === reason
    )
  )
  if (originLedgers.length !== 1) return false
  const ledger = originLedgers[0]
  const booking = ledger.booking
  if (
    ledger.delta !== 1 ||
    ledger.bookingId !== originalBookingId ||
    ledger.source !== grant.source ||
    ledger.studioId !== grant.studioId ||
    ledger.clientId !== grant.clientId ||
    ledger.locationId !== grant.locationId ||
    ledger.clientBookingPlanId !== null ||
    !paymentReferenceIsEligible(ledger.paymentId, ledger.payment) ||
    !booking ||
    booking.id !== originalBookingId ||
    booking.status !== "CANCELLED" ||
    !booking.cancelledAt ||
    booking.studioId !== grant.studioId ||
    booking.clientId !== grant.clientId ||
    booking.classSession.studioId !== grant.studioId ||
    booking.classSession.locationId !== grant.locationId ||
    !paymentReferenceIsEligible(booking.paymentId, booking.payment)
  ) {
    return false
  }

  if (
    (grant.source === "client_cancellation" ||
      grant.source === "mobile_client_cancellation") &&
    metadata?.cancellationType !== "FREE"
  ) {
    return false
  }
  if (
    grant.source === "owner_class_cancellation" &&
    metadata?.classSessionId !== booking.classSessionId
  ) {
    return false
  }
  if (
    (grant.source === "studio_schedule" || grant.source === "teacher_schedule") &&
    metadata?.source !== grant.source
  ) {
    return false
  }

  if (isAuditedImportedCancellationFallback(grant, ledger)) return true
  if (booking.creditLedger.length !== 1) return false

  const debit = booking.creditLedger[0]
  if (
    debit.delta !== -1 ||
    debit.reason !== "booking" ||
    !HISTORICAL_CREDIT_DEBIT_SOURCES.includes(
      debit.source as (typeof HISTORICAL_CREDIT_DEBIT_SOURCES)[number]
    ) ||
    debit.studioId !== grant.studioId ||
    debit.clientId !== grant.clientId ||
    debit.locationId !== grant.locationId ||
    !debit.clientCreditGrantId ||
    !paymentReferenceIsEligible(debit.paymentId, debit.payment)
  ) {
    return false
  }

  const originalGrant = evidenceByGrantId.get(debit.clientCreditGrantId)
  const originalLocationMatches = Boolean(
    originalGrant &&
      (originalGrant.locationId === grant.locationId ||
        (originalGrant.locationId === null &&
          originalGrant.studio.locationScopedCreditsEnabled === false))
  )
  if (
    !originalGrant ||
    originalGrant.studioId !== grant.studioId ||
    originalGrant.clientId !== grant.clientId ||
    !originalLocationMatches
  ) {
    return false
  }

  const nextVisiting = new Set(visitingGrantIds)
  nextVisiting.add(grant.id)
  return isCreditGrantEvidenceEligible(
    originalGrant,
    evidenceByGrantId,
    nextVisiting,
    booking.cancelledAt
  )
}

/**
 * Shared strict classifier used by balances, spending, cancellation reversal,
 * and cancellation previews. Detached historical REFUND grants fail closed
 * unless the complete cancellation and original-funding evidence is present.
 */
export function isCreditGrantEligibilitySnapshotEligible(
  grant: CreditGrantEligibilitySnapshot,
  evidenceByGrantId: ReadonlyMap<string, CreditGrantEligibilitySnapshot> = new Map([
    [grant.id, grant],
  ])
) {
  return isCreditGrantEvidenceEligible(grant, evidenceByGrantId, new Set())
}

/** Backwards-compatible name retained for callers while enforcing full evidence. */
export function isCreditGrantLineageSnapshotEligible(
  grant: CreditGrantEligibilitySnapshot,
  evidenceByGrantId?: ReadonlyMap<string, CreditGrantEligibilitySnapshot>
) {
  return isCreditGrantEligibilitySnapshotEligible(
    grant,
    evidenceByGrantId || new Map([[grant.id, grant]])
  )
}

function referencedOriginalGrantIds(grants: CreditGrantEligibilitySnapshot[]) {
  return grants.flatMap((grant) =>
    (grant.ledger || []).flatMap((ledger) =>
      ledger.booking?.creditLedger.flatMap((debit) =>
        debit.clientCreditGrantId ? [debit.clientCreditGrantId] : []
      ) || []
    )
  )
}

async function loadCreditGrantEvidenceGraph(
  tx: CreditGrantEvidenceTx,
  rootWhere: Prisma.ClientCreditGrantWhereInput
) {
  const roots = await tx.clientCreditGrant.findMany({
    where: rootWhere,
    select: creditGrantEligibilityEvidenceSelect,
  })
  const evidenceByGrantId = new Map<string, CreditGrantEligibilitySnapshot>(
    roots.map((grant) => [grant.id, grant])
  )
  const requested = new Set(roots.map((grant) => grant.id))
  let pendingIds = referencedOriginalGrantIds(roots).filter((id) => !requested.has(id))

  while (pendingIds.length > 0) {
    pendingIds = [...new Set(pendingIds)]
    pendingIds.forEach((id) => requested.add(id))
    const dependencies = await tx.clientCreditGrant.findMany({
      where: { id: { in: pendingIds } },
      select: creditGrantEligibilityEvidenceSelect,
    })
    dependencies.forEach((grant) => evidenceByGrantId.set(grant.id, grant))
    pendingIds = referencedOriginalGrantIds(dependencies).filter(
      (id) => !requested.has(id)
    )
  }

  return { roots, evidenceByGrantId }
}

export async function getCreditGrantEligibilitySnapshotMap(
  tx: CreditGrantEvidenceTx,
  grantIds: string[]
) {
  const ids = [...new Set(grantIds.filter(Boolean))]
  if (ids.length === 0) {
    return new Map<string, CreditGrantEligibilitySnapshot>()
  }
  const { evidenceByGrantId } = await loadCreditGrantEvidenceGraph(tx, {
    id: { in: ids },
  })
  return evidenceByGrantId
}

export type CreditNotRestoredReason =
  | "GRANT_REFUNDED_OR_VOID"
  | "GRANT_EXPIRED"
  | "GRANT_LINEAGE_UNPROVABLE"
  | "PAYMENT_NOT_ELIGIBLE"
  | "LEGACY_SCOPE_UNPROVABLE"

export function getCreditNotRestoredReason(input: {
  status: string
  payment?: CreditPaymentEligibilitySnapshot | null
  expiresAt?: Date | null
  lineageEligible?: boolean
} | null, now = new Date()): CreditNotRestoredReason | null {
  // Without an exact grant there is no reliable way to recover the original
  // location, purchase status, or expiry. Fail closed and leave a durable
  // manual-review marker instead of manufacturing permanent credit.
  if (!input) return "LEGACY_SCOPE_UNPROVABLE"
  if (input.status === "REFUNDED" || input.status === "VOID") {
    return "GRANT_REFUNDED_OR_VOID"
  }
  if (input.payment && !isCreditPaymentSnapshotEligible(input.payment)) {
    return input.payment.status === "REFUNDED"
      ? "GRANT_REFUNDED_OR_VOID"
      : "PAYMENT_NOT_ELIGIBLE"
  }
  if (input.lineageEligible === false) return "GRANT_LINEAGE_UNPROVABLE"
  if (
    input.status === "EXPIRED" ||
    (input.expiresAt instanceof Date && input.expiresAt <= now)
  ) {
    return "GRANT_EXPIRED"
  }
  return null
}

export function isCreditGrantRestorable(
  input: Parameters<typeof getCreditNotRestoredReason>[0],
  now?: Date
) {
  return getCreditNotRestoredReason(input, now) === null
}

export function usesLocationScopedCredits(studio: StudioCreditMode | null | undefined) {
  return studio?.locationScopedCreditsEnabled === true
}

function activeGrantWhere(input: {
  studioId: string
  clientId: string
  locationId?: string | null
  locationScoped: boolean
  now?: Date
}) {
  const now = input.now || new Date()
  return {
    studioId: input.studioId,
    clientId: input.clientId,
    status: "ACTIVE" as const,
    remainingCredits: { gt: 0 },
    startsAt: { lte: now },
    AND: [
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      creditGrantPaymentEligibilityWhere(),
    ],
    ...(input.locationScoped ? { locationId: input.locationId || null } : {}),
  }
}

function activeGrantBalanceWhere(input: {
  studioId: string
  clientId: string | { in: string[] }
  locationId?: string | null
  locationScoped?: boolean
  now?: Date
}): Prisma.ClientCreditGrantWhereInput {
  const now = input.now || new Date()
  return {
    studioId: input.studioId,
    clientId: input.clientId,
    status: "ACTIVE",
    remainingCredits: { gt: 0 },
    startsAt: { lte: now },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    AND: [creditGrantLineageEligibilityWhere()],
    ...(input.locationScoped ? { locationId: input.locationId || null } : {}),
  }
}

async function excludeIneligibleCreditGrantEvidence(
  tx: CreditTx,
  where: Prisma.ClientCreditGrantWhereInput
): Promise<Prisma.ClientCreditGrantWhereInput> {
  // Ordinary grants need only the compact payment batch. The heavier booking
  // evidence graph is limited to detached historical REFUND candidates (38 in
  // the audited production set), then loaded one batch per lineage depth.
  const [payments, historicalEvidence] = await Promise.all([
    tx.payment.findMany({
      where: { creditGrants: { some: where } },
      select: {
        id: true,
        ...creditPaymentEligibilitySelect,
      },
    }),
    loadCreditGrantEvidenceGraph(tx, {
      AND: [
        where,
        {
          kind: ClientCreditGrantKind.REFUND,
          paymentId: null,
          clientBookingPlanId: null,
        },
      ],
    }),
  ])
  const ineligiblePaymentIds = payments
    .filter((payment) => !isCreditPaymentSnapshotEligible(payment))
    .map((payment) => payment.id)
  const paymentExclusionWhere = creditGrantPaymentExclusionWhere(
    ineligiblePaymentIds
  )
  const { roots, evidenceByGrantId } = historicalEvidence
  const ineligibleGrantIds = roots
    .filter(
      (grant) =>
        !isCreditGrantEligibilitySnapshotEligible(grant, evidenceByGrantId)
    )
    .map((grant) => grant.id)

  if (!paymentExclusionWhere && ineligibleGrantIds.length === 0) {
    return where
  }
  return {
    AND: [
      where,
      ...(paymentExclusionWhere ? [paymentExclusionWhere] : []),
      ...(ineligibleGrantIds.length > 0
        ? [{ id: { notIn: ineligibleGrantIds } }]
        : []),
    ],
  }
}

async function getGrantBackedBalance(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) {
    return { hasGrantHistory: true, total: 0 }
  }

  const balanceWhere = activeGrantBalanceWhere({
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: input.locationId,
    locationScoped,
  })
  const [grantHistory, eligibleBalanceWhere] = await Promise.all([
    tx.clientCreditGrant.count({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        ...(locationScoped ? { locationId: input.locationId || null } : {}),
      },
    }),
    excludeIneligibleCreditGrantEvidence(tx, balanceWhere),
  ])
  const activeCredits = await tx.clientCreditGrant.aggregate({
    where: eligibleBalanceWhere,
    _sum: { remainingCredits: true },
  })

  return {
    hasGrantHistory: grantHistory > 0,
    total: activeCredits._sum.remainingCredits || 0,
  }
}

const AUTOMATIC_LEGACY_CREDIT_SOURCE =
  "automatic_legacy_credit_balance_materialization"

function creditGrantTransitionLockKey(input: {
  studioId: string
  clientId: string
  locationId?: string | null
  locationScoped: boolean
}) {
  return [
    "credit-grant-transition",
    input.studioId,
    input.clientId,
    input.locationScoped ? input.locationId || "missing-location" : "global",
  ].join(":")
}

export async function lockClientCreditGrantTransition(
  tx: CreditTx,
  input: {
    studioId: string
    clientId: string
    locationId?: string | null
    locationScoped: boolean
  }
) {
  const key = creditGrantTransitionLockKey(input)
  await tx.$queryRaw(
    // PostgreSQL returns `void` here. Prisma 5 cannot deserialize that type,
    // so project it as text while preserving the transaction-scoped lock.
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS "lockAcquired"`
  )
}

/**
 * Older studios can have a usable balance only in the compatibility cache.
 * The moment a first grant is written, grant history becomes authoritative and
 * that cache would otherwise disappear from every canonical read. Serialize
 * that boundary per credit scope and preserve the exact remaining cache once,
 * without incrementing the cache that already contains it.
 */
async function materializeLegacyBalanceBeforeFirstGrant(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  await lockClientCreditGrantTransition(tx, { ...input, locationScoped })

  const scopeWhere = {
    studioId: input.studioId,
    clientId: input.clientId,
    ...(locationScoped ? { locationId: input.locationId || null } : {}),
  }
  const grantHistory = await tx.clientCreditGrant.count({ where: scopeWhere })
  if (grantHistory > 0) return null

  const legacyCredits = locationScoped
    ? Math.max(
        0,
        (
          await tx.clientLocationCreditBalance.findUnique({
            where: {
              clientId_locationId: {
                clientId: input.clientId,
                locationId: input.locationId!,
              },
            },
            select: { credits: true },
          })
        )?.credits || 0
      )
    : Math.max(
        0,
        (
          await tx.client.findFirst({
            where: { id: input.clientId, studioId: input.studioId },
            select: { credits: true },
          })
        )?.credits || 0
      )
  if (legacyCredits <= 0) return null

  const reason = locationScoped
    ? `Legacy location credit balance preserved: +${legacyCredits}`
    : `Legacy credit balance preserved: +${legacyCredits}`
  const metadata = {
    automaticallyMaterializedLegacyBalance: true,
    migratedLegacyCredits: legacyCredits,
  }
  const legacyGrant = await tx.clientCreditGrant.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: locationScoped ? input.locationId! : null,
      kind: ClientCreditGrantKind.LEGACY,
      title: locationScoped ? "Legacy location credit balance" : "Legacy credit balance",
      totalCredits: legacyCredits,
      remainingCredits: legacyCredits,
      startsAt: new Date(),
      source: AUTOMATIC_LEGACY_CREDIT_SOURCE,
      metadata,
    },
    select: { id: true },
  })
  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: locationScoped ? input.locationId! : null,
      delta: legacyCredits,
      balanceAfter: legacyCredits,
      reason,
      source: AUTOMATIC_LEGACY_CREDIT_SOURCE,
      clientCreditGrantId: legacyGrant.id,
      metadata,
    },
  })
  return legacyGrant.id
}

async function updateFastBalance(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    delta: number
  }
) {
  if (input.delta === 0) {
    return getClientCreditBalance(tx, input)
  }

  if (usesLocationScopedCredits(input.studio)) {
    if (!input.locationId) throw new Error("Location is required for location-scoped credits")
    if (input.delta < 0) {
      const current = await tx.clientLocationCreditBalance.findUnique({
        where: {
          clientId_locationId: {
            clientId: input.clientId,
            locationId: input.locationId,
          },
        },
        select: { credits: true },
      })
      const nextCredits = Math.max(0, (current?.credits || 0) + input.delta)
      const balance = await tx.clientLocationCreditBalance.upsert({
        where: {
          clientId_locationId: {
            clientId: input.clientId,
            locationId: input.locationId,
          },
        },
        create: {
          studioId: input.studioId,
          clientId: input.clientId,
          locationId: input.locationId,
          credits: nextCredits,
        },
        update: { credits: nextCredits },
        select: { credits: true },
      })
      return balance.credits
    }
    const balance = await tx.clientLocationCreditBalance.upsert({
      where: {
        clientId_locationId: {
          clientId: input.clientId,
          locationId: input.locationId,
        },
      },
      create: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        credits: Math.max(0, input.delta),
      },
      update: {
        credits: input.delta > 0 ? { increment: input.delta } : { decrement: Math.abs(input.delta) },
      },
      select: { credits: true },
    })
    return Math.max(0, balance.credits)
  }

  if (input.delta > 0) {
    const client = await tx.client.update({
      where: { id: input.clientId },
      data: { credits: { increment: input.delta } },
      select: { credits: true },
    })
    return Math.max(0, client.credits)
  }

  const current = await tx.client.findUnique({
    where: { id: input.clientId },
    select: { credits: true },
  })
  const nextCredits = Math.max(0, (current?.credits || 0) + input.delta)
  const adjusted = await tx.client.update({
    where: { id: input.clientId },
    data: { credits: nextCredits },
    select: { credits: true },
  })
  return adjusted.credits
}

async function reconcileFastBalanceWithActiveGrants(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) {
    throw new Error("Location is required for location-scoped credits")
  }

  const eligibleBalanceWhere = await excludeIneligibleCreditGrantEvidence(
    tx,
    activeGrantBalanceWhere({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      locationScoped,
    })
  )
  const activeCredits = await tx.clientCreditGrant.aggregate({
    where: eligibleBalanceWhere,
    _sum: { remainingCredits: true },
  })
  const total = activeCredits._sum.remainingCredits || 0

  // Callers acquire the fast-balance row first via updateFastBalance. Keeping
  // that lock while aggregating prevents a concurrent grant writer from being
  // overwritten by this reconciliation.
  if (locationScoped) {
    await tx.clientLocationCreditBalance.upsert({
      where: {
        clientId_locationId: {
          clientId: input.clientId,
          locationId: input.locationId!,
        },
      },
      create: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId!,
        credits: total,
      },
      update: { credits: total },
    })
  } else {
    await tx.client.update({
      where: { id: input.clientId },
      data: { credits: total },
    })
  }

  return total
}

export async function getClientCreditBalance(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const grantBalance = await getGrantBackedBalance(tx, input)
  if (grantBalance.hasGrantHistory) return grantBalance.total

  if (usesLocationScopedCredits(input.studio)) {
    if (!input.locationId) return 0
    const balance = await tx.clientLocationCreditBalance.findUnique({
      where: {
        clientId_locationId: {
          clientId: input.clientId,
          locationId: input.locationId,
        },
      },
      select: { credits: true },
    })
    return balance?.credits || 0
  }

  const client = await tx.client.findFirst({
    where: { id: input.clientId, studioId: input.studioId },
    select: { credits: true },
  })
  return client?.credits || 0
}

export type ClientCreditSummary = {
  locationScoped: boolean
  total: number
  balances: Array<{
    locationId: string
    locationName: string
    credits: number
  }>
}

function emptyClientCreditSummary(locationScoped: boolean): ClientCreditSummary {
  return { locationScoped, total: 0, balances: [] }
}

function creditLocationKey(clientId: string, locationId: string) {
  return `${clientId}\u0000${locationId}`
}

/**
 * Batch projection used by both booking-facing reads and owner client lists.
 * In location-scoped studios, grant authority is selected independently for
 * each location because booking uses that exact same boundary. A grant at one
 * location must not hide an older cached balance at another location that has
 * never had grant history.
 */
export async function getClientCreditSummaries(
  tx: CreditSummaryTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientIds: string[]
    now?: Date
  }
) {
  const clientIds = [...new Set(input.clientIds.filter(Boolean))]
  const locationScoped = usesLocationScopedCredits(input.studio)
  const summaries = new Map<string, ClientCreditSummary>(
    clientIds.map((clientId) => [clientId, emptyClientCreditSummary(locationScoped)])
  )
  if (clientIds.length === 0) return summaries

  const now = input.now || new Date()
  const activeEligibility = await excludeIneligibleCreditGrantEvidence(tx, activeGrantBalanceWhere({
    studioId: input.studioId,
    clientId: { in: clientIds },
    now,
  }))

  if (locationScoped) {
    const [grantHistoryRows, activeGrantRows, cachedBalances, studioLocations] = await Promise.all([
      tx.clientCreditGrant.groupBy({
        by: ["clientId", "locationId"],
        where: { studioId: input.studioId, clientId: { in: clientIds } },
      }),
      tx.clientCreditGrant.groupBy({
        by: ["clientId", "locationId"],
        where: activeEligibility,
        _sum: { remainingCredits: true },
      }),
      tx.clientLocationCreditBalance.findMany({
        where: { studioId: input.studioId, clientId: { in: clientIds } },
        orderBy: [{ createdAt: "asc" }, { locationId: "asc" }],
        select: {
          clientId: true,
          locationId: true,
          credits: true,
          location: { select: { id: true, name: true } },
        },
      }),
      tx.location.findMany({
        where: { studioId: input.studioId, isActive: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      }),
    ])

    const grantHistory = new Set(
      grantHistoryRows
        .filter((row) => Boolean(row.locationId))
        .map((row) => creditLocationKey(row.clientId, row.locationId!))
    )
    const activeCredits = new Map(
      activeGrantRows
        .filter((row) => Boolean(row.locationId))
        .map((row) => [
          creditLocationKey(row.clientId, row.locationId!),
          Math.max(0, row._sum.remainingCredits || 0),
        ])
    )
    const activeLocationIds = new Set(studioLocations.map((location) => location.id))
    const locationNames = new Map(studioLocations.map((location) => [location.id, location.name]))
    for (const cached of cachedBalances) {
      if (!activeLocationIds.has(cached.locationId)) continue
      locationNames.set(cached.locationId, cached.location.name)
    }
    const locationsByClient = new Map<
      string,
      Map<string, { locationId: string; locationName: string; credits: number }>
    >()
    const clientLocations = (clientId: string) => {
      const existing = locationsByClient.get(clientId)
      if (existing) return existing
      const created = new Map<
        string,
        { locationId: string; locationName: string; credits: number }
      >()
      locationsByClient.set(clientId, created)
      return created
    }

    // A zero at the selected location is meaningful in a location-scoped
    // studio. Include every active location so account and booking screens can
    // explain why credits from another location cannot be used here.
    for (const clientId of clientIds) {
      const locations = clientLocations(clientId)
      for (const location of studioLocations) {
        locations.set(location.id, {
          locationId: location.id,
          locationName: location.name,
          credits: 0,
        })
      }
    }

    for (const cached of cachedBalances) {
      // Credits tied to a retired location remain in their historical grant
      // and ledger records, but they are not currently usable and therefore
      // must not inflate the account total or current location breakdown.
      if (!activeLocationIds.has(cached.locationId)) continue
      const key = creditLocationKey(cached.clientId, cached.locationId)
      const credits = grantHistory.has(key)
        ? activeCredits.get(key) || 0
        : Math.max(0, cached.credits)
      clientLocations(cached.clientId).set(cached.locationId, {
        locationId: cached.locationId,
        locationName: cached.location.name,
        credits,
      })
    }

    for (const active of activeGrantRows) {
      if (!active.locationId) continue
      if (!activeLocationIds.has(active.locationId)) continue
      const credits = Math.max(0, active._sum.remainingCredits || 0)
      clientLocations(active.clientId).set(active.locationId, {
        locationId: active.locationId,
        locationName: locationNames.get(active.locationId) || "Location",
        credits,
      })
    }

    for (const clientId of clientIds) {
      const balances = [...(locationsByClient.get(clientId)?.values() || [])].sort(
        (left, right) =>
          left.locationName.localeCompare(right.locationName) ||
          left.locationId.localeCompare(right.locationId)
      )
      summaries.set(clientId, {
        locationScoped: true,
        total: balances.reduce((sum, balance) => sum + balance.credits, 0),
        balances,
      })
    }
    return summaries
  }

  const [grantHistoryRows, activeGrantRows, clients] = await Promise.all([
    tx.clientCreditGrant.groupBy({
      by: ["clientId"],
      where: { studioId: input.studioId, clientId: { in: clientIds } },
    }),
    tx.clientCreditGrant.groupBy({
      by: ["clientId"],
      where: activeEligibility,
      _sum: { remainingCredits: true },
    }),
    tx.client.findMany({
      where: { studioId: input.studioId, id: { in: clientIds } },
      select: { id: true, credits: true },
    }),
  ])
  const grantHistory = new Set(grantHistoryRows.map((row) => row.clientId))
  const activeCredits = new Map(
    activeGrantRows.map((row) => [
      row.clientId,
      Math.max(0, row._sum.remainingCredits || 0),
    ])
  )
  const legacyCredits = new Map(
    clients.map((client) => [client.id, Math.max(0, client.credits)])
  )
  for (const clientId of clientIds) {
    summaries.set(clientId, {
      locationScoped: false,
      total: grantHistory.has(clientId)
        ? activeCredits.get(clientId) || 0
        : legacyCredits.get(clientId) || 0,
      balances: [],
    })
  }
  return summaries
}

/**
 * The class pack that runs out first, per client: the same active, eligible grants the balance
 * counts, limited to packs (a membership's renewal date is not a pack expiry) and, in
 * location-scoped studios, to packs at an active location (or `locationId` when given). A client
 * whose packs never expire (or who has none) is left out. Used by campaigns that say
 * "your credits expire on …".
 */
export async function getClientFirstCreditExpiries(
  tx: CreditSummaryTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientIds: string[]
    locationId?: string | null
    now?: Date
  }
) {
  const clientIds = [...new Set(input.clientIds.filter(Boolean))]
  const firstExpiries = new Map<string, { expiresAt: Date; title: string }>()
  if (clientIds.length === 0) return firstExpiries

  const locationScoped = usesLocationScopedCredits(input.studio)
  const locationIds = !locationScoped
    ? null
    : input.locationId
      ? [input.locationId]
      : (
          await tx.location.findMany({
            where: { studioId: input.studioId, isActive: true },
            select: { id: true },
          })
        ).map((location) => location.id)
  const where = await excludeIneligibleCreditGrantEvidence(
    tx,
    activeGrantBalanceWhere({
      studioId: input.studioId,
      clientId: { in: clientIds },
      now: input.now,
    })
  )
  const grants = await tx.clientCreditGrant.findMany({
    where: {
      AND: [
        where,
        { kind: ClientCreditGrantKind.PACK, expiresAt: { not: null } },
        ...(locationIds ? [{ locationId: { in: locationIds } }] : []),
      ],
    },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    select: { clientId: true, expiresAt: true, title: true },
  })
  for (const grant of grants) {
    if (!grant.expiresAt || firstExpiries.has(grant.clientId)) continue
    firstExpiries.set(grant.clientId, { expiresAt: grant.expiresAt, title: grant.title })
  }
  return firstExpiries
}

export async function getClientCreditSummary(
  tx: CreditSummaryTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
  }
) {
  const summaries = await getClientCreditSummaries(tx, {
    studio: input.studio,
    studioId: input.studioId,
    clientIds: [input.clientId],
  })
  return summaries.get(input.clientId) || emptyClientCreditSummary(usesLocationScopedCredits(input.studio))
}

export async function grantClientCredits(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    amount: number
    ledger: CreditLedgerInput
    grant?: CreditGrantInput | null
    reconcileFastBalanceWithGrants?: boolean
  }
) {
  const amount = Math.max(0, Math.trunc(input.amount))
  if (amount <= 0) return { grantId: null, balanceAfter: await getClientCreditBalance(tx, input) }
  if (usesLocationScopedCredits(input.studio) && !input.locationId) {
    throw new Error("Location is required for location-scoped credits")
  }

  await materializeLegacyBalanceBeforeFirstGrant(tx, input)

  const grant = await tx.clientCreditGrant.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      paymentId: input.ledger.paymentId || null,
      clientBookingPlanId: input.ledger.clientBookingPlanId || null,
      kind: input.grant?.kind || ClientCreditGrantKind.MANUAL,
      title: input.grant?.title || input.ledger.reason,
      totalCredits: amount,
      remainingCredits: amount,
      startsAt: input.grant?.startsAt || new Date(),
      expiresAt: input.grant?.expiresAt || null,
      amountPaid: input.grant?.amountPaid ?? null,
      currency: input.grant?.currency || null,
      source: input.ledger.source || null,
      sourceFile: input.grant?.sourceFile || null,
      sourceRow: input.grant?.sourceRow ?? null,
      metadata: input.grant?.metadata ?? input.ledger.metadata ?? undefined,
    },
    select: { id: true },
  })

  const fastBalanceAfter = await updateFastBalance(tx, { ...input, delta: amount })
  const balanceAfter = input.reconcileFastBalanceWithGrants
    ? await reconcileFastBalanceWithActiveGrants(tx, input)
    : fastBalanceAfter

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: amount,
      balanceAfter,
      reason: input.ledger.reason,
      source: input.ledger.source || null,
      bookingId: input.ledger.bookingId || null,
      paymentId: input.ledger.paymentId || null,
      clientBookingPlanId: input.ledger.clientBookingPlanId || null,
      clientCreditGrantId: grant.id,
      metadata: input.ledger.metadata ?? undefined,
    },
  })

  return { grantId: grant.id, balanceAfter }
}

/**
 * Replace a settled direct class payment with one reusable class credit when
 * the client cancels. The credit remains linked to the original Payment, so a
 * later full provider refund automatically makes the replacement unusable.
 * The booking ledger marker makes replays idempotent under the booking lock.
 */
export async function grantDirectPaymentCancellationCredit(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    bookingId: string
    paymentId: string
    locationId: string
    currency: string
    source: "client_cancellation" | "mobile_client_cancellation"
    metadata?: Prisma.InputJsonValue | null
    now?: Date
  }
) {
  const existing = await tx.clientCreditLedger.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      bookingId: input.bookingId,
      paymentId: input.paymentId,
      reason: DIRECT_PAYMENT_CANCELLATION_CREDIT_REASON,
      delta: { gt: 0 },
    },
    select: {
      balanceAfter: true,
      clientCreditGrantId: true,
    },
  })
  if (existing) {
    return {
      kind: "ALREADY_GRANTED" as const,
      grantId: existing.clientCreditGrantId,
      balanceAfter: existing.balanceAfter,
    }
  }

  const now = input.now || new Date()
  const result = await grantClientCredits(tx, {
    studio: input.studio,
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: usesLocationScopedCredits(input.studio) ? input.locationId : null,
    amount: 1,
    ledger: {
      reason: DIRECT_PAYMENT_CANCELLATION_CREDIT_REASON,
      source: input.source,
      bookingId: input.bookingId,
      paymentId: input.paymentId,
      metadata: {
        policy: "customer_cancellation_credit_v1",
        originalBookingId: input.bookingId,
        originalPaymentId: input.paymentId,
        ...(input.metadata ? { context: input.metadata } : {}),
      },
    },
    grant: {
      kind: ClientCreditGrantKind.REFUND,
      title: "Cancellation credit",
      startsAt: now,
      expiresAt: null,
      currency: input.currency,
      metadata: {
        policy: "customer_cancellation_credit_v1",
        originalBookingId: input.bookingId,
        originalPaymentId: input.paymentId,
        paymentLinkedCompensation: true,
        ...(input.metadata ? { context: input.metadata } : {}),
      },
    },
    reconcileFastBalanceWithGrants: true,
  })

  return { kind: "GRANTED" as const, ...result }
}

async function markGrantStatusAfterUse(tx: CreditTx, grantId: string, remainingCredits: number) {
  if (remainingCredits > 0) return
  await tx.clientCreditGrant.update({
    where: { id: grantId },
    data: { status: "USED" },
  })
}

async function lockAndVerifyCreditPaymentForSpend(
  tx: CreditSpendTx,
  paymentId: string | null | undefined
) {
  if (!paymentId) return true

  // Refund reservation takes this same lock before it writes PaymentRefund.
  // Taking Payment before Grant gives one global ordering and closes the gap
  // between selecting an eligible grant and decrementing it.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
  )
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    select: { amount: true, currency: true, status: true },
  })
  if (!payment) return false

  const refunds = await tx.paymentRefund.findMany({
    where: { paymentId },
    select: { amountMinor: true, currency: true, status: true },
  })
  return isCreditPaymentSnapshotEligible({ ...payment, refunds })
}

function paymentIdsFromCreditGrantEvidence(
  evidenceByGrantId: ReadonlyMap<string, CreditGrantEligibilitySnapshot>
) {
  const paymentIds = new Set<string>()
  for (const grant of evidenceByGrantId.values()) {
    if (grant.paymentId) paymentIds.add(grant.paymentId)
    for (const ledger of grant.ledger || []) {
      if (ledger.paymentId) paymentIds.add(ledger.paymentId)
      if (ledger.booking?.paymentId) paymentIds.add(ledger.booking.paymentId)
      for (const debit of ledger.booking?.creditLedger || []) {
        if (debit.paymentId) paymentIds.add(debit.paymentId)
      }
    }
  }
  return [...paymentIds].sort()
}

async function lockAndVerifyCreditGrantEvidenceForSpend(
  tx: CreditSpendTx,
  grantId: string
) {
  const lockedPaymentIds = new Set<string>()

  // Re-read after every newly discovered lock. This both preserves the global
  // Payment-before-Grant ordering and closes a refund race anywhere in a
  // detached cancellation credit's original funding chain.
  for (let pass = 0; pass < 4; pass += 1) {
    const evidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(tx, [grantId])
    const grant = evidenceByGrantId.get(grantId)
    if (!grant) return false
    const unlockedPaymentIds = paymentIdsFromCreditGrantEvidence(
      evidenceByGrantId
    ).filter((paymentId) => !lockedPaymentIds.has(paymentId))
    if (unlockedPaymentIds.length === 0) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${grantId} FOR UPDATE`
      )
      const lockedEvidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(tx, [
        grantId,
      ])
      const lockedGrant = lockedEvidenceByGrantId.get(grantId)
      return Boolean(
        lockedGrant &&
          paymentIdsFromCreditGrantEvidence(lockedEvidenceByGrantId).every(
            (paymentId) => lockedPaymentIds.has(paymentId)
          ) &&
          isCreditGrantEligibilitySnapshotEligible(
            lockedGrant,
            lockedEvidenceByGrantId
          )
      )
    }
    for (const paymentId of unlockedPaymentIds) {
      if (!(await lockAndVerifyCreditPaymentForSpend(tx, paymentId))) return false
      lockedPaymentIds.add(paymentId)
    }
  }

  return false
}

export type ClientCreditBatchDebit = {
  ledger: CreditLedgerInput
  grantId?: string | null
}

/**
 * `oneClassADay` says why a spend failed when the only credits left are a one-class-a-day pass
 * already used on that class day (see one-class-a-day-credits.ts).
 */
export type ClientCreditDebitResult =
  | { ok: true; balanceAfter: number }
  | { ok: false; balanceAfter: number; oneClassADay?: OneClassADayBlock }

function creditGrantIsCurrentlySpendable(
  grant: CreditGrantEligibilitySnapshot | undefined,
  input: {
    studioId: string
    clientId: string
    locationId?: string | null
    locationScoped: boolean
    now: Date
  },
  evidenceByGrantId: ReadonlyMap<string, CreditGrantEligibilitySnapshot>
) {
  return Boolean(
    grant &&
      grant.studioId === input.studioId &&
      grant.clientId === input.clientId &&
      (!input.locationScoped || grant.locationId === (input.locationId || null)) &&
      grant.status === "ACTIVE" &&
      grant.remainingCredits > 0 &&
      grant.startsAt <= input.now &&
      (!grant.expiresAt || grant.expiresAt > input.now) &&
      isCreditGrantEligibilitySnapshotEligible(grant, evidenceByGrantId)
  )
}

/**
 * Lock and re-verify every funding source for a batched spend in one fixed
 * order. Refund reservation also locks Payment before it writes PaymentRefund,
 * so keeping Payment -> ClientCreditGrant ordering closes the refund race while
 * avoiding the repeated evidence reads that made multi-class checkout time out.
 */
async function lockAndVerifyCreditGrantBatchForSpend(
  tx: CreditSpendTx,
  grantIds: string[],
  initialEvidenceByGrantId: ReadonlyMap<string, CreditGrantEligibilitySnapshot>
) {
  const ids = [...new Set(grantIds.filter(Boolean))].sort()
  if (ids.length === 0) {
    return new Map<string, CreditGrantEligibilitySnapshot>()
  }

  const paymentIds = paymentIdsFromCreditGrantEvidence(initialEvidenceByGrantId)
  const lockedPaymentIds = new Set<string>()
  if (paymentIds.length > 0) {
    const lockedPayments = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM "Payment" WHERE id IN (${Prisma.join(paymentIds)}) ORDER BY id FOR UPDATE`
    )
    for (const payment of lockedPayments) lockedPaymentIds.add(payment.id)
    if (lockedPaymentIds.size !== paymentIds.length) {
      return new Map<string, CreditGrantEligibilitySnapshot>()
    }
  }

  const lockedGrants = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
  )
  if (new Set(lockedGrants.map((grant) => grant.id)).size !== ids.length) {
    return new Map<string, CreditGrantEligibilitySnapshot>()
  }

  const lockedEvidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(tx, ids)
  const lockedEvidencePaymentIds = paymentIdsFromCreditGrantEvidence(
    lockedEvidenceByGrantId
  )
  if (lockedEvidencePaymentIds.some((paymentId) => !lockedPaymentIds.has(paymentId))) {
    // A new payment reference appeared between discovery and the grant lock.
    // Fail closed instead of taking a Payment lock after a Grant lock.
    return new Map<string, CreditGrantEligibilitySnapshot>()
  }

  return lockedEvidenceByGrantId
}

function batchLedgerRows(input: {
  studioId: string
  clientId: string
  locationId?: string | null
  debits: ClientCreditBatchDebit[]
  grantIdsByDebitIndex: Array<string | null>
  grantsById: ReadonlyMap<string, CreditGrantEligibilitySnapshot>
  balanceAfter: number
}) {
  return input.debits.map((debit, index) => {
    const grantId = input.grantIdsByDebitIndex[index]
    const grant = grantId ? input.grantsById.get(grantId) : null
    return {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: -1,
      balanceAfter: input.balanceAfter + input.debits.length - index - 1,
      reason: debit.ledger.reason,
      source: debit.ledger.source || null,
      bookingId: debit.ledger.bookingId || null,
      paymentId: debit.ledger.paymentId || null,
      clientBookingPlanId:
        debit.ledger.clientBookingPlanId || grant?.clientBookingPlanId || null,
      clientCreditGrantId: grantId,
      metadata: debit.ledger.metadata ?? undefined,
    }
  })
}

/**
 * Atomically spend one credit for every supplied ledger entry.
 *
 * The single-credit helper below deliberately remains unchanged for low-volume
 * callers. Grouped checkout uses this function so grant/payment evidence is
 * loaded and locked once per funding source, grant and plan counters are
 * updated once per source, the fast balance is updated once, and all per-seat
 * audit rows are inserted together.
 */
export async function decrementClientCredits(
  tx: CreditSpendTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    debits: ClientCreditBatchDebit[]
    excludedGrantIds?: string[]
    reconcileFastBalanceWithGrants?: boolean
    /**
     * Keep one-class-a-day passes to one place per class day (debits that name a booking).
     * Booking paths ask for it before any payment; settlements after a payment never do.
     */
    enforceOneClassADay?: boolean
    /** Internal: this spend is already the one re-plan after losing a race for a pass's day. */
    oneClassADayReplanned?: boolean
  }
): Promise<ClientCreditDebitResult> {
  const debits = input.debits.filter((debit) => Boolean(debit?.ledger?.reason))
  if (debits.length !== input.debits.length) {
    throw new Error("Every credit debit requires a ledger reason")
  }
  if (debits.length === 0) {
    return {
      ok: true as const,
      balanceAfter: await getClientCreditBalance(tx, input),
    }
  }

  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) {
    return { ok: false as const, balanceAfter: 0 }
  }

  const now = new Date()
  const exactGrantIds = [
    ...new Set(
      debits.flatMap((debit) => (debit.grantId ? [debit.grantId] : []))
    ),
  ]
  const hasGenericDebits = debits.some((debit) => !debit.grantId)
  const excludedGrantIds = [
    ...new Set((input.excludedGrantIds || []).filter(Boolean)),
  ]
  const candidateIdWhere = hasGenericDebits
    ? excludedGrantIds.length > 0
      ? {
          OR: [
            ...(exactGrantIds.length > 0 ? [{ id: { in: exactGrantIds } }] : []),
            { id: { notIn: excludedGrantIds } },
          ],
        }
      : {}
    : { id: { in: exactGrantIds } }

  const candidateGrants = await tx.clientCreditGrant.findMany({
    where: {
      ...activeGrantWhere({
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        locationScoped,
        now,
      }),
      ...candidateIdWhere,
    },
    orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }, { id: "asc" }],
    select: { id: true },
  })
  const candidateIds = candidateGrants.map((grant) => grant.id)
  let oneClassADayBlock: OneClassADayBlock | null = null
  const failed = () =>
    oneClassADayBlock
      ? { ok: false as const, balanceAfter: 0, oneClassADay: oneClassADayBlock }
      : { ok: false as const, balanceAfter: 0 }

  if (candidateIds.length > 0) {
    const initialEvidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(
      tx,
      candidateIds
    )
    const spendableCandidates = candidateIds.filter((grantId) =>
      creditGrantIsCurrentlySpendable(
        initialEvidenceByGrantId.get(grantId),
        {
          studioId: input.studioId,
          clientId: input.clientId,
          locationId: input.locationId,
          locationScoped,
          now,
        },
        initialEvidenceByGrantId
      )
    )
    const exactRequiredByGrantId = new Map<string, number>()
    for (const debit of debits) {
      if (!debit.grantId) continue
      exactRequiredByGrantId.set(
        debit.grantId,
        (exactRequiredByGrantId.get(debit.grantId) || 0) + 1
      )
    }

    const availableForGenericByGrantId = new Map<string, number>()
    let exactFundingAvailable = true
    for (const grantId of spendableCandidates) {
      const remainingCredits =
        initialEvidenceByGrantId.get(grantId)?.remainingCredits || 0
      const exactRequired = exactRequiredByGrantId.get(grantId) || 0
      if (remainingCredits < exactRequired) exactFundingAvailable = false
      availableForGenericByGrantId.set(
        grantId,
        Math.max(0, remainingCredits - exactRequired)
      )
    }
    if (
      exactGrantIds.some((grantId) => !spendableCandidates.includes(grantId))
    ) {
      exactFundingAvailable = false
    }

    // Unlimited passes pay for one place per class day, within the N days
    // from their first class, counting the days they already pay for.
    // Planned here, checked again once locked.
    const oneClassADay =
      input.enforceOneClassADay && exactFundingAvailable
        ? await prepareOneClassADayRule(tx, {
            grantIds: spendableCandidates,
            bookingIds: debits.map((debit) => debit.ledger.bookingId),
          })
        : null
    const classDayOfDebit = (index: number) =>
      oneClassADay ? oneClassADay.dayOfBooking(debits[index].ledger.bookingId) : null
    if (oneClassADay) {
      for (let index = 0; index < debits.length; index += 1) {
        const grantId = debits[index].grantId
        if (!grantId) continue
        const day = classDayOfDebit(index)
        const block = oneClassADay.tracker.check(grantId, day)
        if (block) {
          exactFundingAvailable = false
          oneClassADayBlock = block
          break
        }
        oneClassADay.tracker.take(grantId, day)
      }
    }

    const grantIdsByDebitIndex: Array<string | null> = debits.map(
      (debit) => debit.grantId || null
    )
    let genericFundingAvailable = true
    if (exactFundingAvailable) {
      for (let index = 0; index < debits.length; index += 1) {
        if (debits[index].grantId) continue
        const day = classDayOfDebit(index)
        let grantId: string | null = null
        let passBlock: OneClassADayBlock | null = null
        // A pass bought with no end date is spent as if it ended N days
        // after its first class, not after every dated credit.
        const searchOrder = oneClassADay
          ? orderForSpend(
              spendableCandidates.map((id) => ({
                id,
                expiresAt: initialEvidenceByGrantId.get(id)?.expiresAt ?? null,
              })),
              oneClassADay.tracker,
              day
            ).map((candidate) => candidate.id)
          : spendableCandidates
        for (const candidateId of searchOrder) {
          if (excludedGrantIds.includes(candidateId)) continue
          if ((availableForGenericByGrantId.get(candidateId) || 0) <= 0) continue
          const block = oneClassADay ? oneClassADay.tracker.check(candidateId, day) : null
          if (block) {
            passBlock = passBlock || block
            continue
          }
          grantId = candidateId
          break
        }
        if (!grantId) {
          genericFundingAvailable = false
          if (passBlock) oneClassADayBlock = passBlock
          break
        }
        grantIdsByDebitIndex[index] = grantId
        availableForGenericByGrantId.set(
          grantId,
          (availableForGenericByGrantId.get(grantId) || 0) - 1
        )
        oneClassADay?.tracker.take(grantId, day)
      }
    }

    if (exactFundingAvailable && genericFundingAvailable) {
      const selectedGrantIds = [
        ...new Set(grantIdsByDebitIndex.filter((grantId): grantId is string => Boolean(grantId))),
      ]
      const selectedEvidenceByGrantId =
        selectedGrantIds.length === candidateIds.length &&
        selectedGrantIds.every((grantId) => candidateIds.includes(grantId))
          ? initialEvidenceByGrantId
          : await getCreditGrantEligibilitySnapshotMap(tx, selectedGrantIds)
      const lockedEvidenceByGrantId = await lockAndVerifyCreditGrantBatchForSpend(
        tx,
        selectedGrantIds,
        selectedEvidenceByGrantId
      )
      let lockedSelectionIsSpendable = selectedGrantIds.every((grantId) =>
        creditGrantIsCurrentlySpendable(
          lockedEvidenceByGrantId.get(grantId),
          {
            studioId: input.studioId,
            clientId: input.clientId,
            locationId: input.locationId,
            locationScoped,
            now,
          },
          lockedEvidenceByGrantId
        )
      )

      // A booking committed while this one waited for the grant lock may
      // have used the same pass on the same day, or started its N days.
      const lockedLimitedGrantIds = oneClassADay
        ? selectedGrantIds.filter((grantId) => oneClassADay.tracker.limits(grantId))
        : []
      if (oneClassADay && lockedSelectionIsSpendable && lockedLimitedGrantIds.length > 0) {
        const lockedTracker = oneClassADay.tracker.withUsedDays(
          await loadUsedClassDays(
            tx,
            lockedLimitedGrantIds,
            debits.map((debit) => debit.ledger.bookingId)
          )
        )
        for (let index = 0; index < debits.length; index += 1) {
          const grantId = grantIdsByDebitIndex[index]
          if (!grantId) continue
          const day = classDayOfDebit(index)
          const block = lockedTracker.check(grantId, day)
          if (block) {
            lockedSelectionIsSpendable = false
            oneClassADayBlock = block
            break
          }
          lockedTracker.take(grantId, day)
        }
        if (!lockedSelectionIsSpendable && !input.oneClassADayReplanned) {
          // Nothing is written yet. Plan once more: it now sees the other
          // booking's day, so the client's other credits can pay instead.
          return decrementClientCredits(tx, { ...input, oneClassADayReplanned: true })
        }
      }

      if (lockedSelectionIsSpendable) {
        const debitCountByGrantId = new Map<string, number>()
        for (const grantId of grantIdsByDebitIndex) {
          if (!grantId) continue
          debitCountByGrantId.set(
            grantId,
            (debitCountByGrantId.get(grantId) || 0) + 1
          )
        }

        for (const grantId of [...selectedGrantIds].sort()) {
          const debitCount = debitCountByGrantId.get(grantId) || 0
          const grant = lockedEvidenceByGrantId.get(grantId)!
          const claimedGrant = await tx.clientCreditGrant.updateMany({
            where: {
              id: grantId,
              status: "ACTIVE",
              remainingCredits: { gte: debitCount },
              AND: [creditGrantPaymentEligibilityWhere()],
            },
            data: {
              remainingCredits: { decrement: debitCount },
              ...(grant.remainingCredits === debitCount ? { status: "USED" as const } : {}),
            },
          })
          if (claimedGrant.count !== 1) {
            throw new Error("A locked class-credit grant changed before batch debit")
          }
        }

        const fastBalanceAfter = await updateFastBalance(tx, {
          ...input,
          delta: -debits.length,
        })
        const balanceAfter = input.reconcileFastBalanceWithGrants
          ? await reconcileFastBalanceWithActiveGrants(tx, input)
          : fastBalanceAfter

        const planDebitCounts = new Map<string, number>()
        for (const [grantId, debitCount] of debitCountByGrantId) {
          const grant = lockedEvidenceByGrantId.get(grantId)
          if (
            grant?.clientBookingPlanId &&
            !isManualMembershipTopUpMetadata(grant.metadata)
          ) {
            planDebitCounts.set(
              grant.clientBookingPlanId,
              (planDebitCounts.get(grant.clientBookingPlanId) || 0) + debitCount
            )
          }
        }
        for (const [planId, debitCount] of [...planDebitCounts].sort(([a], [b]) =>
          a.localeCompare(b)
        )) {
          await tx.clientBookingPlan.update({
            where: { id: planId },
            data: { creditsUsedInInterval: { increment: debitCount } },
          })
        }

        await tx.clientCreditLedger.createMany({
          data: batchLedgerRows({
            studioId: input.studioId,
            clientId: input.clientId,
            locationId: input.locationId,
            debits,
            grantIdsByDebitIndex,
            grantsById: lockedEvidenceByGrantId,
            balanceAfter,
          }),
        })

        return { ok: true as const, balanceAfter }
      }
    }
  }

  if (exactGrantIds.length > 0) {
    return failed()
  }

  const grantHistoryBeforeTransitionLock = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
  })
  if (grantHistoryBeforeTransitionLock > 0) {
    return failed()
  }

  // A first grant can appear after candidate selection but before a legacy
  // cache debit. Share the transition lock with grant writers, then restart
  // selection so the new grant—not an untracked cache row—is decremented.
  await lockClientCreditGrantTransition(tx, { ...input, locationScoped })

  const grantHistory = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
  })
  if (grantHistory > 0) return decrementClientCredits(tx, input)

  if (locationScoped) {
    const locationId = input.locationId
    if (!locationId) return { ok: false as const, balanceAfter: 0 }
    const debit = await tx.clientLocationCreditBalance.updateMany({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
        credits: { gte: debits.length },
      },
      data: { credits: { decrement: debits.length } },
    })
    if (debit.count !== 1) return { ok: false as const, balanceAfter: 0 }
    const balance = await tx.clientLocationCreditBalance.findUniqueOrThrow({
      where: { clientId_locationId: { clientId: input.clientId, locationId } },
      select: { credits: true },
    })
    await tx.clientCreditLedger.createMany({
      data: batchLedgerRows({
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
        debits,
        grantIdsByDebitIndex: debits.map(() => null),
        grantsById: new Map(),
        balanceAfter: balance.credits,
      }),
    })
    return { ok: true as const, balanceAfter: balance.credits }
  }

  const debit = await tx.client.updateMany({
    where: {
      id: input.clientId,
      studioId: input.studioId,
      credits: { gte: debits.length },
    },
    data: { credits: { decrement: debits.length } },
  })
  if (debit.count !== 1) return { ok: false as const, balanceAfter: 0 }
  const client = await tx.client.findUniqueOrThrow({
    where: { id: input.clientId },
    select: { credits: true },
  })
  await tx.clientCreditLedger.createMany({
    data: batchLedgerRows({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      debits,
      grantIdsByDebitIndex: debits.map(() => null),
      grantsById: new Map(),
      balanceAfter: client.credits,
    }),
  })
  return { ok: true as const, balanceAfter: client.credits }
}

/**
 * For one place with the unlimited-pass rules on: the grant to try first when the client holds an
 * unlimited pass (by when each would really end, see orderForSpend), or null for the usual order.
 */
async function preferredGrantForBooking(
  tx: CreditSpendTx,
  candidateWhere: Prisma.ClientCreditGrantWhereInput,
  bookingId: string
) {
  const candidates = await tx.clientCreditGrant.findMany({
    where: candidateWhere,
    orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }],
    select: { id: true, expiresAt: true },
  })
  if (candidates.length < 2) return null
  const passes = await loadOneClassADayGrants(tx, candidates.map((candidate) => candidate.id))
  if (passes.size === 0) return null
  const day = (await loadClassDaysForBookings(tx, [bookingId])).get(bookingId)
  if (!day) return null
  const tracker = new OneClassADayTracker(passes, await loadUsedClassDays(tx, [...passes.keys()], [bookingId]))
  // A pass that can't pay for this day is left to the usual order, whose checks then say why.
  const usable = candidates.filter((candidate) => !tracker.check(candidate.id, day))
  return orderForSpend(usable, tracker, day)[0]?.id ?? null
}

export async function decrementClientCredit(
  tx: CreditSpendTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    ledger: CreditLedgerInput
    reconcileFastBalanceWithGrants?: boolean
    /** As for decrementClientCredits: one place per class day from a one-class-a-day pass. */
    enforceOneClassADay?: boolean
  },
  excludedGrantIds: string[] = []
): Promise<ClientCreditDebitResult> {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return { ok: false as const, balanceAfter: 0 }

  const candidateWhere: Prisma.ClientCreditGrantWhereInput = {
    ...activeGrantWhere({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      locationScoped,
    }),
    ...(excludedGrantIds.length > 0 ? { id: { notIn: excludedGrantIds } } : {}),
  }
  // With the unlimited-pass rules on, a pass bought with no end date is
  // tried as if it ended N days after its first class (see orderForSpend).
  const preferredGrantId =
    input.enforceOneClassADay && input.ledger.bookingId
      ? await preferredGrantForBooking(tx, candidateWhere, input.ledger.bookingId)
      : null
  const findGrant = (where: Prisma.ClientCreditGrantWhereInput) =>
    tx.clientCreditGrant.findFirst({
      where,
      orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }],
      select: {
        id: true,
        remainingCredits: true,
        clientBookingPlanId: true,
        paymentId: true,
        metadata: true,
      },
    })
  const grant =
    // Nested, never spread: candidateWhere's own AND holds the expiry and payment checks.
    (preferredGrantId ? await findGrant({ AND: [candidateWhere, { id: preferredGrantId }] }) : null) ??
    // No preference, or it was used up a moment ago: the usual order.
    (await findGrant(candidateWhere))

  if (grant) {
    // A one-class-a-day pass that already pays for this class day leaves the
    // place to the client's other credits. Asked before locking (so a used
    // pass is skipped without taking its locks) and again once locked.
    const bookingIdForDayRule = input.enforceOneClassADay ? input.ledger.bookingId || null : null
    const skipPassForDay = async (block: OneClassADayBlock) => {
      const result = await decrementClientCredit(tx, input, [...excludedGrantIds, grant.id])
      return result.ok || result.oneClassADay ? result : { ...result, oneClassADay: block }
    }
    const dayRule = bookingIdForDayRule
      ? await checkOneClassADayForBooking(tx, grant.id, bookingIdForDayRule)
      : null
    if (dayRule?.block) return skipPassForDay(dayRule.block)
    if (!(await lockAndVerifyCreditGrantEvidenceForSpend(tx, grant.id))) {
      // The eligibility query excludes in-progress refunds. Re-selecting lets
      // another valid/manual grant fund the booking if one exists.
      return decrementClientCredit(tx, input, [...excludedGrantIds, grant.id])
    }
    if (dayRule && bookingIdForDayRule) {
      // A booking that committed while this one waited for the lock.
      const lockedDayRule = await checkOneClassADayForBooking(tx, grant.id, bookingIdForDayRule)
      if (lockedDayRule?.block) return skipPassForDay(lockedDayRule.block)
    }
    const claimedGrant = await tx.clientCreditGrant.updateMany({
      where: {
        id: grant.id,
        status: "ACTIVE",
        remainingCredits: { gt: 0 },
        AND: [creditGrantPaymentEligibilityWhere()],
      },
      data: { remainingCredits: { decrement: 1 } },
    })

    // Another transaction may have consumed the selected grant while this one
    // was waiting. Retry selection so a credit can never be decremented below 0.
    if (claimedGrant.count !== 1) {
      return decrementClientCredit(tx, input, [...excludedGrantIds, grant.id])
    }

    const updatedGrant = await tx.clientCreditGrant.findUniqueOrThrow({
      where: { id: grant.id },
      select: { remainingCredits: true },
    })
    await markGrantStatusAfterUse(tx, grant.id, updatedGrant.remainingCredits)

    const fastBalanceAfter = await updateFastBalance(tx, { ...input, delta: -1 })
    const balanceAfter = input.reconcileFastBalanceWithGrants
      ? await reconcileFastBalanceWithActiveGrants(tx, input)
      : fastBalanceAfter

    if (
      grant.clientBookingPlanId &&
      !isManualMembershipTopUpMetadata(grant.metadata)
    ) {
      await tx.clientBookingPlan.update({
        where: { id: grant.clientBookingPlanId },
        data: { creditsUsedInInterval: { increment: 1 } },
      })
    }

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId || null,
        delta: -1,
        balanceAfter,
        reason: input.ledger.reason,
        source: input.ledger.source || null,
        bookingId: input.ledger.bookingId || null,
        paymentId: input.ledger.paymentId || null,
        clientBookingPlanId: input.ledger.clientBookingPlanId || grant.clientBookingPlanId || null,
        clientCreditGrantId: grant.id,
        metadata: input.ledger.metadata ?? undefined,
      },
    })

    return { ok: true as const, balanceAfter }
  }


  const grantHistoryBeforeTransitionLock = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
  })
  if (grantHistoryBeforeTransitionLock > 0) {
    return { ok: false as const, balanceAfter: 0 }
  }

  // Close the same first-grant/legacy-debit race as the batch path above.
  await lockClientCreditGrantTransition(tx, { ...input, locationScoped })

  const grantHistory = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
  })
  if (grantHistory > 0) return decrementClientCredit(tx, input, excludedGrantIds)

  if (locationScoped) {
    const locationId = input.locationId
    if (!locationId) return { ok: false as const, balanceAfter: 0 }
    const debit = await tx.clientLocationCreditBalance.updateMany({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
        credits: { gt: 0 },
      },
      data: { credits: { decrement: 1 } },
    })

    if (debit.count !== 1) return { ok: false as const, balanceAfter: 0 }

    const balance = await tx.clientLocationCreditBalance.findUniqueOrThrow({
      where: {
        clientId_locationId: {
          clientId: input.clientId,
          locationId,
        },
      },
      select: { credits: true },
    })

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        delta: -1,
        balanceAfter: balance.credits,
        reason: input.ledger.reason,
        source: input.ledger.source || null,
        bookingId: input.ledger.bookingId || null,
        paymentId: input.ledger.paymentId || null,
        clientBookingPlanId: input.ledger.clientBookingPlanId || null,
        metadata: input.ledger.metadata ?? undefined,
      },
    })

    return { ok: true as const, balanceAfter: balance.credits }
  }

  const debit = await tx.client.updateMany({
    where: {
      id: input.clientId,
      studioId: input.studioId,
      credits: { gt: 0 },
    },
    data: { credits: { decrement: 1 } },
  })

  if (debit.count !== 1) return { ok: false as const, balanceAfter: 0 }

  const client = await tx.client.findUniqueOrThrow({
    where: { id: input.clientId },
    select: { credits: true },
  })

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: -1,
      balanceAfter: client.credits,
      reason: input.ledger.reason,
      source: input.ledger.source || null,
      bookingId: input.ledger.bookingId || null,
      paymentId: input.ledger.paymentId || null,
      clientBookingPlanId: input.ledger.clientBookingPlanId || null,
      metadata: input.ledger.metadata ?? undefined,
    },
  })

  return { ok: true as const, balanceAfter: client.credits }
}

export async function decrementClientCreditGrant(
  tx: CreditSpendTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    grantId: string
    ledger: CreditLedgerInput
    reconcileFastBalanceWithGrants?: boolean
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return { ok: false as const, balanceAfter: 0 }

  const grant = await tx.clientCreditGrant.findFirst({
    where: {
      id: input.grantId,
      studioId: input.studioId,
      clientId: input.clientId,
      status: "ACTIVE",
      remainingCredits: { gt: 0 },
      AND: [creditGrantPaymentEligibilityWhere()],
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
    select: {
      id: true,
      remainingCredits: true,
      clientBookingPlanId: true,
      paymentId: true,
      metadata: true,
    },
  })

  if (!grant) return { ok: false as const, balanceAfter: await getClientCreditBalance(tx, input) }
  if (!(await lockAndVerifyCreditGrantEvidenceForSpend(tx, grant.id))) {
    return { ok: false as const, balanceAfter: await getClientCreditBalance(tx, input) }
  }

  const claimedGrant = await tx.clientCreditGrant.updateMany({
    where: {
      id: grant.id,
      status: "ACTIVE",
      remainingCredits: { gt: 0 },
      AND: [creditGrantPaymentEligibilityWhere()],
    },
    data: { remainingCredits: { decrement: 1 } },
  })
  if (claimedGrant.count !== 1) {
    return { ok: false as const, balanceAfter: await getClientCreditBalance(tx, input) }
  }

  const updatedGrant = await tx.clientCreditGrant.findUniqueOrThrow({
    where: { id: grant.id },
    select: { remainingCredits: true },
  })
  await markGrantStatusAfterUse(tx, grant.id, updatedGrant.remainingCredits)

  const fastBalanceAfter = await updateFastBalance(tx, { ...input, delta: -1 })
  const balanceAfter = input.reconcileFastBalanceWithGrants
    ? await reconcileFastBalanceWithActiveGrants(tx, input)
    : fastBalanceAfter

  if (
    grant.clientBookingPlanId &&
    !isManualMembershipTopUpMetadata(grant.metadata)
  ) {
    await tx.clientBookingPlan.update({
      where: { id: grant.clientBookingPlanId },
      data: { creditsUsedInInterval: { increment: 1 } },
    })
  }

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: -1,
      balanceAfter,
      reason: input.ledger.reason,
      source: input.ledger.source || null,
      bookingId: input.ledger.bookingId || null,
      paymentId: input.ledger.paymentId || null,
      clientBookingPlanId: input.ledger.clientBookingPlanId || grant.clientBookingPlanId || null,
      clientCreditGrantId: grant.id,
      metadata: input.ledger.metadata ?? undefined,
    },
  })

  return { ok: true as const, balanceAfter }
}

/**
 * Reverse the credit debit attached to a booking without minting a replacement
 * grant. Grant-backed debits are returned to the exact grant they came from,
 * retaining its location, plan, payment, and expiry. The canonical reversal
 * ledger reason makes the operation idempotent for each booking.
 */
export const OLD_BALANCE_CREDIT_RETURN_SOURCE = "old_balance_cancellation_return"

/**
 * The spend paths only debit the stored count (Client.credits or the
 * per-location balance row) while that scope has no credit records at all,
 * and those debits carry no grant, payment or membership plan. Such a debit
 * is therefore an old-balance credit and can be given back exactly.
 */
function isPlainOldBalanceDebit(
  studio: StudioCreditMode,
  debit: {
    paymentId: string | null
    clientBookingPlanId: string | null
    clientCreditGrantId: string | null
    locationId: string | null
  }
) {
  if (debit.clientCreditGrantId || debit.paymentId || debit.clientBookingPlanId) return false
  return !usesLocationScopedCredits(studio) || Boolean(debit.locationId)
}

/**
 * Give an old-balance credit back where it came from. While the scope still
 * has no credit records the stored count is the live balance, so add it back
 * there (the exact inverse of the spend). Once a first record exists, the
 * stored count has been turned into a "Legacy balance" record
 * (materializeLegacyBalanceBeforeFirstGrant), so give the credit back as the
 * same kind of record: one credit, no payment, no expiry, as it was.
 * The caller writes the single reversal ledger row that makes replays no-ops.
 */
async function returnOldBalanceDebit(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId: string | null
    bookingId: string
    source: string
    amount: number
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  // Same boundary lock as the spend path and the first-grant writer, so the
  // stored count cannot become a record half way through this return.
  await lockClientCreditGrantTransition(tx, { ...input, locationScoped })
  const grantHistory = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId } : {}),
    },
  })

  if (grantHistory === 0) {
    const balanceAfter = await updateFastBalance(tx, { ...input, delta: input.amount })
    return { grantId: null, balanceAfter }
  }

  const grant = await tx.clientCreditGrant.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: locationScoped ? input.locationId : null,
      kind: ClientCreditGrantKind.LEGACY,
      title: locationScoped ? "Legacy location credit balance" : "Legacy credit balance",
      totalCredits: input.amount,
      remainingCredits: input.amount,
      startsAt: new Date(),
      source: OLD_BALANCE_CREDIT_RETURN_SOURCE,
      metadata: {
        returnedOldBalanceCredit: true,
        originalBookingId: input.bookingId,
        cancellationSource: input.source,
      },
    },
    select: { id: true },
  })
  await updateFastBalance(tx, { ...input, delta: input.amount })
  const balanceAfter = await reconcileFastBalanceWithActiveGrants(tx, input)
  return { grantId: grant.id, balanceAfter }
}

export async function reverseClientCreditDebitForBooking(
  tx: BookingCreditReversalTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    bookingId: string
    source: string
    metadata?: Prisma.InputJsonValue | null
    now?: Date
  }
) {
  const debit = await tx.clientCreditLedger.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      bookingId: input.bookingId,
      delta: { lt: 0 },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      delta: true,
      reason: true,
      locationId: true,
      paymentId: true,
      clientBookingPlanId: true,
      clientCreditGrantId: true,
    },
  })

  if (!debit) {
    return {
      kind: "NO_DEBIT" as const,
      restoredAmount: 0,
      balanceAfter: null,
      grantId: null,
    }
  }

  // Serialise all reversal attempts for this booking before checking the
  // idempotency ledger marker. A second transaction observes the first marker
  // after it acquires this row lock.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientCreditLedger" WHERE id = ${debit.id} FOR UPDATE`
  )

  const existingReversal = await tx.clientCreditLedger.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      bookingId: input.bookingId,
      reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
    },
    select: {
      delta: true,
      balanceAfter: true,
      clientCreditGrantId: true,
      metadata: true,
    },
  })

  if (existingReversal) {
    if (existingReversal.delta === 0) {
      const metadata =
        existingReversal.metadata &&
        typeof existingReversal.metadata === "object" &&
        !Array.isArray(existingReversal.metadata)
          ? existingReversal.metadata
          : null
      const persistedReason = metadata?.creditNotRestoredReason
      const reason: CreditNotRestoredReason =
        persistedReason === "GRANT_EXPIRED" ||
        persistedReason === "GRANT_LINEAGE_UNPROVABLE" ||
        persistedReason === "PAYMENT_NOT_ELIGIBLE" ||
        persistedReason === "GRANT_REFUNDED_OR_VOID" ||
        persistedReason === "LEGACY_SCOPE_UNPROVABLE"
          ? persistedReason
          : "GRANT_REFUNDED_OR_VOID"
      return {
        kind: "NOT_RESTORED" as const,
        reason,
        alreadyRecorded: true,
        restoredAmount: 0,
        balanceAfter: existingReversal.balanceAfter,
        grantId: existingReversal.clientCreditGrantId,
      }
    }
    return {
      kind: "ALREADY_REVERSED" as const,
      restoredAmount: existingReversal.delta,
      balanceAfter: existingReversal.balanceAfter,
      grantId: existingReversal.clientCreditGrantId,
    }
  }

  const requestedRestoreAmount = Math.abs(debit.delta)
  let restoredAmount = requestedRestoreAmount
  let balanceAfter: number
  let grantId: string | null = null
  let clientBookingPlanId = debit.clientBookingPlanId
  let adjustsMembershipUsageCounter = true
  let locationId = debit.locationId
  let creditNotRestoredReason: CreditNotRestoredReason | null = null
  const now = input.now || new Date()

  if (debit.clientCreditGrantId) {
    const preLockEvidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(tx, [
      debit.clientCreditGrantId,
    ])
    const lockedPaymentIds = paymentIdsFromCreditGrantEvidence(
      preLockEvidenceByGrantId
    )
    for (const paymentId of lockedPaymentIds) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
      )
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${debit.clientCreditGrantId} FOR UPDATE`
    )

    const evidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(tx, [
      debit.clientCreditGrantId,
    ])
    const grant = evidenceByGrantId.get(debit.clientCreditGrantId)

    if (!grant) {
      throw new Error("The original credit grant for this booking no longer exists")
    }

    grantId = grant.id
    clientBookingPlanId = grant.clientBookingPlanId || clientBookingPlanId
    adjustsMembershipUsageCounter = !isManualMembershipTopUpMetadata(grant.metadata)
    locationId = grant.locationId

    creditNotRestoredReason = getCreditNotRestoredReason(
      {
        ...grant,
        lineageEligible:
          paymentIdsFromCreditGrantEvidence(evidenceByGrantId).every(
            (paymentId) => lockedPaymentIds.includes(paymentId)
          ) &&
          isCreditGrantEligibilitySnapshotEligible(grant, evidenceByGrantId),
      },
      now
    )
    if (creditNotRestoredReason) {
      // The grant or its purchase has already been unwound. Record that this
      // booking debit was considered, but never recreate invalid value.
      restoredAmount = 0
      balanceAfter = await getClientCreditBalance(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
      })
    } else {
      const availableRestoreCapacity = Math.max(0, grant.totalCredits - grant.remainingCredits)
      restoredAmount = Math.min(requestedRestoreAmount, availableRestoreCapacity)
      if (restoredAmount !== requestedRestoreAmount) {
        throw new Error("Reversing this booking debit would exceed the original credit grant")
      }

      const isPastExpiry = Boolean(grant.expiresAt && grant.expiresAt <= now)
      const restoredStatus =
        grant.status === "ACTIVE" || grant.status === "USED"
          ? isPastExpiry
            ? "EXPIRED"
            : "ACTIVE"
          : grant.status

      await tx.clientCreditGrant.update({
        where: { id: grant.id },
        data: {
          remainingCredits: { increment: restoredAmount },
          status: restoredStatus,
        },
      })

      // Lock the cached balance, then reconcile it against usable grants. This
      // avoids making an already-expired restored credit appear spendable.
      await updateFastBalance(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
        delta: restoredAmount,
      })
      balanceAfter = await reconcileFastBalanceWithActiveGrants(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
      })
    }
  } else if (isPlainOldBalanceDebit(input.studio, debit)) {
    const returned = await returnOldBalanceDebit(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId,
      bookingId: input.bookingId,
      source: input.source,
      amount: requestedRestoreAmount,
    })
    grantId = returned.grantId
    balanceAfter = returned.balanceAfter
  } else {
    // A debit row without clientCreditGrantId that also names a payment or a
    // membership plan came from older purchase code: it may belong to an
    // ended/refunded membership. Record a zero-delta idempotency marker and
    // require staff review; never mint replacement value for it.
    restoredAmount = 0
    creditNotRestoredReason = "LEGACY_SCOPE_UNPROVABLE"
    balanceAfter = await getClientCreditBalance(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId,
    })
  }

  if (clientBookingPlanId && restoredAmount > 0 && adjustsMembershipUsageCounter) {
    await tx.clientBookingPlan.updateMany({
      where: {
        id: clientBookingPlanId,
        creditsUsedInInterval: { gte: restoredAmount },
      },
      data: { creditsUsedInInterval: { decrement: restoredAmount } },
    })
  }

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId,
      delta: restoredAmount,
      balanceAfter,
      reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
      source: input.source,
      bookingId: input.bookingId,
      paymentId: debit.paymentId,
      clientBookingPlanId,
      clientCreditGrantId: grantId,
      metadata: {
        reversalOfLedgerId: debit.id,
        originalReason: debit.reason,
        ...(creditNotRestoredReason ? { creditNotRestoredReason } : {}),
        ...(input.metadata ? { context: input.metadata } : {}),
      },
    },
  })

  if (creditNotRestoredReason) {
    return {
      kind: "NOT_RESTORED" as const,
      reason: creditNotRestoredReason,
      alreadyRecorded: false,
      restoredAmount: 0,
      balanceAfter,
      grantId,
    }
  }

  return {
    kind: "REVERSED" as const,
    restoredAmount,
    balanceAfter,
    grantId,
  }
}

export async function incrementClientCredit(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    amount?: number
    ledger: CreditLedgerInput
    grant?: CreditGrantInput | null
    reconcileFastBalanceWithGrants?: boolean
  }
) {
  return grantClientCredits(tx, {
    ...input,
    amount: input.amount ?? 1,
    grant: input.grant || {
      kind: ClientCreditGrantKind.MANUAL,
      title: input.ledger.reason,
    },
  })
}

export async function hasRestorableCreditForUntrackedBooking(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    classStartTime: Date
    bookingCreatedAt: Date
  }
) {
  // There is no safe way to infer the grant consumed by an old booking merely
  // because a later active grant exists. That heuristic created detached,
  // non-expiring cancellation credits (including Debra's). Only an exact debit
  // ledger can currently prove lineage, so untracked bookings fail closed and
  // are left for explicit staff reconciliation.
  void tx
  void input
  return false
}

/**
 * Revoke only the unused portion of grants bought by a payment that Stripe has
 * fully refunded. Existing bookings and historical debit rows remain intact;
 * this prevents the refunded purchase from funding any additional bookings.
 *
 * The payment-refund service holds the Payment row lock before calling this.
 * Grant rows are locked in a stable order so a concurrent booking cannot spend
 * the same credit while it is being revoked. Replays are idempotent because a
 * revoked grant is no longer ACTIVE.
 */
export async function revokeUnusedCreditsForFullyRefundedPayment(
  tx: RefundedPaymentCreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    paymentId: string
    source?: string | null
  }
) {
  // The caller already holds the Payment row lock. Lock every exact grant next
  // (not just spendable grants), then linked plans below, preserving the global
  // Payment -> Grant -> Plan order.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "studioId" = ${input.studioId} AND "paymentId" = ${input.paymentId} ORDER BY id FOR UPDATE`
  )

  const grants = await tx.clientCreditGrant.findMany({
    where: {
      studioId: input.studioId,
      paymentId: input.paymentId,
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      kind: true,
      status: true,
      clientId: true,
      locationId: true,
      remainingCredits: true,
      startsAt: true,
      clientBookingPlanId: true,
    },
  })

  let revokedCredits = 0
  let revokedGrants = 0
  const linkedPlanStarts = new Map<string, Date>()

  for (const grant of grants) {
    if (
      grant.clientBookingPlanId &&
      (grant.kind === ClientCreditGrantKind.MEMBERSHIP ||
        grant.kind === ClientCreditGrantKind.PACK)
    ) {
      const previousStart = linkedPlanStarts.get(grant.clientBookingPlanId)
      if (!previousStart || grant.startsAt > previousStart) {
        linkedPlanStarts.set(grant.clientBookingPlanId, grant.startsAt)
      }
    }

    if (grant.status === "VOID") continue

    const unusedActiveCredits =
      grant.status === "ACTIVE" ? Math.max(0, grant.remainingCredits) : 0
    if (grant.status === "REFUNDED" && grant.remainingCredits === 0) continue

    const revoked = await tx.clientCreditGrant.updateMany({
      where: {
        id: grant.id,
        status: grant.status,
        remainingCredits: grant.remainingCredits,
      },
      data: {
        status: "REFUNDED",
        remainingCredits: 0,
      },
    })
    if (revoked.count !== 1) continue

    revokedGrants += 1
    if (unusedActiveCredits > 0) {
      revokedCredits += unusedActiveCredits
      await updateFastBalance(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: grant.clientId,
        locationId: grant.locationId,
        delta: -unusedActiveCredits,
      })
    }
    const balanceAfter = await reconcileFastBalanceWithActiveGrants(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: grant.clientId,
      locationId: grant.locationId,
    })

    if (unusedActiveCredits === 0) continue

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: grant.clientId,
        locationId: grant.locationId,
        delta: -unusedActiveCredits,
        balanceAfter,
        reason: PAYMENT_FULL_REFUND_CREDIT_REVOCATION_REASON,
        source: input.source || "stripe_refund",
        paymentId: input.paymentId,
        clientBookingPlanId: grant.clientBookingPlanId,
        clientCreditGrantId: grant.id,
        metadata: {
          revokedGrantId: grant.id,
          refundedPaymentId: input.paymentId,
        },
      },
    })
  }

  const reconciledAt = new Date()
  for (const [planId, refundedCycleStart] of [...linkedPlanStarts.entries()].sort(
    ([left], [right]) => left.localeCompare(right)
  )) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${planId} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findFirst({
      where: {
        id: planId,
        studioId: input.studioId,
        kind: { in: ["MEMBERSHIP", "PACK"] },
      },
      select: {
        id: true,
        kind: true,
        status: true,
        autoRenew: true,
        nextChargeAt: true,
        cancelledAt: true,
        stripeSubscriptionId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        metadata: true,
      },
    })
    if (!plan) continue

    const expectedGrantKind =
      plan.kind === "MEMBERSHIP"
        ? ClientCreditGrantKind.MEMBERSHIP
        : ClientCreditGrantKind.PACK
    const laterPaidGrant = await tx.clientCreditGrant.findFirst({
      where: {
        studioId: input.studioId,
        clientBookingPlanId: plan.id,
        kind: expectedGrantKind,
        status: { notIn: ["REFUNDED", "VOID"] },
        paymentId: { not: input.paymentId },
        startsAt: { gte: refundedCycleStart },
        payment: {
          is: {
            status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
          },
        },
      },
      select: { id: true },
    })
    if (laterPaidGrant) continue
    const planMetadata =
      plan.metadata && typeof plan.metadata === "object" && !Array.isArray(plan.metadata)
        ? plan.metadata
        : {}
    const existingRevocation = planMetadata.fullRefundEntitlementRevoked
    const existingRevocationRecord =
      existingRevocation &&
      typeof existingRevocation === "object" &&
      !Array.isArray(existingRevocation)
        ? existingRevocation
        : null
    const existingMarkerPaymentId =
      typeof existingRevocationRecord?.paymentId === "string" &&
      existingRevocationRecord.paymentId.trim()
        ? existingRevocationRecord.paymentId
        : null
    const existingMarkerProviderIdentityMatches = Boolean(
      existingMarkerPaymentId &&
      existingRevocationRecord?.stripeSubscriptionId === plan.stripeSubscriptionId &&
      existingRevocationRecord?.stripeProcessor === plan.stripeProcessor &&
      existingRevocationRecord?.stripeAccountScopeId === plan.stripeConnectedAccountId
    )
    const existingMarkerOwnerGrant = existingMarkerProviderIdentityMatches
      ? await tx.clientCreditGrant.findFirst({
          where: {
            studioId: input.studioId,
            clientBookingPlanId: plan.id,
            paymentId: existingMarkerPaymentId!,
            kind: expectedGrantKind,
            payment: { is: { status: "REFUNDED" } },
          },
          select: { id: true },
        })
      : null
    const existingMarkerMatchesProviderIdentity = Boolean(existingMarkerOwnerGrant)
    if (
      plan.status === "cancelled" &&
      plan.autoRenew === false &&
      plan.nextChargeAt === null &&
      existingMarkerMatchesProviderIdentity
    ) {
      continue
    }

    const existingProviderCancellation =
      existingMarkerMatchesProviderIdentity &&
      existingRevocationRecord?.providerSubscriptionCancellation &&
      typeof existingRevocationRecord.providerSubscriptionCancellation === "object" &&
      !Array.isArray(existingRevocationRecord.providerSubscriptionCancellation)
        ? existingRevocationRecord.providerSubscriptionCancellation
        : null
    const durableRevocationMarker = existingMarkerMatchesProviderIdentity
      ? existingRevocationRecord
      : {
          paymentId: input.paymentId,
          revokedAt: reconciledAt.toISOString(),
          stripeSubscriptionId: plan.stripeSubscriptionId,
          stripeProcessor: plan.stripeProcessor,
          stripeAccountScopeId: plan.stripeConnectedAccountId,
          providerSubscriptionCancellation:
            existingProviderCancellation ||
            (plan.stripeSubscriptionId
              ? {
                  status: "PENDING",
                  attemptCount: 0,
                  queuedAt: reconciledAt.toISOString(),
                }
              : {
                  status: "NOT_REQUIRED",
                  attemptCount: 0,
                  completedAt: reconciledAt.toISOString(),
                }),
        }

    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        status: "cancelled",
        autoRenew: false,
        nextChargeAt: null,
        cancelledAt: plan.cancelledAt || reconciledAt,
        metadata: {
          ...planMetadata,
          // One plan can have grants from more than one fully refunded
          // payment. The first valid pinned marker remains authoritative so
          // its owning payment keeps responsibility for provider cleanup;
          // later payment replays may stop the plan but must not steal that
          // retry state or make reconciliation oscillate.
          fullRefundEntitlementRevoked: durableRevocationMarker,
        },
      },
    })
  }

  return { revokedCredits, revokedGrants }
}

export async function expireClientCreditGrants(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    now?: Date
    clientId?: string | null
  }
) {
  const now = input.now || new Date()
  const grants = await tx.clientCreditGrant.findMany({
    where: {
      studioId: input.studioId,
      ...(input.clientId ? { clientId: input.clientId } : {}),
      status: "ACTIVE",
      remainingCredits: { gt: 0 },
      expiresAt: { lte: now },
    },
    select: {
      id: true,
      clientId: true,
      locationId: true,
      remainingCredits: true,
      clientBookingPlanId: true,
    },
  })

  for (const grant of grants) {
    await tx.clientCreditGrant.update({
      where: { id: grant.id },
      data: {
        status: "EXPIRED",
        remainingCredits: 0,
      },
    })

    const balanceAfter = await updateFastBalance(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: grant.clientId,
      locationId: grant.locationId,
      delta: -grant.remainingCredits,
    })

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: grant.clientId,
        locationId: grant.locationId,
        delta: -grant.remainingCredits,
        balanceAfter,
        reason: "credit_expiry",
        source: "system",
        clientBookingPlanId: grant.clientBookingPlanId,
        clientCreditGrantId: grant.id,
      },
    })
  }

  return { expired: grants.length }
}

/**
 * Expire one grant's remaining credits now, the same way as above: an unlimited pass whose days
 * (counted from its first class) are over. Only the grant's status and balance change, never its
 * end date, which payment settlement re-checks. Returns how many credits expired (0 if none left).
 */
export async function expireClientCreditGrantNow(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    grantId: string
    metadata?: Prisma.InputJsonValue
  }
) {
  const grant = await tx.clientCreditGrant.findFirst({
    where: { id: input.grantId, studioId: input.studioId, status: "ACTIVE", remainingCredits: { gt: 0 } },
    select: { id: true, clientId: true, locationId: true, remainingCredits: true, clientBookingPlanId: true },
  })
  if (!grant) return { expired: 0 }
  const claimed = await tx.clientCreditGrant.updateMany({
    where: { id: grant.id, status: "ACTIVE", remainingCredits: grant.remainingCredits },
    data: { status: "EXPIRED", remainingCredits: 0 },
  })
  if (claimed.count !== 1) return { expired: 0 }

  const balanceAfter = await updateFastBalance(tx, {
    studio: input.studio,
    studioId: input.studioId,
    clientId: grant.clientId,
    locationId: grant.locationId,
    delta: -grant.remainingCredits,
  })

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: grant.clientId,
      locationId: grant.locationId,
      delta: -grant.remainingCredits,
      balanceAfter,
      reason: "credit_expiry",
      source: "system",
      clientBookingPlanId: grant.clientBookingPlanId,
      clientCreditGrantId: grant.id,
      metadata: input.metadata ?? undefined,
    },
  })

  return { expired: grant.remainingCredits }
}

export async function findAutoRenewPackPlanForCreditBalance(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const candidates = await tx.clientBookingPlan.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "PACK",
      // A legacy Stripe refill keeps the plan in billing while its durable
      // cycle claim is in flight. A retry may re-enter that exact claim; the
      // deterministic Stripe idempotency key and Payment identity prevent a
      // second charge or grant after a worker crash.
      status: { in: ["active", "billing"] },
      autoRenew: true,
      ...(usesLocationScopedCredits(input.studio) ? { locationId: input.locationId || null } : {}),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 2,
    select: { id: true },
  })
  // Historical or concurrent duplicate auto-renew plans must fail closed. An
  // arbitrary findFirst here could charge the wrong provider account or price.
  return candidates.length === 1 ? candidates[0] : null
}

/**
 * Every balance that could pay for one booking right now, in the order the automatic rule spends
 * them (soonest ending first, balances with no end date last). Uses exactly the spending rules, so
 * the booking page never offers a balance that decrementClientCredits would refuse.
 */
export async function listSpendableClientCreditGrants(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return []
  const now = new Date()
  const grants = await tx.clientCreditGrant.findMany({
    where: activeGrantWhere({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      locationScoped,
      now,
    }),
    orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      title: true,
      remainingCredits: true,
      expiresAt: true,
      locationId: true,
      clientBookingPlanId: true,
    },
  })
  if (grants.length === 0) return []
  const evidenceByGrantId = await getCreditGrantEligibilitySnapshotMap(
    tx,
    grants.map((grant) => grant.id)
  )
  return grants.filter((grant) =>
    creditGrantIsCurrentlySpendable(
      evidenceByGrantId.get(grant.id),
      {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        locationScoped,
        now,
      },
      evidenceByGrantId
    )
  )
}
