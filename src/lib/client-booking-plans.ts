import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resyncMembershipExpiringAutomationJobsForClient, scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { getStripe } from "@/lib/stripe"
import { resolveAccountScopedStripeCustomerId } from "@/lib/stripe-customer-logic"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { decrementClientCreditGrant, expireClientCreditGrants, getClientCreditBalance, grantClientCredits, usesLocationScopedCredits } from "@/lib/location-scoped-credits"

type MembershipBookingTx = Pick<
  Prisma.TransactionClient,
  "booking" | "clientBookingPlan" | "clientCreditGrant" | "clientCreditLedger" | "clientLocationCreditBalance" | "client"
>

type BillingInterval = "week" | "month"

type UpsertPackPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  creditsPerRenewal: number
  pricePerCycle: number
  currency: string
  stripePaymentMethodId: string
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  locationId?: string | null
  expiresAfterDays?: number | null
}

type UpsertRecurringPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  pricePerCycle: number
  currency: string
  stripePaymentMethodId?: string | null
  stripeConnectedAccountId?: string | null
  stripeCustomerId?: string | null
  nextChargeAt: Date | null
  locationId?: string | null
  title: string
  description: string
  billingInterval: BillingInterval
  billingIntervalCount: number
  creditsPerInterval: number
  currentIntervalStart: Date
  currentIntervalEnd: Date
}

function parseDisabledBillingStudios() {
  const configured = process.env.INTERNAL_REBILLING_DISABLED_STUDIOS
  const source = configured === undefined ? "reformed" : configured
  return new Set(
    source
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  )
}

function resolveInternalRebillingAccess(studio: { id: string; subdomain?: string | null }) {
  if (process.env.INTERNAL_REBILLING_ENABLED !== "true") {
    return { ok: false as const, reason: "internal_rebilling_disabled" as const }
  }

  const disabledStudios = parseDisabledBillingStudios()
  if (disabledStudios.has(studio.id.toLowerCase()) || (studio.subdomain && disabledStudios.has(studio.subdomain.toLowerCase()))) {
    return { ok: false as const, reason: "studio_rebilling_disabled" as const }
  }

  return { ok: true as const }
}

function addBillingInterval(start: Date, interval: string | null | undefined, count: number | null | undefined) {
  const next = new Date(start)
  const intervalCount = Number.isFinite(Number(count)) && Number(count) > 0 ? Math.round(Number(count)) : 1
  if (interval === "month") {
    next.setMonth(next.getMonth() + intervalCount)
    return next
  }
  next.setDate(next.getDate() + intervalCount * 7)
  return next
}

function addDays(start: Date, days: number | null | undefined) {
  if (!days || !Number.isFinite(days) || days <= 0) return null
  const next = new Date(start)
  next.setDate(next.getDate() + Math.round(days))
  return next
}

function resolveNextMembershipInterval(plan: {
  nextChargeAt: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
}) {
  if (!plan.nextChargeAt || !plan.billingInterval || !plan.billingIntervalCount) return null
  const intervalStart = plan.nextChargeAt
  return {
    intervalStart,
    intervalEnd: addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount),
  }
}

type FutureMembershipReservation = {
  planId: string
  planTitle: string
  intervalStart: Date
  intervalEnd: Date
  creditsPerInterval: number
  reservedCredits: number
  remainingFutureCredits: number
}

async function countFutureMembershipReservations(
  tx: Pick<Prisma.TransactionClient, "clientCreditLedger">,
  input: {
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd?: Date | null
  }
) {
  return tx.clientCreditLedger.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      booking: {
        status: { not: "CANCELLED" },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
  })
}

