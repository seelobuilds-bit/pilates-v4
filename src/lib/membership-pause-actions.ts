import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  cancelFutureMembershipReservationBookings,
  pauseClientBookingPlan,
  readMembershipPauseState,
  resolveInternalRebillingAccess,
  resyncClientBookingPlanAutomationsForClient,
  scheduleCancelledReservationJobs,
} from "@/lib/client-booking-plans"
import {
  addMembershipAuditNote,
  describeMembershipActor,
  formatMembershipNoteDate,
  formatMembershipNoteMoney,
  type MembershipActionActor,
} from "@/lib/membership-audit-notes"
import { resolveMembershipPauseStatus, resolveRestartPeriodEnd } from "@/lib/membership-pause-state"
import { providerPaymentInfrastructureEnabled } from "@/lib/payments/provider-infrastructure-rollout"
import { processDueProviderNeutralMembershipRebilling } from "@/lib/payments/provider-recurring-billing-service"
import { withRecurringBillingRunLease } from "@/lib/payments/recurring-billing-run-lease"
import { openReplacingPaymentLinkWhere } from "@/lib/payments/membership-arrangement-renewal-guard"
import { isBackupStripeRequestedForStudio } from "@/lib/stripe-payment-processor"
import { resolveStudioTimeZone } from "@/lib/timezone"

// Pausing, cancelling a planned pause and ending a pause early, for staff on the
// client page and (when the studio allows it) for the member in their account.
//
// Ending a pause early restarts the membership today (decided with CURRENT on
// 25 Sep 2026): the paused period stops now, a normal renewal is taken today
// through the same renewal lane as every other renewal, the plan's usual
// classes cover a fresh period from today, and the next payment is one period
// later. The paused period was never charged, so nothing is paid twice, and the
// renewal is keyed by plan and period start, so a repeat press cannot charge again.

type PauseActionFailure = {
  ok: false
  code:
    | "not_found"
    | "not_active"
    | "not_paused"
    | "no_scheduled_pause"
    | "missing_billing_period"
    | "renewals_off"
    | "no_renewal_setup"
    | "renewal_in_progress"
    | "payment_link_open"
    | "unsupported_billing"
  message: string
}

export type RestartOutcome = "paid" | "declined" | "needs_review" | "processing" | "waiting"

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {}
}

async function loadStudioForMembershipAction(studioId: string) {
  return db.studio.findUnique({
    where: { id: studioId },
    select: { id: true, subdomain: true, backupStripeEnabled: true, timezone: true, country: true, locationScopedCreditsEnabled: true },
  })
}

/**
 * Classes a member booked, with next-period credits, beyond the period a
 * restart today would pay for. Restarting releases them, so they are never
 * held without a payment behind them if the restart payment later fails.
 */
export async function countBookingsBeyondRestartPeriod(input: {
  studioId: string
  clientId: string
  planId: string
  restartPeriodEnd: Date
}) {
  return db.clientCreditLedger.count({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      clientBookingPlanId: input.planId,
      reason: "membership_future_booking",
      booking: {
        status: { in: ["PENDING", "CONFIRMED"] },
        classSession: { startTime: { gte: input.restartPeriodEnd } },
      },
    },
  })
}

/**
 * True when this studio's renewals can take a payment right now: the same
 * checks the automatic renewal run makes before it charges anyone.
 */
export function studioCanTakeRenewalPayments(studio: {
  id: string
  subdomain: string | null
  backupStripeEnabled: boolean | null
}) {
  return (
    providerPaymentInfrastructureEnabled() &&
    resolveInternalRebillingAccess(studio).ok &&
    !isBackupStripeRequestedForStudio(studio)
  )
}

