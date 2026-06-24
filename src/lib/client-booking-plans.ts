import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { getStripe } from "@/lib/stripe"
import { resolveAccountScopedStripeCustomerId } from "@/lib/stripe-customer-logic"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { expireClientCreditGrants, getClientCreditBalance, grantClientCredits } from "@/lib/location-scoped-credits"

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
        if (!existingGrant) {
          await grantClientCredits(tx, {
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
        }
        await tx.clientBookingPlan.update({
          where: { id: plan.id },
          data: {
            status: "active",
            currentIntervalStart: intervalStart,
            currentIntervalEnd: intervalEnd,
            nextChargeAt: intervalEnd,
            creditsUsedInInterval: 0,
            lastRenewedAt: now,
            lastBillingAttemptAt: now,
            failedBillingAt: null,
            billingFailureMessage: null,
          },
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
