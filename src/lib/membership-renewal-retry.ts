import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resyncClientBookingPlanAutomationsForClient } from "@/lib/client-booking-plans"
import {
  addMembershipAuditNote,
  describeMembershipActor,
  formatMembershipNoteDate,
  formatMembershipNoteMoney,
  type MembershipActionActor,
} from "@/lib/membership-audit-notes"
import { studioCanTakeRenewalPayments } from "@/lib/membership-pause-actions"
import {
  MEMBERSHIP_RENEWAL_MAX_TRIES,
  membershipRenewalRetryKind,
  membershipRenewalRetryNowBlockedReason,
  plainRenewalDeclineReason,
} from "@/lib/membership-renewal-retry-state"
import { processDueProviderNeutralMembershipRebilling } from "@/lib/payments/provider-recurring-billing-service"
import { withRecurringBillingRunLease } from "@/lib/payments/recurring-billing-run-lease"
import { resolveStudioTimeZone } from "@/lib/timezone"

// "Retry payment now" on the studio's client page, for a membership whose
// renewal was declined and is waiting for its next automatic try. It brings
// that planned try forward to now and runs it through the normal renewal lane,
// so the same rules apply: at most three tries per period, one payment per
// period (the charge is keyed by plan, period start and try number), and a
// period that is paid moves the membership on so nothing is left to retry.

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {}
}

function openPaymentLinkWhere(planId: string, now: Date): Prisma.MembershipArrangementWhereInput {
  return {
    existingPlanId: planId,
    OR: [{ status: "PROCESSING" }, { status: { in: ["READY", "OPENED"] }, expiresAt: { gt: now } }],
  }
}

