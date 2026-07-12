import { ClientCreditGrantKind, Prisma } from "@prisma/client"

type CreditTx = Pick<
  Prisma.TransactionClient,
  "client" | "clientLocationCreditBalance" | "clientCreditLedger" | "clientBookingPlan" | "clientCreditGrant"
>

type BookingCreditReversalTx = CreditTx & Pick<Prisma.TransactionClient, "$queryRaw">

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
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    ...(input.locationScoped ? { locationId: input.locationId || null } : {}),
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

  const [grantHistory, activeCredits] = await Promise.all([
    tx.clientCreditGrant.count({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        ...(locationScoped ? { locationId: input.locationId || null } : {}),
      },
    }),
    tx.clientCreditGrant.aggregate({
      where: activeGrantWhere({
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        locationScoped,
      }),
      _sum: { remainingCredits: true },
    }),
  ])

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

  const activeCredits = await tx.clientCreditGrant.aggregate({
    where: activeGrantWhere({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      locationScoped,
    }),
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

export async function getClientCreditSummary(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
  }
) {
  if (usesLocationScopedCredits(input.studio)) {
    const grantHistory = await tx.clientCreditGrant.count({
      where: { studioId: input.studioId, clientId: input.clientId },
    })

    if (grantHistory > 0) {
      const grantRows = await tx.clientCreditGrant.groupBy({
        by: ["locationId"],
        where: activeGrantWhere({
          studioId: input.studioId,
          clientId: input.clientId,
          locationScoped: false,
        }),
        _sum: { remainingCredits: true },
      })
      const locationIds = grantRows.map((row) => row.locationId).filter((id): id is string => Boolean(id))
      const locations = await tx.clientLocationCreditBalance.findMany({
        where: {
          studioId: input.studioId,
          clientId: input.clientId,
          locationId: { in: locationIds },
        },
        select: { locationId: true, location: { select: { id: true, name: true } } },
      })
      const locationNameById = new Map(locations.map((row) => [row.locationId, row.location.name]))
      const balances = grantRows
        .filter((row) => row.locationId)
        .map((row) => ({
          locationId: row.locationId!,
          locationName: locationNameById.get(row.locationId!) || "Location",
          credits: row._sum.remainingCredits || 0,
        }))
        .filter((row) => row.credits > 0)

      return {
        locationScoped: true,
        total: balances.reduce((sum, balance) => sum + balance.credits, 0),
        balances,
      }
    }

    const balances = await tx.clientLocationCreditBalance.findMany({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
      },
      orderBy: { createdAt: "asc" },
      select: {
        locationId: true,
        credits: true,
        location: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    })

    return {
      locationScoped: true,
      total: balances.reduce((sum, balance) => sum + balance.credits, 0),
      balances: balances.map((balance) => ({
        locationId: balance.locationId,
        locationName: balance.location.name,
        credits: balance.credits,
      })),
    }
  }

  const grantBalance = await getGrantBackedBalance(tx, input)
  if (grantBalance.hasGrantHistory) {
    return {
      locationScoped: false,
      total: grantBalance.total,
      balances: [],
    }
  }

  const client = await tx.client.findFirst({
    where: { id: input.clientId, studioId: input.studioId },
    select: { credits: true },
  })

  return {
    locationScoped: false,
    total: client?.credits || 0,
    balances: [],
  }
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

export async function decrementClientCredit(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    ledger: CreditLedgerInput
    reconcileFastBalanceWithGrants?: boolean
  }
) {
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return { ok: false as const, balanceAfter: 0 }

  const grant = await tx.clientCreditGrant.findFirst({
    where: activeGrantWhere({
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      locationScoped,
    }),
    orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }],
    select: {
      id: true,
      remainingCredits: true,
      clientBookingPlanId: true,
    },
  })

  if (grant) {
    const claimedGrant = await tx.clientCreditGrant.updateMany({
      where: {
        id: grant.id,
        status: "ACTIVE",
        remainingCredits: { gt: 0 },
      },
      data: { remainingCredits: { decrement: 1 } },
    })

    // Another transaction may have consumed the selected grant while this one
    // was waiting. Retry selection so a credit can never be decremented below 0.
    if (claimedGrant.count !== 1) {
      return decrementClientCredit(tx, input)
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
  tx: CreditTx,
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
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
    select: {
      id: true,
      remainingCredits: true,
      clientBookingPlanId: true,
    },
  })

  if (!grant) return { ok: false as const, balanceAfter: await getClientCreditBalance(tx, input) }

  const claimedGrant = await tx.clientCreditGrant.updateMany({
    where: {
      id: grant.id,
      status: "ACTIVE",
      remainingCredits: { gt: 0 },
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
    },
  })

  if (existingReversal) {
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
      },
    })

    if (!grant) {
      throw new Error("The original credit grant for this booking no longer exists")
    }

    const availableRestoreCapacity = Math.max(0, grant.totalCredits - grant.remainingCredits)
    restoredAmount = Math.min(requestedRestoreAmount, availableRestoreCapacity)
    if (restoredAmount !== requestedRestoreAmount) {
      throw new Error("Reversing this booking debit would exceed the original credit grant")
    }

    const now = input.now || new Date()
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

    grantId = grant.id
    clientBookingPlanId = grant.clientBookingPlanId || clientBookingPlanId
    locationId = grant.locationId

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
  } else {
    // Older debit rows predate grant attribution. Reverse those against the
    // original balance/location and keep them grant-free rather than inventing
    // a new grant with different commercial terms.
    balanceAfter = await updateFastBalance(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId,
      delta: restoredAmount,
    })
  }

  if (clientBookingPlanId) {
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
        ...(input.metadata ? { context: input.metadata } : {}),
      },
    },
  })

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
      OR: [{ expiresAt: null }, { expiresAt: { gt: input.classStartTime } }],
      createdAt: { gt: input.bookingCreatedAt },
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
    select: { id: true },
  })

  return Boolean(grant)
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