export async function resolveFutureMembershipBookingReservation(
  tx: Pick<Prisma.TransactionClient, "clientBookingPlan" | "clientCreditLedger">,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    classStartTime: Date
    now?: Date
  }
): Promise<FutureMembershipReservation | null> {
  const now = input.now || new Date()
  const locationScoped = usesLocationScopedCredits(input.studio)
  if (locationScoped && !input.locationId) return null

  const plans = await tx.clientBookingPlan.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
      status: "active",
      autoRenew: true,
      creditsPerInterval: { gt: 0 },
      nextChargeAt: { gt: now },
      ...(locationScoped ? { locationId: input.locationId || null } : {}),
    },
    orderBy: { nextChargeAt: "asc" },
    select: {
      id: true,
      title: true,
      creditsPerInterval: true,
      nextChargeAt: true,
      billingInterval: true,
      billingIntervalCount: true,
    },
  })

  for (const plan of plans) {
    const interval = resolveNextMembershipInterval(plan)
    if (!interval || !plan.creditsPerInterval) continue
    if (input.classStartTime < interval.intervalStart || input.classStartTime >= interval.intervalEnd) continue

    const reservedCredits = await countFutureMembershipReservations(tx, {
      studioId: input.studioId,
      clientId: input.clientId,
      planId: plan.id,
      intervalStart: interval.intervalStart,
      intervalEnd: interval.intervalEnd,
    })
    const remainingFutureCredits = plan.creditsPerInterval - reservedCredits
    if (remainingFutureCredits <= 0) continue

    return {
      planId: plan.id,
      planTitle: plan.title,
      intervalStart: interval.intervalStart,
      intervalEnd: interval.intervalEnd,
      creditsPerInterval: plan.creditsPerInterval,
      reservedCredits,
      remainingFutureCredits,
    }
  }

  return null
}

export async function createFutureMembershipBookingReservation(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    bookingId: string
    reservation: FutureMembershipReservation
    source: string
  }
) {
  const reservedCredits = await countFutureMembershipReservations(tx, {
    studioId: input.studioId,
    clientId: input.clientId,
    planId: input.reservation.planId,
    intervalStart: input.reservation.intervalStart,
    intervalEnd: input.reservation.intervalEnd,
  })
  if (reservedCredits >= input.reservation.creditsPerInterval) {
    throw new Error("No future membership credits available")
  }

  const balanceAfter = await getClientCreditBalance(tx, {
    studio: input.studio,
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: input.locationId,
  })

  await tx.clientCreditLedger.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId || null,
      delta: 0,
      balanceAfter,
      reason: "membership_future_booking",
      source: input.source,
      bookingId: input.bookingId,
      clientBookingPlanId: input.reservation.planId,
      metadata: {
        kind: "future_membership_booking",
        planTitle: input.reservation.planTitle,
        intervalStart: input.reservation.intervalStart.toISOString(),
        intervalEnd: input.reservation.intervalEnd.toISOString(),
        reservedAt: new Date().toISOString(),
      },
    },
  })
}

async function settleFutureMembershipReservations(
  tx: MembershipBookingTx,
  input: {
    studio: { locationScopedCreditsEnabled?: boolean | null }
    studioId: string
    clientId: string
    locationId?: string | null
    planId: string
    grantId: string
    paymentId: string
    intervalStart: Date
    intervalEnd: Date
  }
) {
  const reservationRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { not: null },
      booking: {
        status: { not: "CANCELLED" },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            lt: input.intervalEnd,
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const bookingIds = Array.from(new Set(reservationRows.map((row) => row.bookingId).filter((id): id is string => Boolean(id))))
  let settled = 0

  for (const bookingId of bookingIds) {
    const alreadySettled = await tx.clientCreditLedger.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        clientBookingPlanId: input.planId,
        bookingId,
        reason: "membership_future_booking_settled",
      },
      select: { id: true },
    })
    if (alreadySettled) continue

    const debit = await decrementClientCreditGrant(tx, {
      studio: input.studio,
      studioId: input.studioId,
      clientId: input.clientId,
      locationId: input.locationId,
      grantId: input.grantId,
      ledger: {
        reason: "membership_future_booking_settled",
        source: "membership_rebill",
        bookingId,
        paymentId: input.paymentId,
        clientBookingPlanId: input.planId,
        metadata: {
          originalReservation: true,
          intervalStart: input.intervalStart.toISOString(),
          intervalEnd: input.intervalEnd.toISOString(),
        },
      },
    })
    if (!debit.ok) {
      throw new Error("Unable to settle future membership booking reservation")
    }
    settled += 1
  }

  return settled
}

