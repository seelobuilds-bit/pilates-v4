import { Prisma } from "@prisma/client"

type CreditTx = Pick<
  Prisma.TransactionClient,
  "client" | "clientLocationCreditBalance" | "clientCreditLedger" | "clientBookingPlan"
>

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

export function usesLocationScopedCredits(studio: StudioCreditMode | null | undefined) {
  return studio?.locationScopedCreditsEnabled === true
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

export async function decrementClientCredit(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    ledger: CreditLedgerInput
  }
) {
  if (usesLocationScopedCredits(input.studio)) {
    if (!input.locationId) return { ok: false as const, balanceAfter: 0 }

    const debit = await tx.clientLocationCreditBalance.updateMany({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        credits: { gt: 0 },
      },
      data: { credits: { decrement: 1 } },
    })

    if (debit.count !== 1) return { ok: false as const, balanceAfter: 0 }

    const balance = await tx.clientLocationCreditBalance.findUniqueOrThrow({
      where: {
        clientId_locationId: {
          clientId: input.clientId,
          locationId: input.locationId,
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

export async function incrementClientCredit(
  tx: CreditTx,
  input: {
    studio: StudioCreditMode
    studioId: string
    clientId: string
    locationId?: string | null
    amount?: number
    ledger: CreditLedgerInput
  }
) {
  const amount = Math.max(0, Math.trunc(input.amount ?? 1))
  if (amount <= 0) return { balanceAfter: await getClientCreditBalance(tx, input) }

  if (usesLocationScopedCredits(input.studio)) {
    if (!input.locationId) throw new Error("Location is required for location-scoped credits")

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
        credits: amount,
      },
      update: {
        credits: { increment: amount },
      },
      select: { credits: true },
    })

    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        delta: amount,
        balanceAfter: balance.credits,
        reason: input.ledger.reason,
        source: input.ledger.source || null,
        bookingId: input.ledger.bookingId || null,
        paymentId: input.ledger.paymentId || null,
        clientBookingPlanId: input.ledger.clientBookingPlanId || null,
        metadata: input.ledger.metadata ?? undefined,
      },
    })

    return { balanceAfter: balance.credits }
  }

  const client = await tx.client.update({
    where: { id: input.clientId },
    data: { credits: { increment: amount } },
    select: { credits: true },
  })

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: amount,
      balanceAfter: client.credits,
      reason: input.ledger.reason,
      source: input.ledger.source || null,
      bookingId: input.ledger.bookingId || null,
      paymentId: input.ledger.paymentId || null,
      clientBookingPlanId: input.ledger.clientBookingPlanId || null,
      metadata: input.ledger.metadata ?? undefined,
    },
  })

  return { balanceAfter: client.credits }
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
      kind: "PACK",
      status: "active",
      autoRenew: true,
      ...(usesLocationScopedCredits(input.studio) ? { locationId: input.locationId || null } : {}),
    },
    select: { id: true },
  })
}
