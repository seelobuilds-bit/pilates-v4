import { ClientCreditGrantKind, Prisma } from "@prisma/client"

type CreditTx = Pick<
  Prisma.TransactionClient,
  | "client"
  | "clientLocationCreditBalance"
  | "clientCreditLedger"
  | "clientBookingPlan"
  | "clientCreditGrant"
  | "payment"
>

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
export const PAYMENT_FULL_REFUND_CREDIT_REVOCATION_REASON =
  "payment_full_refund_credit_revocation"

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
  }
}

export type CreditNotRestoredReason =
  | "GRANT_REFUNDED_OR_VOID"
  | "GRANT_EXPIRED"
  | "PAYMENT_NOT_ELIGIBLE"
  | "LEGACY_SCOPE_UNPROVABLE"

export function getCreditNotRestoredReason(input: {
  status: string
  payment?: { status: string } | null
  expiresAt?: Date | null
} | null, now = new Date()): CreditNotRestoredReason | null {
  // Older debit rows can predate exact grant attribution and remain restorable
  // through their original cached balance. Exact grants must still be valid,
  // and payment-backed grants must come from a settled, non-refunded purchase.
  if (!input) return null
  if (input.status === "REFUNDED" || input.status === "VOID") {
    return "GRANT_REFUNDED_OR_VOID"
  }
  if (
    input.payment &&
    input.payment.status !== "SUCCEEDED" &&
    input.payment.status !== "PARTIALLY_REFUNDED"
  ) {
    return input.payment.status === "REFUNDED"
      ? "GRANT_REFUNDED_OR_VOID"
      : "PAYMENT_NOT_ELIGIBLE"
  }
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
    ...(input.locationScoped ? { locationId: input.locationId || null } : {}),
  }
}

