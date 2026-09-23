import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

// A membership that has run out stays in its last status unless something
// closes it: a cancelled one stays "ending", and one whose renewal could not be
// charged stays "manual_review", "payment_method_required" and so on. Left
// alone they block the member from buying the same membership again, keep the
// member booking window open, and hide current plans on the client page. This
// closes them as "expired" once their access has ended and nothing can charge
// them any more. It never calls a payment provider.

export const MEMBERSHIP_LAPSE_GRACE_DAYS = 14

// Renewal states a member or the studio can still fix (new card, 3-D Secure,
// studio review). They get the grace period before being closed.
export const MEMBERSHIP_LAPSE_STUCK_STATUSES = [
  "manual_review",
  "payment_method_required",
  "authentication_required",
  "paused",
  "pending_payment",
  "past_due",
] as const

const LIVE_AGREEMENT_STATUSES = ["PENDING", "ACTIVE", "BROKEN"] as const
const OPEN_BILLING_ATTEMPT_STATUSES = ["SCHEDULED", "PROCESSING"] as const
const UNSETTLED_OPERATION_STATUSES = [
  "RESERVED",
  "IN_PROGRESS",
  "REQUIRES_ACTION",
  "RETRYABLE_FAILED",
  "OUTCOME_UNKNOWN",
] as const

export type MembershipLapseRule = "ENDED" | "RENEWAL_LAPSED" | "OVERDUE_WITHOUT_BILLING"

export type MembershipLapseBlocker =
  | "OPEN_PAYMENT_LINK"
  | "LIVE_BILLING_AGREEMENT"
  | "STRIPE_SUBSCRIPTION"
  | "OPEN_BILLING_ATTEMPT"
  | "UNSETTLED_PAYMENT_OPERATION"
  | "HELD_FUTURE_BOOKING"
  | "PAUSE_IN_PROGRESS"

const DAY_MS = 24 * 60 * 60 * 1000

export function membershipLapseGraceCutoff(now: Date) {
  return new Date(now.getTime() - MEMBERSHIP_LAPSE_GRACE_DAYS * DAY_MS)
}

// The later of the two period dates, so a plan is never closed before the
// access it shows has ended.
export function membershipAccessEndsAt(plan: {
  currentIntervalEnd: Date | null
  nextChargeAt: Date | null
}) {
  const times = [plan.currentIntervalEnd, plan.nextChargeAt]
    .filter((value): value is Date => value instanceof Date && !Number.isNaN(value.getTime()))
    .map((value) => value.getTime())
  return times.length ? new Date(Math.max(...times)) : null
}

export function membershipLapseRule(
  plan: {
    status: string
    nextChargeAt: Date | null
    currentIntervalEnd: Date | null
  },
  now: Date
): MembershipLapseRule | null {
  const accessEndsAt = membershipAccessEndsAt(plan)
  if (!accessEndsAt) return null
  const graceCutoff = membershipLapseGraceCutoff(now)
  if (plan.status === "ending") {
    return accessEndsAt <= now ? "ENDED" : null
  }
  if ((MEMBERSHIP_LAPSE_STUCK_STATUSES as readonly string[]).includes(plan.status)) {
    return accessEndsAt <= graceCutoff ? "RENEWAL_LAPSED" : null
  }
  // A due renewal is only picked up within a day of its date, so an "active"
  // plan this far past it is not being billed by anything.
  if (plan.status === "active" && plan.nextChargeAt) {
    return accessEndsAt <= graceCutoff ? "OVERDUE_WITHOUT_BILLING" : null
  }
  return null
}

