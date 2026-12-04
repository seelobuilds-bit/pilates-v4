import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { membershipRenewalFailureIsMemberSide } from "@/lib/membership-dunning"
import { loadRecurringScope } from "@/lib/payments/recurring-scope-takeover"
import { readRenewalSetupStudioDecision } from "@/lib/payments/renewal-setup-decision"

// A membership that has run out stays in its last status unless something
// closes it: a cancelled one stays "ending", and one whose renewal could not be
// charged stays "paused", "payment_method_required" and so on. Left alone they
// block the member from buying the same membership again, keep the member
// booking window open, and leave the studio with something to chase. This
// closes them as "expired" once their access has ended: a cancelled one at the
// end of its paid time, and one the member never paid for 14 days after its
// renewal date, when the reason was the member's card. Its billing is switched
// off at the same time. It never calls a payment provider.

export const MEMBERSHIP_LAPSE_GRACE_DAYS = 14

// Renewal states the member can still fix (new card, 3-D Secure). They get the
// grace period before being closed.
export const MEMBERSHIP_LAPSE_STUCK_STATUSES = [
  "manual_review",
  "payment_method_required",
  "authentication_required",
  "paused",
  "pending_payment",
  "past_due",
] as const

// Card set-ups the member was asked to finish and never did.
const MEMBER_SETUP_AGREEMENT_SOURCES = new Set([
  "legacy_membership_reauthorization_pending",
])
// A purchase whose payment worked but whose renewal set-up failed at checkout.
// Until 23 Sep 2026 that happened to members who paid with a wallet such as
// Link or Revolut Pay, which is our fault, not theirs, so these memberships
// are held open for renewal to be set up instead of being closed.
const PURCHASE_RENEWAL_SETUP_SOURCE = "provider_initial_recurring_setup_pending"
const MEMBER_CARD_STATUSES = new Set(["payment_method_required", "authentication_required"])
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
  | "STUDIO_SIDE_PAYMENT_PROBLEM"
  | "RENEWAL_SETUP_UNFINISHED"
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

export type MembershipLapseAgreement = {
  status: string
  billingMode: string
  source: string | null
}

