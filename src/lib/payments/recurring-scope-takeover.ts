import { Prisma } from "@prisma/client"

// Kept free of "@/" imports: the checkout settlement code that uses it is also
// loaded by tests that run without path aliases.

// When a member buys a membership (or an auto-refilling pack) again, an older
// one of the same kind may still be on their account. Only one of them may
// renew, so the member is never charged twice for the same thing.
//
// Until Dec 2026 any older plan that was not finished counted, including one
// the member had cancelled ("ending") and one whose renewal had already failed
// ("paused", "manual_review", card needed). Those can never charge again on
// their own, yet they switched renewal off on the new purchase for good: 7
// Reformed members paid for a membership that silently never renewed.
//
// Now each older plan is sorted into one of three:
// - BLOCKS: it is still renewing (or a payment for it is being taken), so the
//   new purchase must not renew as well. Staff review it, as before.
// - REPLACEABLE: its renewal has stopped and nothing is in flight. The new
//   purchase takes over: the old plan's billing is switched off for good, so a
//   late card update can never restart it alongside the new one.
// - IGNORED: it will not renew and needs nothing (cancelled by the member,
//   finished, or never set to renew).

export const SCOPE_RENEWING_STATUSES = ["active", "pending_payment", "billing"] as const
export const SCOPE_STOPPED_RENEWAL_STATUSES = [
  "paused",
  "manual_review",
  "payment_method_required",
  "authentication_required",
] as const
export const SCOPE_CANDIDATE_STATUSES = [...SCOPE_RENEWING_STATUSES, ...SCOPE_STOPPED_RENEWAL_STATUSES, "ending"]

const OPEN_BILLING_ATTEMPT_STATUSES = ["SCHEDULED", "PROCESSING"] as const
// Only operations that move money count; a stale card set-up step cannot
// charge anyone.
const MONEY_OPERATION_TYPES = [
  "CREATE_PAYMENT",
  "CONFIRM_PAYMENT",
  "CAPTURE_PAYMENT",
  "CHARGE_SAVED_METHOD",
  "CREATE_REFUND",
  "CREATE_SUBSCRIPTION",
] as const
const UNSETTLED_OPERATION_STATUSES = [
  "RESERVED",
  "IN_PROGRESS",
  "REQUIRES_ACTION",
  "RETRYABLE_FAILED",
  "OUTCOME_UNKNOWN",
] as const

export type ScopeCandidateRole = "BLOCKS" | "REPLACEABLE" | "IGNORED"

// The same two rules as membership-lapse-closure.ts.
function accessEndsAt(plan: { currentIntervalEnd: Date | null; nextChargeAt: Date | null }) {
  const times = [plan.currentIntervalEnd, plan.nextChargeAt]
    .filter((value): value is Date => value instanceof Date && !Number.isNaN(value.getTime()))
    .map((value) => value.getTime())
  return times.length ? new Date(Math.max(...times)) : null
}

function openPaymentLinkWhere(now: Date): Prisma.MembershipArrangementWhereInput {
  return {
    OR: [{ status: "PROCESSING" }, { status: { in: ["READY", "OPENED"] }, expiresAt: { gt: now } }],
  }
}

