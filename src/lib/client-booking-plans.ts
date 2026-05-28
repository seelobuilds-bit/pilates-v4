import { db } from "@/lib/db"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { calculatePlatformFee, getStripe } from "@/lib/stripe"
import { resolveAccountScopedStripeCustomerId } from "@/lib/stripe-customer-logic"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { getClientCreditBalance, incrementClientCredit } from "@/lib/location-scoped-credits"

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
  locationId?: string | null
}

type UpsertRecurringPlanInput = {
  studioId: string
  clientId: string
  classTypeName: string
  teacherName: string
  locationName: string
  pricePerCycle: number
  currency: string
  stripeSubscriptionId: string
  stripeConnectedAccountId?: string | null
  nextChargeAt: Date | null
  locationId?: string | null
  title: string
  description: string
}

export async function upsertClientPackAutoRenewPlan(input: UpsertPackPlanInput) {
  const existing = await db.clientBookingPlan.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "PACK",
    },
    select: { id: true },
  })

  const payload = {
    status: "active",
    title: `${input.creditsPerRenewal} Class Pack`,
    description: `Books this class now, then adds ${input.creditsPerRenewal} credits whenever your last credit is used.`,
    autoRenew: true,
    creditsPerRenewal: input.creditsPerRenewal,
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    nextChargeAt: null,
    stripePaymentMethodId: input.stripePaymentMethodId,
    stripeConnectedAccountId: input.stripeConnectedAccountId || null,
    locationId: input.locationId || null,
    classTypeName: input.classTypeName,
    teacherName: input.teacherName,
    locationName: input.locationName,
    lastRenewedAt: new Date(),
    cancelledAt: null,
  }

  if (existing) {
    const plan = await db.clientBookingPlan.update({
      where: { id: existing.id },
      data: payload,
    })
    await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
    return plan
  }

  const plan = await db.clientBookingPlan.create({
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
    pricePerCycle: input.pricePerCycle,
    currency: input.currency,
    nextChargeAt: input.nextChargeAt,
    stripeSubscriptionId: input.stripeSubscriptionId,
    stripePaymentMethodId: null,
    stripeConnectedAccountId: input.stripeConnectedAccountId || null,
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
      stripeSubscriptionId: input.stripeSubscriptionId,
    },
    select: { id: true },
  })

  if (existing) {
    const plan = await db.clientBookingPlan.update({
      where: { id: existing.id },
      data: payload,
    })
    await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
    return plan
  }

  const plan = await db.clientBookingPlan.create({
    data: {
      studioId: input.studioId,
      clientId: input.clientId,
      kind: "RECURRING",
      ...payload,
    },
  })
  await resyncMembershipExpiringAutomationJobsForClient(input.studioId, input.clientId)
  return plan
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
          stripeAccountId: true,
          stripeChargesEnabled: true,
          locationScopedCreditsEnabled: true,
        },
      },
    },
  })

  if (!plan) return { renewed: false, reason: "plan_missing" as const }
  const currentCredits = await getClientCreditBalance(db, {
    studio: plan.studio,
    studioId: plan.studioId,
    clientId: plan.clientId,
    locationId: plan.locationId,
  })
  if (currentCredits > 0) return { renewed: false, reason: "credits_remaining" as const }
  const connectedAccountId = plan.stripeConnectedAccountId || plan.studio.stripeAccountId
  if (!connectedAccountId || !plan.studio.stripeChargesEnabled) return { renewed: false, reason: "stripe_unavailable" as const }
  const mappedCustomer = await db.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: plan.clientId,
        stripeConnectedAccountId: connectedAccountId,
      },
    },
    select: { stripeCustomerId: true },
  })
  const stripeCustomerId = resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId: plan.client.stripeCustomerId,
    connectedAccountId,
    legacyStudioStripeAccountId: plan.studio.stripeAccountId,
  })

  if (!stripeCustomerId || !plan.stripePaymentMethodId || !plan.pricePerCycle || !plan.creditsPerRenewal) {
    return { renewed: false, reason: "payment_details_missing" as const }
  }

  const creditsPerRenewal = plan.creditsPerRenewal
  const stripe = getStripe()
  const currency = normalizeCurrencyCode(plan.currency)
  const amountMinor = toMinorCurrencyAmount(plan.pricePerCycle, currency)
  const applicationFee = calculatePlatformFee(amountMinor)

  const payment = await db.payment.create({
    data: {
      amount: amountMinor,
      currency,
      status: "PENDING",
      description: `${plan.title} auto-renew`,
      applicationFee,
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
        application_fee_amount: applicationFee,
        metadata: {
          type: "class_pack_auto_renew",
          clientId: plan.clientId,
          studioId: plan.studioId,
          bookingPlanId: plan.id,
          creditsPurchased: String(creditsPerRenewal),
        },
      },
      {
        stripeAccount: connectedAccountId,
      }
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
      await incrementClientCredit(tx, {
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
      })
      await tx.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          lastRenewedAt: new Date(),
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
    include: {
      studio: {
        select: {
          stripeAccountId: true,
        },
      },
    },
  })

  if (!bookingPlan) {
    return { ok: false as const, code: "not_found" as const }
  }

  if (bookingPlan.status === "cancelled") {
    return {
      ok: true as const,
      alreadyCancelled: true as const,
      accessUntil: bookingPlan.nextChargeAt,
      message: "This plan is already cancelled.",
    }
  }

  let accessUntil = bookingPlan.nextChargeAt
  const connectedAccountId = bookingPlan.stripeConnectedAccountId || bookingPlan.studio.stripeAccountId
  if (bookingPlan.kind !== "PACK" && bookingPlan.stripeSubscriptionId && connectedAccountId) {
    const stripe = getStripe()
    const updated = await stripe.subscriptions.update(
      bookingPlan.stripeSubscriptionId,
      { cancel_at_period_end: true },
      { stripeAccount: connectedAccountId }
    )
    const updatedPeriodEnd = (updated as { current_period_end?: number }).current_period_end
    accessUntil =
      typeof updatedPeriodEnd === "number"
        ? new Date(updatedPeriodEnd * 1000)
        : accessUntil
  }

  await db.clientBookingPlan.update({
    where: { id: bookingPlan.id },
    data: {
      status: "cancelled",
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
      bookingPlan.kind !== "PACK"
        ? "Recurring subscription will cancel at the end of the current billing period."
        : "Class pack auto-renew has been cancelled. Your remaining credits stay on your account.",
  }
}