export async function loadMembershipRenewalRetryState(input: {
  studioId: string
  clientId: string
  planId: string
  now?: Date
}) {
  const now = input.now || new Date()
  const plan = await db.clientBookingPlan.findFirst({
    where: { id: input.planId, studioId: input.studioId, clientId: input.clientId, kind: "MEMBERSHIP" },
    select: {
      id: true,
      status: true,
      autoRenew: true,
      nextChargeAt: true,
      currentIntervalEnd: true,
      pricePerCycle: true,
      currency: true,
      billingFailureMessage: true,
      studio: { select: { id: true, subdomain: true, backupStripeEnabled: true } },
      providerBillingAgreements: {
        where: { status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" },
        select: { id: true },
      },
    },
  })
  if (!plan) return null
  const kind = membershipRenewalRetryKind(plan.status)
  // Only a decline for the renewal that is due now, never an older period that was later paid.
  const latestFailure = await db.membershipBillingAttempt.findFirst({
    where: {
      clientBookingPlanId: plan.id,
      status: "FAILED",
      ...(plan.currentIntervalEnd ? { billingPeriodStart: { gte: plan.currentIntervalEnd } } : {}),
    },
    orderBy: [{ completedAt: "desc" }, { attemptNumber: "desc" }],
    select: {
      billingPeriodStart: true,
      attemptNumber: true,
      completedAt: true,
      declineCode: true,
      errorCode: true,
      metadata: true,
      payment: { select: { failureMessage: true } },
      paymentOperation: { select: { lastErrorCode: true } },
    },
  })
  const periodAttempts = latestFailure
    ? await db.membershipBillingAttempt.findMany({
        where: { clientBookingPlanId: plan.id, billingPeriodStart: latestFailure.billingPeriodStart },
        select: { status: true, attemptNumber: true, scheduledFor: true },
        orderBy: { attemptNumber: "asc" },
      })
    : []
  const scheduled = periodAttempts.find((attempt) => attempt.status === "SCHEDULED") || null
  const processingAttempt = periodAttempts.some((attempt) => attempt.status === "PROCESSING")
  const triesUsed = periodAttempts.filter((attempt) => attempt.status === "FAILED").length
  const paymentLinkOpen = Boolean(
    await db.membershipArrangement.findFirst({ where: openPaymentLinkWhere(plan.id, now), select: { id: true } })
  )
  const providerFailure = jsonRecord(jsonRecord(latestFailure?.metadata).providerFailure)
  const blockedReason = membershipRenewalRetryNowBlockedReason({
    planStatus: plan.status,
    autoRenew: plan.autoRenew,
    hasActiveScheduledAgreement: plan.providerBillingAgreements.length === 1,
    scheduledAttempt: scheduled,
    planNextChargeAt: plan.nextChargeAt,
    processingAttempt,
    paymentLinkOpen,
    renewalsRunning: studioCanTakeRenewalPayments(plan.studio),
    now,
  })
  return {
    kind,
    declinedAt: kind !== "none" && latestFailure?.completedAt ? latestFailure.completedAt.toISOString() : null,
    amount: plan.pricePerCycle,
    currency: plan.currency,
    reason:
      kind !== "none" && latestFailure
        ? plainRenewalDeclineReason(
            [
              typeof providerFailure.code === "string" ? providerFailure.code : null,
              latestFailure.declineCode,
              latestFailure.paymentOperation?.lastErrorCode,
              latestFailure.errorCode,
            ],
            latestFailure.payment?.failureMessage || plan.billingFailureMessage
          )
        : null,
    nextTryAt: kind === "retry_scheduled" && scheduled ? scheduled.scheduledFor.toISOString() : null,
    // Held for another reason (for example a card step still to finish): the
    // renewal lane's own explanation, since no payment was declined.
    planMessage: kind !== "none" && !latestFailure ? plan.billingFailureMessage : null,
    triesUsed,
    maxTries: MEMBERSHIP_RENEWAL_MAX_TRIES,
    paymentLinkOpen,
    canRetryNow: blockedReason === null,
    blockedReason,
  }
}

export async function retryMembershipRenewalNow(input: {
  studioId: string
  clientId: string
  planId: string
  actor: MembershipActionActor
  now?: Date
}) {
  const now = input.now || new Date()
  const moved = await db.$transaction(async (tx) => {
    // Same lock order as the renewal lane: plan, agreement, then the attempt.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findFirst({
      where: { id: input.planId, studioId: input.studioId, clientId: input.clientId, kind: "MEMBERSHIP" },
      select: {
        id: true,
        status: true,
        autoRenew: true,
        nextChargeAt: true,
        pricePerCycle: true,
        currency: true,
        studio: { select: { id: true, subdomain: true, backupStripeEnabled: true, timezone: true, country: true } },
        providerBillingAgreements: {
          where: { status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" },
          select: { id: true },
        },
      },
    })
    if (!plan) return { kind: "not_found" as const }
    const agreementId = plan.providerBillingAgreements.length === 1 ? plan.providerBillingAgreements[0].id : null
    if (agreementId) {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${agreementId} FOR UPDATE`)
    }
    const scheduled = await tx.membershipBillingAttempt.findFirst({
      where: {
        clientBookingPlanId: plan.id,
        status: "SCHEDULED",
        attemptNumber: { gte: 2, lte: MEMBERSHIP_RENEWAL_MAX_TRIES },
        ...(agreementId ? { providerBillingAgreementId: agreementId } : {}),
      },
      orderBy: { attemptNumber: "asc" },
      select: { id: true, scheduledFor: true, attemptNumber: true, billingPeriodStart: true, metadata: true },
    })
    if (scheduled) {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "MembershipBillingAttempt" WHERE id = ${scheduled.id} FOR UPDATE`)
    }
    const processingAttempt = await tx.membershipBillingAttempt.findFirst({
      where: { clientBookingPlanId: plan.id, status: "PROCESSING" },
      select: { id: true },
    })
    const paymentLinkOpen = Boolean(
      await tx.membershipArrangement.findFirst({ where: openPaymentLinkWhere(plan.id, now), select: { id: true } })
    )
    const blocked = membershipRenewalRetryNowBlockedReason({
      planStatus: plan.status,
      autoRenew: plan.autoRenew,
      hasActiveScheduledAgreement: Boolean(agreementId),
      scheduledAttempt: scheduled,
      planNextChargeAt: plan.nextChargeAt,
      processingAttempt: Boolean(processingAttempt),
      paymentLinkOpen,
      renewalsRunning: studioCanTakeRenewalPayments(plan.studio),
      now,
    })
    if (blocked || !scheduled) return { kind: "blocked" as const, reason: blocked || ("not_waiting" as const) }

    await tx.membershipBillingAttempt.update({
      where: { id: scheduled.id },
      data: {
        scheduledFor: now,
        metadata: {
          ...jsonRecord(scheduled.metadata),
          staffRetryNow: {
            requestedAt: now.toISOString(),
            requestedBy: input.actor.kind,
            ...(input.actor.kind === "staff" ? { requestedByUserId: input.actor.userId } : {}),
            originalScheduledFor: scheduled.scheduledFor.toISOString(),
          },
        } as Prisma.InputJsonObject,
      },
    })
    await tx.clientBookingPlan.update({ where: { id: plan.id }, data: { nextChargeAt: now } })
    return {
      kind: "moved" as const,
      attemptNumber: scheduled.attemptNumber,
      billingPeriodStart: scheduled.billingPeriodStart,
      originalScheduledFor: scheduled.scheduledFor,
      price: plan.pricePerCycle,
      currency: plan.currency,
      studio: plan.studio,
    }
  })

  if (moved.kind === "not_found") return { ok: false as const, code: "not_found" as const, message: "Membership not found." }
  if (moved.kind === "blocked") {
    const message =
      moved.reason === "payment_link_open"
        ? "A payment link for this membership is open. Paying it replaces this membership, so the renewal waits. Cancel the link first if you want to retry the card instead."
        : moved.reason === "processing" || moved.reason === "due_now"
          ? "The renewal payment is already being taken. Refresh in a minute to see the result."
          : moved.reason === "renewals_off"
            ? "Automatic membership payments are switched off for this studio right now, so the card can't be retried from here."
            : moved.reason === "no_saved_card"
              ? "There is no saved card set up for this membership's renewals, so there is nothing to retry. Ask the member to update their card, or send a payment link."
              : "This membership isn't waiting for a retry, so there is nothing to retry."
    return { ok: false as const, code: moved.reason, message }
  }

  try {
    await withRecurringBillingRunLease(() =>
      processDueProviderNeutralMembershipRebilling(1, {
        now,
        maxProviderCallsPerRun: 1,
        planId: input.planId,
      })
    )
  } catch (error) {
    console.error("[MEMBERSHIP RETRY] Immediate retry run failed; the next renewal run takes it", error)
  }

  const attempt = await db.membershipBillingAttempt.findUnique({
    where: {
      clientBookingPlanId_billingPeriodStart_attemptNumber: {
        clientBookingPlanId: input.planId,
        billingPeriodStart: moved.billingPeriodStart,
        attemptNumber: moved.attemptNumber,
      },
    },
    select: { status: true },
  })
  const plan = await db.clientBookingPlan.findUnique({
    where: { id: input.planId },
    select: { status: true, nextChargeAt: true },
  })
  const outcome =
    attempt?.status === "SUCCEEDED"
      ? ("paid" as const)
      : attempt?.status === "FAILED"
        ? ("declined" as const)
        : ("processing" as const)

  await resyncClientBookingPlanAutomationsForClient(input.studioId, input.clientId).catch((error) => {
    console.error("[MEMBERSHIP RETRY] Automation resync failed after a retry", error)
  })

  const timeZone = resolveStudioTimeZone({ studioTimeZone: moved.studio.timezone, country: moved.studio.country })
  const price = formatMembershipNoteMoney(moved.price, moved.currency)
  const nextTry = plan?.status === "pending_payment" && plan.nextChargeAt ? formatMembershipNoteDate(plan.nextChargeAt, timeZone) : null
  const outcomeText =
    outcome === "paid"
      ? `${price} was paid and the membership has renewed.`
      : outcome === "declined"
        ? nextTry
          ? `It was declined again. The last automatic try is on ${nextTry}.`
          : "It was declined again. No automatic tries are left, so the member has been asked to update their card."
        : `The ${price} payment is being taken now.`
  await addMembershipAuditNote({
    studioId: input.studioId,
    clientId: input.clientId,
    actor: input.actor,
    content: `Renewal payment retried now by ${describeMembershipActor(input.actor)} (try ${moved.attemptNumber} of ${MEMBERSHIP_RENEWAL_MAX_TRIES}, instead of waiting for ${formatMembershipNoteDate(moved.originalScheduledFor, timeZone)}). ${outcomeText}`,
  })

  return {
    ok: true as const,
    outcome,
    message:
      outcome === "paid"
        ? `Paid. ${price} was taken and the membership has renewed.`
        : outcome === "declined"
          ? nextTry
            ? `Declined again. The last automatic try is on ${nextTry}.`
            : "Declined again. No automatic tries are left, so the member has been emailed to update their card."
          : `The ${price} payment is being taken now. Refresh in a minute to see the result.`,
  }
}