async function cancelFutureMembershipReservationBookings(
  tx: Pick<Prisma.TransactionClient, "booking" | "clientCreditLedger">,
  input: {
    studioId: string
    clientId: string
    planId: string
    intervalStart: Date
    intervalEnd?: Date | null
    reason: string
  }
) {
  const reservationRows = await tx.clientCreditLedger.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      bookingId: { not: null },
      booking: {
        status: { in: ["PENDING", "CONFIRMED"] },
        classSession: {
          startTime: {
            gte: input.intervalStart,
            ...(input.intervalEnd ? { lt: input.intervalEnd } : {}),
          },
        },
      },
    },
    select: { bookingId: true },
  })
  const bookingIds = Array.from(new Set(reservationRows.map((row) => row.bookingId).filter((id): id is string => Boolean(id))))
  if (bookingIds.length === 0) return []

  const cancelledAt = new Date()
  const cancellationReason = `Membership renewal did not complete; future membership booking released. ${input.reason}`
  await tx.booking.updateMany({
    where: {
      id: { in: bookingIds },
      studioId: input.studioId,
      clientId: input.clientId,
      status: { in: ["PENDING", "CONFIRMED"] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt,
      cancellationReason,
    },
  })

  for (const bookingId of bookingIds) {
    await tx.clientCreditLedger.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        delta: 0,
        balanceAfter: 0,
        reason: "membership_future_booking_voided",
        source: "membership_rebill",
        bookingId,
        clientBookingPlanId: input.planId,
        metadata: {
          intervalStart: input.intervalStart.toISOString(),
          intervalEnd: input.intervalEnd?.toISOString() || null,
          reason: input.reason,
        },
      },
    })
  }

  return bookingIds
}

function scheduleCancelledReservationJobs(bookingIds: string[]) {
  for (const bookingId of bookingIds) {
    void scheduleAutomationJobsForBookingCancelled(bookingId).catch((automationError) => {
      console.error("[BOOKING] Failed to schedule future membership cancellation automations:", automationError)
    })
  }
}

export function getMembershipIntervalEnd(args: {
  start: Date
  billingInterval: BillingInterval | string | null
  billingIntervalCount: number | null
}) {
  return addBillingInterval(args.start, args.billingInterval || "week", args.billingIntervalCount || 1)
}

export async function upsertClientPackAutoRenewPlan(input: UpsertPackPlanInput) {
  const existing = await db.clientBookingPlan.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "PACK",
      ...(input.locationId ? { locationId: input.locationId } : {}),
    },
    select: { id: true },
  })

  const payload = {
    status: "active",
    title: `${input.creditsPerRenewal} Class Pack`,
    description: `Adds ${input.creditsPerRenewal} credits whenever the pack is refilled.`,
    autoRenew: true,
    creditsPerRenewal: input.creditsPerRenewal,
    creditsPerInterval: null,
    creditsUsedInInterval: 0,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    nextChargeAt: null,
    stripePaymentMethodId: input.stripePaymentMethodId,
    stripeConnectedAccountId: input.stripeConnectedAccountId || null,
    stripeCustomerId: input.stripeCustomerId || null,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    metadata: input.expiresAfterDays ? { expiresAfterDays: input.expiresAfterDays } : undefined,
    lastRenewedAt: new Date(),
    cancelledAt: null,
  }

  const plan = existing
    ? await db.clientBookingPlan.update({ where: { id: existing.id }, data: payload })
    : await db.clientBookingPlan.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          kind: "PACK",
          ...payload,
        },
      })

  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
  return plan
}

export async function upsertClientRecurringBookingPlan(input: UpsertRecurringPlanInput) {
  const payload = {
    status: "active",
    title: input.title,
    description: input.description,
    autoRenew: true,
    creditsPerRenewal: null,
    creditsPerInterval: input.creditsPerInterval,
    creditsUsedInInterval: 0,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    billingInterval: input.billingInterval,
    billingIntervalCount: input.billingIntervalCount,
    currentIntervalStart: input.currentIntervalStart,
    currentIntervalEnd: input.currentIntervalEnd,
    nextChargeAt: input.nextChargeAt,
    stripeSubscriptionId: null,
    stripePaymentMethodId: input.stripePaymentMethodId || null,
    stripeConnectedAccountId: input.stripeConnectedAccountId || null,
    stripeCustomerId: input.stripeCustomerId || null,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    lastRenewedAt: new Date(),
    cancelledAt: null,
  }

  const existing = await db.clientBookingPlan.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "MEMBERSHIP",
      title: input.title,
      locationId: input.locationId || null,
      status: { in: ["active", "pending_payment", "ending"] },
    },
    select: { id: true },
  })

  const plan = existing
    ? await db.clientBookingPlan.update({ where: { id: existing.id }, data: payload })
    : await db.clientBookingPlan.create({
        data: {
          studioId: input.studioId,
          clientId: input.clientId,
          kind: "MEMBERSHIP",
          startDate: input.currentIntervalStart,
          ...payload,
        },
      })

  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
  return plan
}