export function membershipLapseBlockers(input: {
  openPaymentLinks: number
  agreementStatuses: string[]
  stripeSubscriptionId: string | null
  openBillingAttempts: number
  unsettledPaymentOperations: number
  heldFutureBookings: number
  pauseEndsAt: Date | null
  now: Date
}): MembershipLapseBlocker[] {
  const blockers: MembershipLapseBlocker[] = []
  // A payment link replacing this plan checks it has not changed since the link
  // was made, so closing it would send that payment to manual review.
  if (input.openPaymentLinks > 0) blockers.push("OPEN_PAYMENT_LINK")
  if (input.agreementStatuses.some((status) => (LIVE_AGREEMENT_STATUSES as readonly string[]).includes(status))) {
    blockers.push("LIVE_BILLING_AGREEMENT")
  }
  if (input.stripeSubscriptionId?.trim()) blockers.push("STRIPE_SUBSCRIPTION")
  if (input.openBillingAttempts > 0) blockers.push("OPEN_BILLING_ATTEMPT")
  if (input.unsettledPaymentOperations > 0) blockers.push("UNSETTLED_PAYMENT_OPERATION")
  if (input.heldFutureBookings > 0) blockers.push("HELD_FUTURE_BOOKING")
  if (input.pauseEndsAt && input.pauseEndsAt > input.now) blockers.push("PAUSE_IN_PROGRESS")
  return blockers
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function readPauseEndsAt(metadata: Prisma.JsonValue | null) {
  if (!isRecord(metadata) || !isRecord(metadata.membershipPause)) return null
  const value = metadata.membershipPause.intervalEnd
  if (typeof value !== "string") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

// Payment links that will still check the plan they replace: unused ones that
// have not expired, and ones whose payment is being taken or confirmed.
function openPaymentLinkWhere(now: Date): Prisma.MembershipArrangementWhereInput {
  return {
    OR: [
      { status: "PROCESSING" },
      { status: { in: ["READY", "OPENED"] }, expiresAt: { gt: now } },
    ],
  }
}

// "Latest of the two dates is on or before X", excluding plans with neither.
function accessEndedBy(cutoff: Date): Prisma.ClientBookingPlanWhereInput[] {
  return [
    { OR: [{ currentIntervalEnd: null }, { currentIntervalEnd: { lte: cutoff } }] },
    { OR: [{ nextChargeAt: null }, { nextChargeAt: { lte: cutoff } }] },
    { OR: [{ currentIntervalEnd: { not: null } }, { nextChargeAt: { not: null } }] },
  ]
}

export function lapsedMembershipCandidateWhere(now: Date): Prisma.ClientBookingPlanWhereInput {
  const graceCutoff = membershipLapseGraceCutoff(now)
  return {
    kind: "MEMBERSHIP",
    OR: [{ stripeSubscriptionId: null }, { stripeSubscriptionId: "" }],
    providerBillingAgreements: { none: { status: { in: [...LIVE_AGREEMENT_STATUSES] } } },
    billingAttempts: { none: { status: { in: [...OPEN_BILLING_ATTEMPT_STATUSES] } } },
    sourceMembershipArrangements: { none: openPaymentLinkWhere(now) },
    AND: [
      {
        OR: [
          { status: "ending", AND: accessEndedBy(now) },
          { status: { in: [...MEMBERSHIP_LAPSE_STUCK_STATUSES] }, AND: accessEndedBy(graceCutoff) },
          { status: "active", nextChargeAt: { not: null }, AND: accessEndedBy(graceCutoff) },
        ],
      },
    ],
  }
}

type ClosureOutcome =
  | { planId: string; outcome: "closed" | "would_close"; rule: MembershipLapseRule; previousStatus: string }
  | { planId: string; outcome: "blocked"; rule: MembershipLapseRule; blockers: MembershipLapseBlocker[] }
  | { planId: string; outcome: "not_lapsed" }

async function closeOneLapsedMembershipPlan(planId: string, now: Date, dryRun: boolean): Promise<ClosureOutcome> {
  return db.$transaction(async (tx) => {
    // Same lock order as cancellation and the renewal workers: plan, then its
    // billing agreements.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${planId} FOR UPDATE`)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${planId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: planId },
      select: {
        id: true,
        kind: true,
        status: true,
        autoRenew: true,
        nextChargeAt: true,
        currentIntervalEnd: true,
        stripeSubscriptionId: true,
        metadata: true,
        providerBillingAgreements: { select: { id: true, status: true } },
      },
    })
    if (!plan || plan.kind !== "MEMBERSHIP") return { planId, outcome: "not_lapsed" }
    const rule = membershipLapseRule(plan, now)
    if (!rule) return { planId, outcome: "not_lapsed" }

    const agreementIds = plan.providerBillingAgreements.map((agreement) => agreement.id)
    const [openPaymentLinks, openBillingAttempts, unsettledPaymentOperations, heldFutureBookings] = await Promise.all([
      tx.membershipArrangement.count({
        where: { existingPlanId: plan.id, ...openPaymentLinkWhere(now) },
      }),
      tx.membershipBillingAttempt.count({
        where: { clientBookingPlanId: plan.id, status: { in: [...OPEN_BILLING_ATTEMPT_STATUSES] } },
      }),
      agreementIds.length
        ? tx.paymentOperation.count({
            where: {
              providerBillingAgreementId: { in: agreementIds },
              status: { in: [...UNSETTLED_OPERATION_STATUSES] },
            },
          })
        : Promise.resolve(0),
      tx.clientCreditLedger.count({
        where: {
          clientBookingPlanId: plan.id,
          reason: "membership_future_booking",
          booking: {
            status: { in: ["PENDING", "CONFIRMED"] },
            classSession: { startTime: { gt: now } },
          },
        },
      }),
    ])
    const blockers = membershipLapseBlockers({
      openPaymentLinks,
      agreementStatuses: plan.providerBillingAgreements.map((agreement) => agreement.status),
      stripeSubscriptionId: plan.stripeSubscriptionId,
      openBillingAttempts,
      unsettledPaymentOperations,
      heldFutureBookings,
      pauseEndsAt: readPauseEndsAt(plan.metadata),
      now,
    })
    if (blockers.length) return { planId, outcome: "blocked", rule, blockers }
    if (dryRun) return { planId, outcome: "would_close", rule, previousStatus: plan.status }

    // A paused agreement is waiting for a card that never came. Close it with
    // the plan so a late card setup cannot restart a membership that ended.
    const pausedAgreementIds = plan.providerBillingAgreements
      .filter((agreement) => agreement.status === "PAUSED")
      .map((agreement) => agreement.id)
    if (pausedAgreementIds.length) {
      await tx.providerBillingAgreement.updateMany({
        where: { id: { in: pausedAgreementIds }, status: "PAUSED" },
        data: { status: "CANCELED", canceledAt: now, effectiveUntil: now, cancelAtPeriodEnd: false },
      })
    }
    const metadata = isRecord(plan.metadata) ? { ...plan.metadata } : {}
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        status: "expired",
        autoRenew: false,
        nextChargeAt: null,
        metadata: {
          ...metadata,
          lapseClosure: {
            closedAt: now.toISOString(),
            rule,
            previousStatus: plan.status,
            previousAutoRenew: plan.autoRenew,
            previousNextChargeAt: plan.nextChargeAt?.toISOString() || null,
            accessEndedAt: membershipAccessEndsAt(plan)?.toISOString() || null,
            cancelledAgreementIds: pausedAgreementIds,
          },
        } as Prisma.InputJsonObject,
      },
    })
    return { planId, outcome: "closed", rule, previousStatus: plan.status }
  })
}