export type ScopeCandidateFacts = {
  status: string
  autoRenew: boolean
  source: string | null
  stripeSubscriptionId: string | null
  metadata: Prisma.JsonValue | null
  agreements: Array<{ status: string; billingMode: string }>
  openBillingAttempts: number
  unsettledPaymentOperations: number
  openPaymentLinks: number
  heldFutureBookings: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function ownsRenewalIntent(metadata: Prisma.JsonValue | null) {
  if (!isRecord(metadata)) return false
  return [metadata.providerBookingRenewalIdentity, metadata.providerCreditRenewalIdentity].some(
    (identity) => isRecord(identity) && identity.intentOwner === true
  )
}

/** Pure: how an older plan in the same scope affects a new purchase. */
export function classifyRecurringScopeCandidate(plan: ScopeCandidateFacts): ScopeCandidateRole {
  if (plan.status === "ending") {
    // Cancelled by the member. Our own renewals never restart from here; only
    // a subscription the payment company still runs (older Stripe
    // memberships, which a member can resume there) could charge again.
    const providerSubscriptionLive =
      Boolean(plan.stripeSubscriptionId?.trim()) ||
      plan.agreements.some(
        (agreement) =>
          agreement.billingMode !== "CURRENT_SCHEDULED" && ["PENDING", "ACTIVE", "PAUSED"].includes(agreement.status)
      )
    return providerSubscriptionLive ? "BLOCKS" : "IGNORED"
  }
  const renewing = (SCOPE_RENEWING_STATUSES as readonly string[]).includes(plan.status)
  const stopped = (SCOPE_STOPPED_RENEWAL_STATUSES as readonly string[]).includes(plan.status)
  if (!renewing && !stopped) return "IGNORED"

  const renewalSignal =
    plan.autoRenew ||
    plan.source === "provider_neutral_setup" ||
    ownsRenewalIntent(plan.metadata) ||
    plan.agreements.some((agreement) => ["PENDING", "ACTIVE", "PAUSED", "BROKEN"].includes(agreement.status))
  if (renewing) return renewalSignal ? "BLOCKS" : "IGNORED"

  // A stopped plan with money or billing still moving is left alone: closing
  // it could strand a payment, so the new purchase waits for staff instead.
  const inFlight =
    plan.openBillingAttempts > 0 ||
    plan.unsettledPaymentOperations > 0 ||
    plan.openPaymentLinks > 0 ||
    plan.heldFutureBookings > 0 ||
    Boolean(plan.stripeSubscriptionId?.trim()) ||
    plan.agreements.some(
      (agreement) =>
        agreement.status === "PENDING" ||
        agreement.status === "BROKEN" ||
        (agreement.status === "ACTIVE" && agreement.billingMode !== "CURRENT_SCHEDULED")
    )
  if (inFlight) return "BLOCKS"
  return renewalSignal ? "REPLACEABLE" : "IGNORED"
}

export type LoadedScopeCandidate = ScopeCandidateFacts & {
  id: string
  kind: string
  locationId: string | null
  currentIntervalEnd: Date | null
  nextChargeAt: Date | null
  agreementIds: string[]
}

const candidateSelect = {
  id: true,
  kind: true,
  locationId: true,
  status: true,
  autoRenew: true,
  source: true,
  stripeSubscriptionId: true,
  metadata: true,
  currentIntervalEnd: true,
  nextChargeAt: true,
  title: true,
  description: true,
  pricePerCycle: true,
  currency: true,
  billingInterval: true,
  billingIntervalCount: true,
  creditsPerInterval: true,
  providerBillingAgreements: { select: { id: true, status: true, billingMode: true } },
} satisfies Prisma.ClientBookingPlanSelect

export type ScopeCandidateRow = Prisma.ClientBookingPlanGetPayload<{ select: typeof candidateSelect }>

/**
 * Loads the older plans in a purchase's scope and sorts them. `where` gives
 * the scope (client, kind, location, title); `matches` can narrow it further
 * in code (for example by the membership's terms).
 */
export async function loadRecurringScope(
  tx: Prisma.TransactionClient,
  input: {
    where: Prisma.ClientBookingPlanWhereInput
    excludePlanId?: string | null
    matches?: (plan: ScopeCandidateRow) => boolean
    now: Date
  }
) {
  const rows = await tx.clientBookingPlan.findMany({
    where: {
      ...input.where,
      status: { in: [...SCOPE_CANDIDATE_STATUSES] },
      ...(input.excludePlanId ? { id: { not: input.excludePlanId } } : {}),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: candidateSelect,
  })
  const inScope = input.matches ? rows.filter(input.matches) : rows
  const loaded: Array<LoadedScopeCandidate & { role: ScopeCandidateRole }> = []
  for (const row of inScope) {
    const agreementIds = row.providerBillingAgreements.map((agreement) => agreement.id)
    const [openBillingAttempts, unsettledPaymentOperations, openPaymentLinks, heldFutureBookings] = await Promise.all([
      tx.membershipBillingAttempt.count({
        where: { clientBookingPlanId: row.id, status: { in: [...OPEN_BILLING_ATTEMPT_STATUSES] } },
      }),
      agreementIds.length
        ? tx.paymentOperation.count({
            where: {
              providerBillingAgreementId: { in: agreementIds },
              type: { in: [...MONEY_OPERATION_TYPES] },
              status: { in: [...UNSETTLED_OPERATION_STATUSES] },
            },
          })
        : Promise.resolve(0),
      tx.membershipArrangement.count({ where: { existingPlanId: row.id, ...openPaymentLinkWhere(input.now) } }),
      tx.clientCreditLedger.count({
        where: {
          clientBookingPlanId: row.id,
          reason: "membership_future_booking",
          booking: { status: { in: ["PENDING", "CONFIRMED"] }, classSession: { startTime: { gt: input.now } } },
        },
      }),
    ])
    const facts: LoadedScopeCandidate = {
      id: row.id,
      kind: row.kind,
      locationId: row.locationId,
      status: row.status,
      autoRenew: row.autoRenew,
      source: row.source,
      stripeSubscriptionId: row.stripeSubscriptionId,
      metadata: row.metadata,
      currentIntervalEnd: row.currentIntervalEnd,
      nextChargeAt: row.nextChargeAt,
      agreements: row.providerBillingAgreements.map((agreement) => ({
        status: agreement.status,
        billingMode: agreement.billingMode,
      })),
      agreementIds,
      openBillingAttempts,
      unsettledPaymentOperations,
      openPaymentLinks,
      heldFutureBookings,
    }
    loaded.push({ ...facts, role: classifyRecurringScopeCandidate(facts) })
  }
  return {
    blockers: loaded.filter((plan) => plan.role === "BLOCKS"),
    replaceable: loaded.filter((plan) => plan.role === "REPLACEABLE"),
  }
}

/**
 * Switches an older plan's renewal off for good because a newer purchase of
 * the same thing now renews instead. A membership keeps the access it already
 * paid for ("ending") and closes when that runs out; a pack keeps its credits.
 * Never charges or refunds anything.
 */
export async function stopReplacedRecurringPlan(
  tx: Prisma.TransactionClient,
  input: { planId: string; replacedByPlanId: string; now: Date }
) {
  // Same lock order as cancellation and the renewal workers.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`)
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${input.planId} FOR UPDATE`
  )
  const plan = await tx.clientBookingPlan.findUnique({
    where: { id: input.planId },
    select: {
      id: true,
      kind: true,
      status: true,
      autoRenew: true,
      nextChargeAt: true,
      currentIntervalEnd: true,
      cancelledAt: true,
      metadata: true,
      providerBillingAgreements: { select: { id: true, status: true, billingMode: true } },
    },
  })
  if (!plan || !(SCOPE_STOPPED_RENEWAL_STATUSES as readonly string[]).includes(plan.status)) return false

  const cancelledAgreementIds = plan.providerBillingAgreements
    .filter(
      (agreement) =>
        agreement.billingMode === "CURRENT_SCHEDULED" && (agreement.status === "ACTIVE" || agreement.status === "PAUSED")
    )
    .map((agreement) => agreement.id)
  if (cancelledAgreementIds.length) {
    await tx.providerBillingAgreement.updateMany({
      where: { id: { in: cancelledAgreementIds }, billingMode: "CURRENT_SCHEDULED", status: { in: ["ACTIVE", "PAUSED"] } },
      data: { status: "CANCELED", canceledAt: input.now, effectiveUntil: input.now, cancelAtPeriodEnd: false },
    })
  }
  // Access the member paid for runs to the end of the current period; a
  // later retry date is not paid time.
  const accessEnd = plan.currentIntervalEnd || accessEndsAt(plan)
  const status =
    plan.kind === "MEMBERSHIP" ? (accessEnd && accessEnd > input.now ? "ending" : "expired") : "cancelled"
  const metadata = isRecord(plan.metadata) ? { ...plan.metadata } : {}
  await tx.clientBookingPlan.update({
    where: { id: plan.id },
    data: {
      status,
      autoRenew: false,
      nextChargeAt: status === "ending" ? accessEnd : null,
      cancelledAt: plan.cancelledAt || input.now,
      billingFailureMessage: null,
      metadata: {
        ...metadata,
        scopeTakeover: {
          replacedAt: input.now.toISOString(),
          replacedByPlanId: input.replacedByPlanId,
          previousStatus: plan.status,
          previousAutoRenew: plan.autoRenew,
          previousNextChargeAt: plan.nextChargeAt?.toISOString() || null,
          cancelledAgreementIds,
        },
      } as Prisma.InputJsonObject,
    },
  })
  return true
}