async function excludeIneligibleCreditPayments(
  tx: CreditTx,
  where: Prisma.ClientCreditGrantWhereInput
): Promise<Prisma.ClientCreditGrantWhereInput> {
  // One relation query covers every payment represented by the candidate grant
  // set. This keeps owner client lists batched and avoids one refund query per
  // client, location, or grant.
  const payments = await tx.payment.findMany({
    where: { creditGrants: { some: where } },
    select: {
      id: true,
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
    },
  })
  const ineligiblePaymentIds = payments
    .filter((payment) => !isCreditPaymentSnapshotEligible(payment))
    .map((payment) => payment.id)

  if (ineligiblePaymentIds.length === 0) return where
  return {
    AND: [where, { paymentId: { notIn: ineligiblePaymentIds } }],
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
    excludeIneligibleCreditPayments(tx, balanceWhere),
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

  const eligibleBalanceWhere = await excludeIneligibleCreditPayments(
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
  tx: CreditTx,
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
  const activeEligibility = await excludeIneligibleCreditPayments(tx, activeGrantBalanceWhere({
    studioId: input.studioId,
    clientId: { in: clientIds },
    now,
  }))

  if (locationScoped) {
    const [grantHistoryRows, activeGrantRows, cachedBalances] = await Promise.all([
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
    const locationNames = new Map(
      cachedBalances.map((row) => [
        creditLocationKey(row.clientId, row.locationId),
        row.location.name,
      ])
    )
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

    for (const cached of cachedBalances) {
      const key = creditLocationKey(cached.clientId, cached.locationId)
      const credits = grantHistory.has(key)
        ? activeCredits.get(key) || 0
        : Math.max(0, cached.credits)
      if (credits <= 0) continue
      clientLocations(cached.clientId).set(cached.locationId, {
        locationId: cached.locationId,
        locationName: cached.location.name,
        credits,
      })
    }

    for (const active of activeGrantRows) {
      if (!active.locationId) continue
      const credits = Math.max(0, active._sum.remainingCredits || 0)
      if (credits <= 0) continue
      const key = creditLocationKey(active.clientId, active.locationId)
      clientLocations(active.clientId).set(active.locationId, {
        locationId: active.locationId,
        locationName: locationNames.get(key) || "Location",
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

export async function getClientCreditSummary(
  tx: CreditTx,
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

export async function decrementClientCredit(
  tx: CreditSpendTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    ledger: CreditLedgerInput
    reconcileFastBalanceWithGrants?: boolean
  },
  excludedGrantIds: string[] = []
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return { ok: false as const, balanceAfter: 0 }

  const grant = await tx.clientCreditGrant.findFirst({
    where: {
      ...activeGrantWhere({
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        locationScoped,
      }),
      ...(excludedGrantIds.length > 0 ? { id: { notIn: excludedGrantIds } } : {}),
    },
    orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }],
    select: {
      id: true,
      remainingCredits: true,
      clientBookingPlanId: true,
      paymentId: true,
    },
  })

  if (grant) {
    if (!(await lockAndVerifyCreditPaymentForSpend(tx, grant.paymentId))) {
      // The eligibility query excludes in-progress refunds. Re-selecting lets
      // another valid/manual grant fund the booking if one exists.
      return decrementClientCredit(tx, input, [...excludedGrantIds, grant.id])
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

    if (grant.clientBookingPlanId) {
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

  const grantHistory = await tx.clientCreditGrant.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
  })
  if (grantHistory > 0) return { ok: false as const, balanceAfter: 0 }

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
    },
  })

  if (!grant) return { ok: false as const, balanceAfter: await getClientCreditBalance(tx, input) }
  if (!(await lockAndVerifyCreditPaymentForSpend(tx, grant.paymentId))) {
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

  const balanceAfter = await updateFastBalance(tx, { ...input, delta: -1 })

  if (grant.clientBookingPlanId) {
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
  let locationId = debit.locationId
  let creditNotRestoredReason: CreditNotRestoredReason | null = null
  const now = input.now || new Date()

  if (debit.clientCreditGrantId) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${debit.clientCreditGrantId} FOR UPDATE`
    )

    const grant = await tx.clientCreditGrant.findUnique({
      where: { id: debit.clientCreditGrantId },
      select: {
        id: true,
        status: true,
        totalCredits: true,
        remainingCredits: true,
        expiresAt: true,
        locationId: true,
        clientBookingPlanId: true,
        payment: {
          select: { status: true },
        },
      },
    })

    if (!grant) {
      throw new Error("The original credit grant for this booking no longer exists")
    }

    grantId = grant.id
    clientBookingPlanId = grant.clientBookingPlanId || clientBookingPlanId
    locationId = grant.locationId

    creditNotRestoredReason = getCreditNotRestoredReason(grant, now)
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
  } else {
    // Older debit rows predate exact grant attribution. The raw cache remains
    // authoritative only while this client/location has no grant history. Once
    // grant-backed authority applies, materialize the proven debit reversal as
    // a payment-independent LEGACY grant so profile and booking cannot disagree.
    const locationScoped = usesLocationScopedCredits(input.studio)
    if (locationScoped && !locationId) {
      restoredAmount = 0
      creditNotRestoredReason = "LEGACY_SCOPE_UNPROVABLE"
      balanceAfter = 0
    } else {
      // Lock the fast-balance authority row before deciding whether this scope
      // has transitioned to grants. Grant writers insert their new grant before
      // touching this row. If one is concurrently waiting here, migrating the
      // complete cached balance below preserves all legacy value; that writer's
      // later increment/reconciliation then composes with the migrated grant.
      const cachedBalance = locationScoped
        ? (
            await tx.clientLocationCreditBalance.upsert({
              where: {
                clientId_locationId: {
                  clientId: input.clientId,
                  locationId: locationId!,
                },
              },
              create: {
                studioId: input.studioId,
                clientId: input.clientId,
                locationId: locationId!,
                credits: 0,
              },
              update: { credits: { increment: 0 } },
              select: { credits: true },
            })
          ).credits
        : (
            await tx.client.update({
              where: { id: input.clientId },
              data: { credits: { increment: 0 } },
              select: { credits: true },
            })
          ).credits
      const grantHistoryWhere: Prisma.ClientCreditGrantWhereInput = {
        studioId: input.studioId,
        clientId: input.clientId,
        ...(locationScoped ? { locationId } : {}),
      }
      const grantHistory = await tx.clientCreditGrant.count({
        where: grantHistoryWhere,
      })
      const migratedLegacyCredits = grantHistory === 0
        ? Math.max(0, cachedBalance)
        : 0
      const materializedCredits = restoredAmount + migratedLegacyCredits
      const materializeLegacyRestore = async () => {
        const restoredGrant = await tx.clientCreditGrant.create({
          data: {
            studioId: input.studioId,
            clientId: input.clientId,
            locationId,
            paymentId: null,
            // A transition grant may include unrelated cached legacy value, so
            // retain the exact plan on the reversal ledger rather than making
            // every migrated credit mutate one membership's usage counter.
            clientBookingPlanId: migratedLegacyCredits > 0 ? null : clientBookingPlanId,
            kind: ClientCreditGrantKind.LEGACY,
            title: "Restored legacy booking credit",
            totalCredits: materializedCredits,
            remainingCredits: materializedCredits,
            startsAt: now,
            expiresAt: null,
            source: input.source,
            metadata: {
              legacyDebitRestoration: true,
              reversalOfLedgerId: debit.id,
              originalBookingId: input.bookingId,
              originalDebitReason: debit.reason,
              ...(migratedLegacyCredits > 0 ? { migratedLegacyCredits } : {}),
              ...(debit.paymentId ? { originalDebitPaymentId: debit.paymentId } : {}),
            },
          },
          select: { id: true },
        })
        grantId = restoredGrant.id
      }
      await materializeLegacyRestore()
      balanceAfter = await reconcileFastBalanceWithActiveGrants(tx, {
        studio: input.studio,
        studioId: input.studioId,
        clientId: input.clientId,
        locationId,
      })
    }
  }

  if (clientBookingPlanId && restoredAmount > 0) {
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
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return false

  const grant = await tx.clientCreditGrant.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      status: "ACTIVE",
      startsAt: { lte: input.classStartTime },
      AND: [
        {
          OR: [
            { expiresAt: null },
            { expiresAt: { gt: input.classStartTime } },
          ],
        },
        creditGrantPaymentEligibilityWhere(),
      ],
      createdAt: { gt: input.bookingCreatedAt },
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
    select: { id: true },
  })

  return Boolean(grant)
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

export async function findAutoRenewPackPlanForCreditBalance(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
  }
) {
  return tx.clientBookingPlan.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: { in: ["PACK", "package"] },
      status: "active",
      autoRenew: true,
      ...(usesLocationScopedCredits(input.studio) ? { locationId: input.locationId || null } : {}),
    },
    select: { id: true },
  })
}