export function membershipLapseBlockers(input: {
  rule: MembershipLapseRule
  planStatus: string
  // The studio decided not to restart a membership whose renewal set-up failed.
  studioDeclinedRenewalRestart?: boolean
  // A purchase whose renewal was switched off at checkout as a duplicate of an
  // older plan that has since stopped: nothing else renews for the member, so
  // it waits for the studio to restart it or let it end.
  renewalTakeoverAwaitingDecision?: boolean
  openPaymentLinks: number
  agreements: MembershipLapseAgreement[]
  latestBillingAttempt: {
    status: string
    retryDecision: string | null
    errorCode: string | null
  } | null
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
  // Billing Current does not schedule itself (a payment-company subscription,
  // or one being set up or repaired) is never switched off from here. A
  // Current-scheduled agreement can be, but only for a renewal that failed.
  const liveElsewhere = input.agreements.some(
    (agreement) =>
      agreement.status === "PENDING" ||
      agreement.status === "BROKEN" ||
      (agreement.status === "ACTIVE" && agreement.billingMode !== "CURRENT_SCHEDULED")
  )
  const activeSchedule = input.agreements.some(
    (agreement) => agreement.status === "ACTIVE" && agreement.billingMode === "CURRENT_SCHEDULED"
  )
  if (liveElsewhere || (activeSchedule && input.rule !== "RENEWAL_LAPSED")) {
    blockers.push("LIVE_BILLING_AGREEMENT")
  }
  // On today's billing, a failed renewal only closes when the member's card
  // was the reason. A studio account problem fails everyone at once and must
  // be fixed, not turned into a wave of ended memberships.
  const onCurrentBilling = input.agreements.some(
    (agreement) =>
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      (agreement.status === "ACTIVE" || agreement.status === "PAUSED")
  )
  const renewalNeverSetUp =
    input.studioDeclinedRenewalRestart !== true &&
    input.latestBillingAttempt === null &&
    input.agreements.some(
      (agreement) =>
        agreement.billingMode === "CURRENT_SCHEDULED" &&
        agreement.status === "PAUSED" &&
        agreement.source === PURCHASE_RENEWAL_SETUP_SOURCE
    )
  if (
    input.rule === "RENEWAL_LAPSED" &&
    (renewalNeverSetUp || (input.renewalTakeoverAwaitingDecision === true && input.studioDeclinedRenewalRestart !== true))
  ) {
    blockers.push("RENEWAL_SETUP_UNFINISHED")
  } else if (input.rule === "RENEWAL_LAPSED" && onCurrentBilling) {
    const memberSide =
      MEMBER_CARD_STATUSES.has(input.planStatus) ||
      membershipRenewalFailureIsMemberSide(input.latestBillingAttempt) ||
      input.agreements.some(
        (agreement) =>
          agreement.status === "PAUSED" &&
          agreement.source !== null &&
          MEMBER_SETUP_AGREEMENT_SOURCES.has(agreement.source)
      )
    if (!memberSide) blockers.push("STUDIO_SIDE_PAYMENT_PROBLEM")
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

// Renewal was switched off at checkout because an older plan looked like a
// duplicate, and nothing has switched it on since.
function planWasBlockedAsDuplicate(plan: {
  status: string
  source: string | null
  metadata: Prisma.JsonValue | null
  providerBillingAgreements: Array<{ status: string }>
}) {
  if (plan.status !== "manual_review" || plan.source !== "provider_neutral_review") return false
  if (plan.providerBillingAgreements.some((agreement) => ["PENDING", "ACTIVE", "PAUSED", "BROKEN"].includes(agreement.status))) {
    return false
  }
  if (!isRecord(plan.metadata)) return false
  const identities: unknown[] = [plan.metadata.providerBookingRenewalIdentity, plan.metadata.providerCreditRenewalIdentity]
  return identities.some((identity) => isRecord(identity) && identity.activationState === "BLOCKED_DUPLICATE_SCOPE")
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
    providerBillingAgreements: {
      none: {
        OR: [
          { status: { in: ["PENDING", "BROKEN"] } },
          { status: "ACTIVE", billingMode: { not: "CURRENT_SCHEDULED" } },
        ],
      },
    },
    billingAttempts: { none: { status: { in: [...OPEN_BILLING_ATTEMPT_STATUSES] } } },
    sourceMembershipArrangements: { none: openPaymentLinkWhere(now) },
    AND: [
      {
        OR: [
          {
            status: "ending",
            providerBillingAgreements: { none: { status: "ACTIVE" } },
            AND: accessEndedBy(now),
          },
          { status: { in: [...MEMBERSHIP_LAPSE_STUCK_STATUSES] }, AND: accessEndedBy(graceCutoff) },
          {
            status: "active",
            nextChargeAt: { not: null },
            providerBillingAgreements: { none: { status: "ACTIVE" } },
            AND: accessEndedBy(graceCutoff),
          },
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
        studioId: true,
        clientId: true,
        kind: true,
        status: true,
        source: true,
        title: true,
        locationId: true,
        autoRenew: true,
        nextChargeAt: true,
        currentIntervalEnd: true,
        stripeSubscriptionId: true,
        metadata: true,
        providerBillingAgreements: { select: { id: true, status: true, billingMode: true, metadata: true } },
      },
    })
    if (!plan || plan.kind !== "MEMBERSHIP") return { planId, outcome: "not_lapsed" }
    const rule = membershipLapseRule(plan, now)
    if (!rule) return { planId, outcome: "not_lapsed" }
    // A true duplicate (another plan still renews for the member) can close;
    // one left without any renewing plan waits for the studio.
    const renewalTakeoverAwaitingDecision =
      rule === "RENEWAL_LAPSED" &&
      planWasBlockedAsDuplicate(plan) &&
      (
        await loadRecurringScope(tx, {
          where: {
            studioId: plan.studioId,
            clientId: plan.clientId,
            kind: "MEMBERSHIP",
            title: plan.title,
            locationId: plan.locationId,
          },
          excludePlanId: plan.id,
          now,
        })
      ).blockers.length === 0

    const agreementIds = plan.providerBillingAgreements.map((agreement) => agreement.id)
    const [openPaymentLinks, openBillingAttempts, unsettledPaymentOperations, heldFutureBookings, latestBillingAttempt] = await Promise.all([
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
      tx.membershipBillingAttempt.findFirst({
        where: { clientBookingPlanId: plan.id },
        orderBy: [{ billingPeriodStart: "desc" }, { attemptNumber: "desc" }, { createdAt: "desc" }],
        select: { status: true, retryDecision: true, errorCode: true },
      }),
    ])
    const blockers = membershipLapseBlockers({
      rule,
      planStatus: plan.status,
      studioDeclinedRenewalRestart: readRenewalSetupStudioDecision(plan.metadata) === "DO_NOT_RESTART",
      renewalTakeoverAwaitingDecision,
      openPaymentLinks,
      agreements: plan.providerBillingAgreements.map((agreement) => ({
        status: agreement.status,
        billingMode: agreement.billingMode,
        source:
          isRecord(agreement.metadata) && typeof agreement.metadata.source === "string"
            ? agreement.metadata.source
            : null,
      })),
      latestBillingAttempt,
      stripeSubscriptionId: plan.stripeSubscriptionId,
      openBillingAttempts,
      unsettledPaymentOperations,
      heldFutureBookings,
      pauseEndsAt: readPauseEndsAt(plan.metadata),
      now,
    })
    if (blockers.length) return { planId, outcome: "blocked", rule, blockers }
    if (dryRun) return { planId, outcome: "would_close", rule, previousStatus: plan.status }

    // Switch the membership's Current-scheduled billing off with it, so a late
    // card update cannot restart or charge a membership that has ended.
    const cancelledAgreementIds = plan.providerBillingAgreements
      .filter(
        (agreement) =>
          agreement.billingMode === "CURRENT_SCHEDULED" &&
          (agreement.status === "PAUSED" || agreement.status === "ACTIVE")
      )
      .map((agreement) => agreement.id)
    if (cancelledAgreementIds.length) {
      await tx.providerBillingAgreement.updateMany({
        where: {
          id: { in: cancelledAgreementIds },
          billingMode: "CURRENT_SCHEDULED",
          status: { in: ["PAUSED", "ACTIVE"] },
        },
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
            cancelledAgreementIds,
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