async function resolveBillingCustomer(plan: {
  clientId: string
  stripeCustomerId: string | null
  stripeConnectedAccountId: string | null
  studio: { stripeAccountId: string | null }
  client: { stripeCustomerId: string | null }
}) {
  if (!plan.stripeConnectedAccountId) return null
  if (plan.stripeCustomerId) return plan.stripeCustomerId

  const mappedCustomer = await db.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: plan.clientId,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
      },
    },
    select: { stripeCustomerId: true },
  })

  return resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId: plan.client.stripeCustomerId,
    connectedAccountId: plan.stripeConnectedAccountId,
    legacyStudioStripeAccountId: plan.studio.stripeAccountId,
  })
}

export async function triggerClientPackAutoRenew(planId: string) {
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: planId,
      kind: "PACK",
      status: "active",
      autoRenew: true,
    },
    include: {
      client: {
        select: {
          id: true,
          credits: true,
          stripeCustomerId: true,
        },
      },
      studio: {
        select: {
          id: true,
          subdomain: true,
          stripeAccountId: true,
          stripeChargesEnabled: true,
          locationScopedCreditsEnabled: true,
        },
      },
    },
  })

  if (!plan) return { renewed: false, reason: "plan_missing" as const }
  const rebillingAccess = resolveInternalRebillingAccess(plan.studio)
  if (!rebillingAccess.ok) return { renewed: false, reason: rebillingAccess.reason }

  const currentCredits = await getClientCreditBalance(db, {
    studio: plan.studio,
    studioId: plan.studioId,
    clientId: plan.clientId,
    locationId: plan.locationId,
  })
  if (currentCredits > 0) return { renewed: false, reason: "credits_remaining" as const }
  const connectedAccountId = plan.stripeConnectedAccountId || plan.studio.stripeAccountId
  if (!connectedAccountId || !plan.studio.stripeChargesEnabled) return { renewed: false, reason: "stripe_unavailable" as const }

  const stripeCustomerId = await resolveBillingCustomer({
    clientId: plan.clientId,
    stripeCustomerId: plan.stripeCustomerId,
    stripeConnectedAccountId: connectedAccountId,
    studio: plan.studio,
    client: plan.client,
  })

  if (!stripeCustomerId || !plan.stripePaymentMethodId || !plan.pricePerCycle || !plan.creditsPerRenewal) {
    return { renewed: false, reason: "payment_details_missing" as const }
  }

  const creditsPerRenewal = plan.creditsPerRenewal
  const stripe = getStripe()
  const currency = normalizeCurrencyCode(plan.currency)
  const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)

  const payment = await db.payment.create({
    data: {
      amount: amountMinor,
      currency,
      status: "PENDING",
      description: `${plan.title} auto-renew`,
      stripeConnectedAccountId: connectedAccountId,
      studioId: plan.studioId,
      clientId: plan.clientId,
    },
  })

  try {
    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        payment_method: plan.stripePaymentMethodId,
        confirm: true,
        off_session: true,
        metadata: {
          type: "class_pack_auto_renew",
          clientId: plan.clientId,
          studioId: plan.studioId,
          bookingPlanId: plan.id,
          creditsPurchased: String(creditsPerRenewal),
        },
      },
      { stripeAccount: connectedAccountId }
    )

    if (paymentIntent.status !== "succeeded") {
      await db.payment.update({
        where: { id: payment.id },
        data: {
          status: "FAILED",
          stripePaymentIntentId: paymentIntent.id,
          failureMessage: `Auto-renew requires action (${paymentIntent.status})`,
        },
      })
      return { renewed: false, reason: "requires_action" as const }
    }

    const expiresAfterDays =
      plan.metadata && typeof plan.metadata === "object" && !Array.isArray(plan.metadata) && "expiresAfterDays" in plan.metadata
        ? Number((plan.metadata as { expiresAfterDays?: unknown }).expiresAfterDays)
        : null
    const now = new Date()

    await db.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: paymentIntent.id,
          stripeChargeId: typeof paymentIntent.latest_charge === "string" ? paymentIntent.latest_charge : null,
          stripeConnectedAccountId: connectedAccountId,
        },
      })
      await grantClientCredits(tx, {
        studio: plan.studio,
        studioId: plan.studioId,
        clientId: plan.clientId,
        locationId: plan.locationId,
        amount: creditsPerRenewal,
        ledger: {
          reason: "pack_auto_renew",
          source: "stripe",
          paymentId: payment.id,
          clientBookingPlanId: plan.id,
        },
        grant: {
          kind: ClientCreditGrantKind.PACK,
          title: plan.title,
          startsAt: now,
          expiresAt: addDays(now, expiresAfterDays),
          amountPaid: plan.pricePerCycle,
          currency,
        },
      })
      await tx.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          lastRenewedAt: now,
          cancelledAt: null,
          status: "active",
        },
      })
    })

    return { renewed: true, reason: "succeeded" as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Auto-renew failed"
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "FAILED",
        failureMessage: message,
      },
    })
    return { renewed: false, reason: "failed" as const, message }
  }
}