export async function pauseMembershipForMember(input: {
  studioId: string
  clientId: string
  planId: string
  periodOffset: number
  actor: MembershipActionActor
}) {
  const studio = await loadStudioForMembershipAction(input.studioId)
  if (!studio) return { ok: false as const, code: "not_found" as const, message: "Membership not found." }
  let result: Awaited<ReturnType<typeof pauseClientBookingPlan>>
  try {
    result = await pauseClientBookingPlan({
      planId: input.planId,
      clientId: input.clientId,
      studioId: input.studioId,
      periodOffset: input.periodOffset,
      reason: input.actor.kind === "staff" ? `Paused by ${input.actor.name} (studio)` : "Client requested membership pause",
    })
  } catch (error) {
    console.error("[MEMBERSHIP PAUSE] Pause failed", error)
    return {
      ok: false as const,
      code: "unsupported_billing" as const,
      message: "This membership's billing can't be paused from here. Nothing was changed.",
    }
  }
  if (!result.ok) {
    return {
      ok: false as const,
      code: result.code,
      message:
        result.code === "not_found"
          ? "Membership not found."
          : result.code === "not_active"
            ? "Only an active membership that renews can be paused."
            : "The membership's payment dates could not be worked out, so it was not paused.",
    }
  }
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })
  const from = formatMembershipNoteDate(new Date(result.pause.intervalStart), timeZone)
  const until = formatMembershipNoteDate(new Date(result.pause.intervalEnd), timeZone)
  await addMembershipAuditNote({
    studioId: input.studioId,
    clientId: input.clientId,
    actor: input.actor,
    content: `Membership pause booked by ${describeMembershipActor(input.actor)}: ${from} to ${until}. No payment and no membership classes in that time.${
      result.cancelledFutureBookings > 0
        ? ` ${result.cancelledFutureBookings} class${result.cancelledFutureBookings === 1 ? "" : "es"} booked in that time ${result.cancelledFutureBookings === 1 ? "was" : "were"} cancelled.`
        : ""
    }`,
  })
  return {
    ok: true as const,
    pause: result.pause,
    cancelledFutureBookings: result.cancelledFutureBookings,
    message: `Paused from ${from} to ${until}.`,
  }
}

export async function cancelScheduledMembershipPause(input: {
  studioId: string
  clientId: string
  planId: string
  actor: MembershipActionActor
  now?: Date
}): Promise<PauseActionFailure | { ok: true; alreadyDone: boolean; message: string }> {
  const now = input.now || new Date()
  const studio = await loadStudioForMembershipAction(input.studioId)
  if (!studio) return { ok: false, code: "not_found", message: "Membership not found." }

  const change = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findFirst({
      where: { id: input.planId, studioId: input.studioId, clientId: input.clientId, kind: "MEMBERSHIP" },
      select: { id: true, metadata: true, status: true, autoRenew: true, kind: true, currentIntervalStart: true, currentIntervalEnd: true },
    })
    if (!plan) return { kind: "not_found" as const }
    const scheduled = readMembershipPauseState(plan.metadata)
    if (!scheduled || new Date(scheduled.intervalEnd).getTime() <= now.getTime()) {
      if (resolveMembershipPauseStatus(plan, now).state === "in_progress") return { kind: "started" as const }
      return { kind: "nothing" as const }
    }
    const metadata = record(plan.metadata)
    delete metadata.membershipPause
    metadata.membershipPauseCancelled = {
      version: 1,
      intervalStart: scheduled.intervalStart,
      intervalEnd: scheduled.intervalEnd,
      cancelledAt: now.toISOString(),
      cancelledBy: input.actor.kind,
      ...(input.actor.kind === "staff" ? { cancelledByUserId: input.actor.userId } : {}),
    }
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: { metadata: metadata as Prisma.InputJsonObject },
    })
    return { kind: "cancelled" as const, scheduled }
  })

  if (change.kind === "not_found") return { ok: false, code: "not_found", message: "Membership not found." }
  if (change.kind === "started") {
    return {
      ok: false,
      code: "no_scheduled_pause",
      message: "This pause has already started. Use \"End pause now\" to restart the membership today.",
    }
  }
  if (change.kind === "nothing") {
    return { ok: true, alreadyDone: true, message: "There is no planned pause on this membership." }
  }

  await resyncClientBookingPlanAutomationsForClient(input.studioId, input.clientId).catch((error) => {
    console.error("[MEMBERSHIP PAUSE] Automation resync failed after cancelling a pause", error)
  })
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })
  const from = formatMembershipNoteDate(new Date(change.scheduled.intervalStart), timeZone)
  const until = formatMembershipNoteDate(new Date(change.scheduled.intervalEnd), timeZone)
  await addMembershipAuditNote({
    studioId: input.studioId,
    clientId: input.clientId,
    actor: input.actor,
    content: `Planned membership pause (${from} to ${until}) cancelled by ${describeMembershipActor(input.actor)}. The membership renews as normal on ${from}.`,
  })
  return { ok: true, alreadyDone: false, message: `Pause cancelled. The membership renews as normal on ${from}.` }
}

export async function endMembershipPauseNow(input: {
  studioId: string
  clientId: string
  planId: string
  actor: MembershipActionActor
  now?: Date
}): Promise<
  | PauseActionFailure
  | {
      ok: true
      alreadyEnded: boolean
      outcome: RestartOutcome
      restartedAt: string
      nextPaymentAt: string | null
      amountLabel: string | null
      message: string
    }