export async function closeLapsedMembershipPlans(
  limit = 100,
  options: { now?: Date; dryRun?: boolean } = {}
) {
  const now = options.now ?? new Date()
  const candidates = await db.clientBookingPlan.findMany({
    where: lapsedMembershipCandidateWhere(now),
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: Math.max(1, Math.min(500, limit)),
    select: { id: true },
  })
  const summary = {
    scanned: candidates.length,
    closed: 0,
    wouldClose: 0,
    blocked: [] as Array<{ planId: string; blockers: MembershipLapseBlocker[] }>,
    byRule: {} as Partial<Record<MembershipLapseRule, number>>,
    failed: [] as string[],
  }
  for (const candidate of candidates) {
    try {
      const result = await closeOneLapsedMembershipPlan(candidate.id, now, options.dryRun === true)
      if (result.outcome === "closed" || result.outcome === "would_close") {
        if (result.outcome === "closed") summary.closed += 1
        else summary.wouldClose += 1
        summary.byRule[result.rule] = (summary.byRule[result.rule] || 0) + 1
      } else if (result.outcome === "blocked") {
        summary.blocked.push({ planId: result.planId, blockers: result.blockers })
      }
    } catch (error) {
      console.error("Failed to close lapsed membership plan:", candidate.id, error)
      summary.failed.push(candidate.id)
    }
  }
  return summary
}