export async function processDueClientMembershipRebilling(limit = 50) {
  const now = new Date()
  const staleBillingCutoff = new Date(now.getTime() - 30 * 60 * 1000)
  const plans = await db.clientBookingPlan.findMany({
    where: {
      kind: "MEMBERSHIP",
      autoRenew: true,
      nextChargeAt: { lte: now },
      OR: [
        { status: "active" },
        {
          status: "billing",
          OR: [
            { lastBillingAttemptAt: null },
            { lastBillingAttemptAt: { lt: staleBillingCutoff } },
          ],
        },
      ],
    },
    include: {
      client: { select: { stripeCustomerId: true } },
      studio: { select: { id: true, subdomain: true, stripeAccountId: true, stripeChargesEnabled: true, locationScopedCreditsEnabled: true } },
    },
    orderBy: { nextChargeAt: "asc" },
    take: Math.max(1, Math.min(200, limit)),
  })

  let charged = 0
  let failed = 0
  let skipped = 0
  let claimed = 0
  let disabled = 0

  for (const plan of plans) {
    const rebillingAccess = resolveInternalRebillingAccess(plan.studio)
    if (!rebillingAccess.ok) {
      skipped += 1
      disabled += 1
      continue
    }

    const claim = await db.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        kind: "MEMBERSHIP",
        autoRenew: true,
        nextChargeAt: { lte: now },
        OR: [
          { status: "active" },
          {
            status: "billing",
            OR: [
              { lastBillingAttemptAt: null },
              { lastBillingAttemptAt: { lt: staleBillingCutoff } },
            ],
          },
        ],
      },
      data: {
        status: "billing",
        lastBillingAttemptAt: now,
        billingFailureMessage: null,
      },
    })

    if (claim.count !== 1) {
      skipped += 1
      continue
    }
    claimed += 1

    const plannedInterval = plan.nextChargeAt
      ? {
          intervalStart: plan.nextChargeAt,
          intervalEnd:
            plan.billingInterval && plan.billingIntervalCount
              ? addBillingInterval(plan.nextChargeAt, plan.billingInterval, plan.billingIntervalCount)
              : null,
        }
      : null

    if (
      !plan.pricePerCycle ||
      !plan.creditsPerInterval ||
      !plan.stripePaymentMethodId ||
      !plan.stripeConnectedAccountId ||
      !plan.billingInterval ||
      !plan.billingIntervalCount
    ) {
      skipped += 1
      await db.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          status: "pending_payment",
          failedBillingAt: now,
          billingFailureMessage: "Membership billing details are incomplete.",
        },
      })
      if (plannedInterval) {
        const cancelled = await db.$transaction((tx) =>
          cancelFutureMembershipReservationBookings(tx, {
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            intervalStart: plannedInterval.intervalStart,
            intervalEnd: plannedInterval.intervalEnd,
            reason: "Membership billing details are incomplete.",
          })
        )
        scheduleCancelledReservationJobs(cancelled)
      }
      continue
    }

    const stripeCustomerId = await resolveBillingCustomer({
      clientId: plan.clientId,
      stripeCustomerId: plan.stripeCustomerId,
      stripeConnectedAccountId: plan.stripeConnectedAccountId,
      studio: plan.studio,
      client: plan.client,
    })

    if (!stripeCustomerId || !plan.studio.stripeChargesEnabled) {
      skipped += 1
      await db.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          status: "pending_payment",
          failedBillingAt: now,
          billingFailureMessage: "Stripe customer or connected account is unavailable.",
        },
      })
      if (plannedInterval) {
        const cancelled = await db.$transaction((tx) =>
          cancelFutureMembershipReservationBookings(tx, {
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            intervalStart: plannedInterval.intervalStart,
            intervalEnd: plannedInterval.intervalEnd,
            reason: "Stripe customer or connected account is unavailable.",
          })
        )
        scheduleCancelledReservationJobs(cancelled)
      }
      continue
    }

    const currency = normalizeCurrencyCode(plan.currency)
    const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
    const intervalStart = plan.nextChargeAt || now
    const intervalEnd = addBillingInterval(intervalStart, plan.billingInterval, plan.billingIntervalCount)
    const paymentId = `membership_rebill_${plan.id}_${intervalStart.getTime()}`
    const stripeIdempotencyKey = `membership-rebill:${plan.id}:${intervalStart.getTime()}`
    const payment = await db.payment.upsert({
      where: { id: paymentId },
      update: {
        amount: amountMinor,
        currency,
        description: `${plan.title} membership renewal`,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
      },
      create: {
        id: paymentId,
        amount: amountMinor,
        currency,
        status: "PENDING",
        description: `${plan.title} membership renewal`,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
        studioId: plan.studioId,
        clientId: plan.clientId,
      },
    })

    try {
      const stripe = getStripe()
      const paymentIntent = payment.stripePaymentIntentId
        ? await stripe.paymentIntents.retrieve(payment.stripePaymentIntentId, {}, { stripeAccount: plan.stripeConnectedAccountId })
        : await stripe.paymentIntents.create(
            {
              amount: amountMinor,
              currency,
              customer: stripeCustomerId,
              payment_method: plan.stripePaymentMethodId,
              confirm: true,
              off_session: true,
              metadata: {
                type: "class_credit_membership_rebill",
                clientId: plan.clientId,
                studioId: plan.studioId,
                bookingPlanId: plan.id,
                creditsGranted: String(plan.creditsPerInterval),
                intervalStart: intervalStart.toISOString(),
                intervalEnd: intervalEnd.toISOString(),
              },
            },
            {
              stripeAccount: plan.stripeConnectedAccountId,
              idempotencyKey: stripeIdempotencyKey,
            }
          )

      await db.payment.update({
        where: { id: payment.id },
        data: {
          stripePaymentIntentId: paymentIntent.id,
          stripeConnectedAccountId: plan.stripeConnectedAccountId,
          ...(paymentIntent.status === "processing" ? { status: "PROCESSING" as const } : {}),
        },
      })

      if (paymentIntent.status === "processing") {
        await db.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "billing",
            lastBillingAttemptAt: now,
            billingFailureMessage: "Membership renewal payment is still processing.",
          },
        })
        continue
      }

      if (paymentIntent.status !== "succeeded") {
        failed += 1
        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: "FAILED",
            failureMessage: `Membership renewal requires action (${paymentIntent.status})`,
          },
        })
        await db.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "pending_payment",
            lastBillingAttemptAt: now,
            failedBillingAt: now,
            billingFailureMessage: `Renewal requires action (${paymentIntent.status})`,
          },
        })
        const cancelled = await db.$transaction((tx) =>
          cancelFutureMembershipReservationBookings(tx, {
            studioId: plan.studioId,
            clientId: plan.clientId,
            planId: plan.id,
            intervalStart,
            intervalEnd,
            reason: `Renewal requires action (${paymentIntent.status}).`,
          })
        )
        scheduleCancelledReservationJobs(cancelled)
        continue
      }

      await db.$transaction(async (tx) => {
        await expireClientCreditGrants(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          now,
        })
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "SUCCEEDED",
            stripePaymentIntentId: paymentIntent.id,
            stripeChargeId: typeof paymentIntent.latest_charge === "string" ? paymentIntent.latest_charge : null,
            stripeConnectedAccountId: plan.stripeConnectedAccountId,
          },
        })
        const existingGrant = await tx.clientCreditGrant.findFirst({
          where: {
            clientBookingPlanId: plan.id,
            kind: ClientCreditGrantKind.MEMBERSHIP,
            startsAt: intervalStart,
          },
          select: { id: true },
        })
        let membershipGrantId = existingGrant?.id || null
        if (!membershipGrantId) {
          const grant = await grantClientCredits(tx, {
            studio: plan.studio,
            studioId: plan.studioId,
            clientId: plan.clientId,
            locationId: plan.locationId,
            amount: plan.creditsPerInterval!,
            ledger: {
              reason: "membership_renewal",
              source: "stripe",
              paymentId: payment.id,
              clientBookingPlanId: plan.id,
            },
            grant: {
              kind: ClientCreditGrantKind.MEMBERSHIP,
              title: plan.title,
              startsAt: intervalStart,
              expiresAt: intervalEnd,
              amountPaid: plan.pricePerCycle,
              currency,
            },
          })
          membershipGrantId = grant.grantId
        }
        if (!membershipGrantId) {
          throw new Error("Membership renewal grant was not created")
        }

        const settledFutureBookings = await settleFutureMembershipReservations(tx, {
          studio: plan.studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          locationId: plan.locationId,
          planId: plan.id,
          grantId: membershipGrantId,
          paymentId: payment.id,
          intervalStart,
          intervalEnd,
        })

        const basePlanUpdate = {
          status: "active",
          currentIntervalStart: intervalStart,
          currentIntervalEnd: intervalEnd,
          nextChargeAt: intervalEnd,
          creditsUsedInInterval: settledFutureBookings,
          lastRenewedAt: now,
          lastBillingAttemptAt: now,
          failedBillingAt: null,
          billingFailureMessage: null,
        }
        await tx.clientBookingPlan.update({
          where: { id: plan.id },
          data: basePlanUpdate,
        })
      })
      charged += 1
    } catch (error) {
      failed += 1
      const message = error instanceof Error ? error.message : "Membership renewal failed"
      await db.payment.update({
        where: { id: payment.id },
        data: { status: "FAILED", failureMessage: message },
      })
      await db.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          status: "pending_payment",
          lastBillingAttemptAt: now,
          failedBillingAt: now,
          billingFailureMessage: message,
        },
      })
      const cancelled = await db.$transaction((tx) =>
        cancelFutureMembershipReservationBookings(tx, {
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: plan.id,
          intervalStart,
          intervalEnd,
          reason: message,
        })
      )
      scheduleCancelledReservationJobs(cancelled)
    }
  }

  return { processed: plans.length, claimed, charged, failed, skipped, disabled }
}