> {
  const now = input.now || new Date()
  const studio = await loadStudioForMembershipAction(input.studioId)
  if (!studio) return { ok: false, code: "not_found", message: "Membership not found." }

  const change = await db.$transaction(async (tx) => {
    // Same lock order as the renewal lane: the plan first, then its agreement.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findFirst({
      where: { id: input.planId, studioId: input.studioId, clientId: input.clientId, kind: "MEMBERSHIP" },
      include: {
        providerBillingAgreements: {
          where: { status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" },
          select: { id: true },
        },
      },
    })
    if (!plan) return { kind: "not_found" as const }
    const pause = resolveMembershipPauseStatus(plan, now)
    if (pause.state !== "in_progress") {
      const ended = record(record(plan.metadata).membershipPauseEndedEarly)
      if (typeof ended.endedAt === "string") {
        return { kind: "already_ended" as const, endedAt: ended.endedAt, nextChargeAt: plan.nextChargeAt }
      }
      return { kind: "not_paused" as const }
    }
    if (!studioCanTakeRenewalPayments(studio)) return { kind: "renewals_off" as const }
    if (plan.providerBillingAgreements.length !== 1) return { kind: "no_renewal_setup" as const }
    const agreementId = plan.providerBillingAgreements[0].id
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE id = ${agreementId} FOR UPDATE`
    )
    const openAttempt = await tx.membershipBillingAttempt.findFirst({
      where: { clientBookingPlanId: plan.id, status: { in: ["SCHEDULED", "PROCESSING"] } },
      select: { id: true },
    })
    if (openAttempt) return { kind: "renewal_in_progress" as const }
    const openLink = await tx.membershipArrangement.findFirst({
      where: openReplacingPaymentLinkWhere(plan.id, now),
      select: { id: true },
    })
    if (openLink) return { kind: "payment_link_open" as const }
    if (
      typeof plan.pricePerCycle !== "number" ||
      plan.pricePerCycle <= 0 ||
      !resolveRestartPeriodEnd({
        restartAt: now,
        billingInterval: plan.billingInterval,
        billingIntervalCount: plan.billingIntervalCount,
      })
    ) {
      return { kind: "missing_billing_period" as const }
    }

    const metadata = record(plan.metadata)
    metadata.providerMembershipPauseApplied = {
      ...record(metadata.providerMembershipPauseApplied),
      endedEarlyAt: now.toISOString(),
    }
    // A further pause planned after this one no longer lines up with the new
    // payment dates, so restarting clears it rather than letting it silently lapse.
    const droppedScheduledPause = readMembershipPauseState(plan.metadata)
    delete metadata.membershipPause
    metadata.membershipPauseEndedEarly = {
      version: 1,
      pausedFrom: pause.intervalStart,
      pausedUntil: pause.intervalEnd,
      endedAt: now.toISOString(),
      endedBy: input.actor.kind,
      ...(input.actor.kind === "staff" ? { endedByUserId: input.actor.userId } : {}),
      ...(droppedScheduledPause ? { droppedScheduledPause } : {}),
    }
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        currentIntervalEnd: now,
        nextChargeAt: now,
        metadata: metadata as Prisma.InputJsonObject,
      },
    })
    await tx.providerBillingAgreement.update({
      where: { id: agreementId },
      data: { currentPeriodEnd: now },
    })
    return {
      kind: "restarting" as const,
      pause,
      price: plan.pricePerCycle,
      currency: plan.currency,
      restartPeriodEnd: resolveRestartPeriodEnd({
        restartAt: now,
        billingInterval: plan.billingInterval,
        billingIntervalCount: plan.billingIntervalCount,
      }) as Date,
      droppedScheduledPause: Boolean(droppedScheduledPause),
    }
  })

  if (change.kind === "not_found") return { ok: false, code: "not_found", message: "Membership not found." }
  if (change.kind === "not_paused") {
    return { ok: false, code: "not_paused", message: "This membership isn't paused right now, so there is nothing to end." }
  }
  if (change.kind === "already_ended") {
    return {
      ok: true,
      alreadyEnded: true,
      outcome: "processing",
      restartedAt: change.endedAt,
      nextPaymentAt: change.nextChargeAt?.toISOString() || null,
      amountLabel: null,
      message: "This pause was already ended. Nothing else was charged.",
    }
  }
  if (change.kind === "renewals_off") {
    return {
      ok: false,
      code: "renewals_off",
      message: "Automatic membership payments are switched off for this studio right now, so the pause can't be ended early. The membership stays paused.",
    }
  }
  if (change.kind === "no_renewal_setup") {
    return {
      ok: false,
      code: "no_renewal_setup",
      message: "This membership has no saved card set up for renewals, so it can't restart early. It stays paused.",
    }
  }
  if (change.kind === "renewal_in_progress") {
    return {
      ok: false,
      code: "renewal_in_progress",
      message: "A payment for this membership is already being processed. Try again in a few minutes.",
    }
  }
  if (change.kind === "payment_link_open") {
    return {
      ok: false,
      code: "payment_link_open",
      message: "A payment link for this membership is open, or was paid and is waiting for a check, so the membership can't restart from here. If the link hasn't been paid, cancel it first.",
    }
  }
  if (change.kind === "missing_billing_period") {
    return {
      ok: false,
      code: "missing_billing_period",
      message: "The membership's price or payment dates are missing, so it can't restart early. It stays paused.",
    }
  }

  // Classes booked during the pause for after the new period would otherwise
  // be held on credits no payment covers if the restart payment fails.
  const releasedLaterBookingIds = await db.$transaction((tx) =>
    cancelFutureMembershipReservationBookings(tx, {
      studio: { locationScopedCreditsEnabled: studio.locationScopedCreditsEnabled },
      studioId: input.studioId,
      clientId: input.clientId,
      planId: input.planId,
      intervalStart: change.restartPeriodEnd,
      intervalEnd: null,
      reason: "Membership restarted early; classes booked beyond the new period were released and can be booked again.",
      source: "membership_early_restart",
    })
  )
  scheduleCancelledReservationJobs(releasedLaterBookingIds)

  // Take today's payment through the normal renewal lane, straight away. If
  // another run holds the lane, that run or the next one (every 5 minutes)
  // takes it instead: the membership is due now either way.
  try {
    await withRecurringBillingRunLease(() =>
      processDueProviderNeutralMembershipRebilling(1, {
        now,
        maxProviderCallsPerRun: 1,
        planId: input.planId,
      })
    )
  } catch (error) {
    console.error("[MEMBERSHIP PAUSE] Immediate restart payment run failed; the next renewal run will take it", error)
  }

  const after = await db.clientBookingPlan.findUnique({
    where: { id: input.planId },
    select: { status: true, currentIntervalStart: true, nextChargeAt: true },
  })
  const outcome: RestartOutcome =
    after?.status === "active" &&
    after.currentIntervalStart?.getTime() === now.getTime() &&
    (after.nextChargeAt?.getTime() || 0) > now.getTime()
      ? "paid"
      : after?.status === "billing"
        ? "processing"
        : after && ["pending_payment", "payment_method_required", "authentication_required"].includes(after.status)
          ? "declined"
          : after && ["manual_review", "paused"].includes(after.status)
            ? "needs_review"
            : "waiting"

  await resyncClientBookingPlanAutomationsForClient(input.studioId, input.clientId).catch((error) => {
    console.error("[MEMBERSHIP PAUSE] Automation resync failed after ending a pause", error)
  })

  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })
  const price = formatMembershipNoteMoney(change.price, change.currency)
  const nextPaymentAt = outcome === "paid" && after?.nextChargeAt ? after.nextChargeAt : null
  const outcomeText =
    outcome === "paid"
      ? `${price} was paid today and the membership runs to ${formatMembershipNoteDate(nextPaymentAt as Date, timeZone)}, the next payment date.`
      : outcome === "declined"
        ? `The ${price} payment was declined, so it is handled like any declined renewal.`
        : outcome === "needs_review"
          ? `The ${price} payment could not be taken automatically, so the membership needs a studio check before anything is charged.`
          : `The ${price} payment is being taken now; the classes appear as soon as it is confirmed.`
  await addMembershipAuditNote({
    studioId: input.studioId,
    clientId: input.clientId,
    actor: input.actor,
    content: `Pause ended early by ${describeMembershipActor(input.actor)} on ${formatMembershipNoteDate(now, timeZone)} (it was paused until ${formatMembershipNoteDate(new Date(change.pause.intervalEnd), timeZone)}). ${outcomeText}${
      change.droppedScheduledPause ? " A further pause that had been booked was cancelled with it." : ""
    }${
      releasedLaterBookingIds.length > 0
        ? ` ${releasedLaterBookingIds.length} class${releasedLaterBookingIds.length === 1 ? "" : "es"} booked for after ${formatMembershipNoteDate(change.restartPeriodEnd, timeZone)} ${releasedLaterBookingIds.length === 1 ? "was" : "were"} released and can be booked again.`
        : ""
    }`,
  })

  return {
    ok: true,
    alreadyEnded: false,
    outcome,
    restartedAt: now.toISOString(),
    nextPaymentAt: nextPaymentAt?.toISOString() || null,
    amountLabel: price,
    message:
      outcome === "paid"
        ? `The membership has restarted. ${price} was paid today.`
        : outcome === "declined"
          ? `The pause has ended, but the ${price} payment was declined. It is handled like any declined renewal: retried automatically where the bank allows it, and the member is asked to update their card if not.`
          : outcome === "needs_review"
            ? `The pause has ended, but the ${price} payment could not be taken automatically. Nothing was charged; this membership now needs a check before it renews.`
            : `The pause has ended. The ${price} payment is being taken now and the classes appear as soon as it is confirmed.`,
  }
}
