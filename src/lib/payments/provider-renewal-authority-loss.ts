import { resolveMembershipBillingPeriodEnd } from "../membership-dunning"

export const RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES = [
  "RESERVED",
  "IN_PROGRESS",
  "REQUIRES_ACTION",
  "RETRYABLE_FAILED",
  "OUTCOME_UNKNOWN",
] as const

export type RenewalAuthorityLossReservationTarget = Readonly<{
  agreementId: string
  studioId: string
  clientId: string
  planId: string
  intervalStart: Date
  intervalEnd: Date
}>

export type RenewalAuthorityLossReservationCandidate = Readonly<{
  agreementId: string
  billingMode: string
  currentPeriodEnd: Date | null
  hasOpenProviderOperation: boolean
  hasScheduledOrProcessingAttempt: boolean
  plan: {
    id: string
    studioId: string
    clientId: string
    kind: string
    status: string
    nextChargeAt: Date | null
    currentIntervalEnd: Date | null
    billingInterval: string | null
    billingIntervalCount: number | null
  } | null
  latestIncompleteAttempt?: {
    status: string
    billingPeriodStart: Date
    billingPeriodEnd: Date | null
    retryDecision: string | null
  } | null
}>

const PRESERVED_RETRY_DECISIONS = new Set([
  "RETRY_SCHEDULED",
  "RETRY_WINDOW_SKIPPED",
  "PROVIDER_OUTCOME_UNKNOWN",
])

/**
 * Chooses one exact unpaid membership period after renewal authority is
 * definitively removed. Anything still runnable or provider-ambiguous is left
 * alone so a later settlement/retry cannot race a booking cancellation.
 */
export function renewalAuthorityLossReservationTarget(
  input: RenewalAuthorityLossReservationCandidate
): RenewalAuthorityLossReservationTarget | null {
  const plan = input.plan
  if (
    input.billingMode !== "CURRENT_SCHEDULED" ||
    !plan ||
    plan.kind !== "MEMBERSHIP" ||
    input.hasOpenProviderOperation ||
    input.hasScheduledOrProcessingAttempt
  ) {
    return null
  }

  const incompleteAttempt = input.latestIncompleteAttempt || null
  if (
    plan.status !== "active" &&
    incompleteAttempt?.retryDecision &&
    PRESERVED_RETRY_DECISIONS.has(incompleteAttempt.retryDecision)
  ) {
    return null
  }

  // Active plans have a future renewal boundary on the plan. For a plan that
  // has already failed, the attempt owns the exact unpaid period; nextChargeAt
  // may instead contain a retry timestamp and must not be used as its start.
  const attemptOwnsPeriod = plan.status !== "active" && Boolean(incompleteAttempt)
  const intervalStart = attemptOwnsPeriod
    ? incompleteAttempt!.billingPeriodStart
    : plan.nextChargeAt || input.currentPeriodEnd || plan.currentIntervalEnd
  if (!intervalStart) return null

  const attemptEnd =
    attemptOwnsPeriod &&
    incompleteAttempt?.billingPeriodEnd &&
    incompleteAttempt.billingPeriodEnd > intervalStart
      ? incompleteAttempt.billingPeriodEnd
      : null
  const intervalEnd =
    attemptEnd ||
    resolveMembershipBillingPeriodEnd({
      billingPeriodStart: intervalStart,
      billingInterval: plan.billingInterval,
      billingIntervalCount: plan.billingIntervalCount,
    })
  if (!intervalEnd || intervalEnd <= intervalStart) return null

  return {
    agreementId: input.agreementId,
    studioId: plan.studioId,
    clientId: plan.clientId,
    planId: plan.id,
    intervalStart,
    intervalEnd,
  }
}

/**
 * A corrupt duplicate active agreement must never cause the same plan to be
 * cancelled across conflicting periods. Identical duplicates collapse; a
 * conflicting window fails closed and is omitted for manual review.
 */
export function dedupeRenewalAuthorityLossReservationTargets(
  targets: RenewalAuthorityLossReservationTarget[]
) {
  const byPlan = new Map<
    string,
    RenewalAuthorityLossReservationTarget | null
  >()
  for (const target of targets) {
    const existing = byPlan.get(target.planId)
    if (existing === undefined) {
      byPlan.set(target.planId, target)
      continue
    }
    if (
      existing === null ||
      existing.studioId !== target.studioId ||
      existing.clientId !== target.clientId ||
      existing.intervalStart.getTime() !== target.intervalStart.getTime() ||
      existing.intervalEnd.getTime() !== target.intervalEnd.getTime()
    ) {
      byPlan.set(target.planId, null)
    }
  }
  return [...byPlan.values()].filter(
    (target): target is RenewalAuthorityLossReservationTarget => target !== null
  )
}