export async function cancelClientBookingPlan(input: {
  planId: string
  clientId: string
  studioId: string
}) {
  const bookingPlan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      clientId: input.clientId,
      studioId: input.studioId,
    },
  })

  if (!bookingPlan) {
    return { ok: false as const, code: "not_found" as const }
  }

  if (bookingPlan.status === "cancelled") {
    return {
      ok: true as const,
      alreadyCancelled: true as const,
      accessUntil: bookingPlan.currentIntervalEnd || bookingPlan.nextChargeAt,
      message: "This plan is already cancelled.",
    }
  }

  if (!bookingPlan.autoRenew) {
    return {
      ok: true as const,
      alreadyCancelled: true as const,
      accessUntil: bookingPlan.currentIntervalEnd || bookingPlan.nextChargeAt,
      message:
        bookingPlan.kind === "PACK"
          ? "This class pack does not auto-renew."
          : "This membership is not set to rebill.",
    }
  }

  const accessUntil = bookingPlan.currentIntervalEnd || bookingPlan.nextChargeAt
  await db.clientBookingPlan.update({
    where: { id: bookingPlan.id },
    data: {
      status: bookingPlan.kind === "MEMBERSHIP" ? "ending" : "cancelled",
      autoRenew: false,
      cancelledAt: new Date(),
      nextChargeAt: accessUntil,
    },
  })

  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)

  return {
    ok: true as const,
    alreadyCancelled: false as const,
    accessUntil,
    message:
      bookingPlan.kind === "PACK"
        ? "Class pack auto-renew has been cancelled. Remaining unexpired credits stay on the account."
        : "Membership rebilling has been cancelled. Current period credits remain usable until the period ends.",
  }
}
