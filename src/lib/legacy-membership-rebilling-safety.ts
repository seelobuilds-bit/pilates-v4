import {
  MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
  MEMBERSHIP_RETRY_WINDOW_HOURS,
  membershipRetryScheduledAt,
  type MembershipBillingAttemptNumber,
} from "./membership-dunning"

const HOUR_MS = 60 * 60 * 1000

export const LEGACY_MEMBERSHIP_REBILLING_QUARANTINE_MESSAGE =
  "Automatic renewal was quarantined because its due date or retry history could not be proven safe. No charge was attempted; studio review is required."

export type LegacyMembershipRetryLineage = Readonly<{
  intervalStart: Date
  failedAttempts: 1 | 2 | 3
  firstFailedAt: Date
  lastFailedAt: Date
  nextRetryAt: Date
  lastFailureMessage: string
}>

export type LegacyMembershipRebillingSafetyReason =
  | "STATUS_NOT_AUTOMATICALLY_BILLABLE"
  | "DUE_DATE_MISSING"
  | "NOT_DUE"
  | "AGED_BEYOND_WINDOW"
  | "ACTIVE_RETRY_STATE_PRESENT"
  | "RETRY_LINEAGE_MISSING_OR_INVALID"

export type LegacyMembershipRebillingChargeIdentity = Readonly<{
  billingKind: "INITIAL" | "RETRY"
  dueAt: Date
  intervalStart: Date
  attemptNumber: MembershipBillingAttemptNumber
}>

export type LegacyMembershipRebillingSafety =
  | (LegacyMembershipRebillingChargeIdentity & {
      eligible: true
      quarantine: false
      reason: "ELIGIBLE"
      retryLineage: LegacyMembershipRetryLineage | null
    })
  | {
      eligible: false
      quarantine: boolean
      reason: LegacyMembershipRebillingSafetyReason
      dueAt: Date | null
    }

type LegacyMembershipRebillingPlanState = Readonly<{
  status: string
  nextChargeAt: Date | null
  currentIntervalEnd?: Date | null
  failedBillingAt?: Date | null
  metadata?: unknown
}>

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function canonicalDate(value: unknown) {
  if (typeof value !== "string") return null
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) return null
  return parsed
}

function sameInstant(left: Date | null | undefined, right: Date) {
  return Boolean(left && left.getTime() === right.getTime())
}

function hasRetryStateContainer(metadata: unknown) {
  return (
    isRecord(metadata) &&
    Object.prototype.hasOwnProperty.call(metadata, "membershipRebilling")
  )
}

export function readExactLegacyMembershipRetryLineage(input: {
  plan: LegacyMembershipRebillingPlanState
  now: Date
}): LegacyMembershipRetryLineage | null {
  if (
    !isRecord(input.plan.metadata) ||
    !isRecord(input.plan.metadata.membershipRebilling)
  ) {
    return null
  }

  const state = input.plan.metadata.membershipRebilling
  const intervalStart = canonicalDate(state.intervalStart)
  const firstFailedAt = canonicalDate(state.firstFailedAt)
  const lastFailedAt = canonicalDate(state.lastFailedAt)
  const nextRetryAt = canonicalDate(state.nextRetryAt)
  const failedAttempts = Number(state.failedAttempts)
  const lastFailureMessage =
    typeof state.lastFailureMessage === "string"
      ? state.lastFailureMessage.trim()
      : ""

  if (
    !intervalStart ||
    !firstFailedAt ||
    !lastFailedAt ||
    !nextRetryAt ||
    !Number.isSafeInteger(failedAttempts) ||
    failedAttempts < 1 ||
    failedAttempts >= MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS ||
    state.finalFailureAt !== null ||
    !lastFailureMessage
  ) {
    return null
  }

  const nextAttemptNumber = (failedAttempts + 1) as 2 | 3 | 4
  const expectedRetryAt = membershipRetryScheduledAt(
    firstFailedAt,
    nextAttemptNumber
  )
  if (
    !sameInstant(input.plan.currentIntervalEnd, intervalStart) ||
    !sameInstant(input.plan.failedBillingAt, firstFailedAt) ||
    !sameInstant(input.plan.nextChargeAt, nextRetryAt) ||
    nextRetryAt.getTime() !== expectedRetryAt.getTime() ||
    intervalStart.getTime() > firstFailedAt.getTime() ||
    firstFailedAt.getTime() > lastFailedAt.getTime() ||
    lastFailedAt.getTime() >= nextRetryAt.getTime() ||
    lastFailedAt.getTime() > input.now.getTime()
  ) {
    return null
  }

  return {
    intervalStart,
    failedAttempts: failedAttempts as 1 | 2 | 3,
    firstFailedAt,
    lastFailedAt,
    nextRetryAt,
    lastFailureMessage,
  }
}

function assessDueWindow(input: {
  dueAt: Date | null
  now: Date
  windowHours: number
  billingKind: "INITIAL" | "RETRY"
  intervalStart: Date | null
  attemptNumber: MembershipBillingAttemptNumber
  retryLineage: LegacyMembershipRetryLineage | null
}): LegacyMembershipRebillingSafety {
  if (!input.dueAt || !input.intervalStart) {
    return {
      eligible: false,
      quarantine: true,
      reason: "DUE_DATE_MISSING",
      dueAt: input.dueAt,
    }
  }
  if (input.dueAt.getTime() > input.now.getTime()) {
    return {
      eligible: false,
      quarantine: false,
      reason: "NOT_DUE",
      dueAt: input.dueAt,
    }
  }
  const windowHours = Number.isSafeInteger(input.windowHours)
    ? input.windowHours
    : 0
  const oldestPermittedDueAt =
    input.now.getTime() - Math.max(0, windowHours) * HOUR_MS
  if (windowHours <= 0 || input.dueAt.getTime() < oldestPermittedDueAt) {
    return {
      eligible: false,
      quarantine: true,
      reason: "AGED_BEYOND_WINDOW",
      dueAt: input.dueAt,
    }
  }
  return {
    eligible: true,
    quarantine: false,
    reason: "ELIGIBLE",
    billingKind: input.billingKind,
    dueAt: input.dueAt,
    intervalStart: input.intervalStart,
    attemptNumber: input.attemptNumber,
    retryLineage: input.retryLineage,
  }
}

/**
 * Fail-closed charging gate for the historical Stripe scheduler.
 *
 * Initial charges age from the membership renewal boundary. Retries age from
 * their exact day-3/5/7 scheduled retry, so a legitimate retry is not confused
 * with an arrears catch-up for the older unpaid membership period.
 */
export function assessLegacyMembershipRebillingSafety(input: {
  plan: LegacyMembershipRebillingPlanState
  now: Date
  initialDueWindowHours: number
}): LegacyMembershipRebillingSafety {
  const status = input.plan.status.trim().toLowerCase()
  if (!new Set(["active", "billing", "pending_payment"]).has(status)) {
    return {
      eligible: false,
      quarantine: false,
      reason: "STATUS_NOT_AUTOMATICALLY_BILLABLE",
      dueAt: input.plan.nextChargeAt,
    }
  }

  const hasRetryState = hasRetryStateContainer(input.plan.metadata)
  const requiresRetryLineage =
    status === "pending_payment" ||
    Boolean(input.plan.failedBillingAt) ||
    hasRetryState

  if (status === "active" && requiresRetryLineage) {
    return {
      eligible: false,
      quarantine: true,
      reason: "ACTIVE_RETRY_STATE_PRESENT",
      dueAt: input.plan.nextChargeAt,
    }
  }

  if (requiresRetryLineage) {
    const retryLineage = readExactLegacyMembershipRetryLineage({
      plan: input.plan,
      now: input.now,
    })
    if (!retryLineage) {
      return {
        eligible: false,
        quarantine: true,
        reason: "RETRY_LINEAGE_MISSING_OR_INVALID",
        dueAt: input.plan.nextChargeAt,
      }
    }
    return assessDueWindow({
      dueAt: retryLineage.nextRetryAt,
      now: input.now,
      windowHours: MEMBERSHIP_RETRY_WINDOW_HOURS,
      billingKind: "RETRY",
      intervalStart: retryLineage.intervalStart,
      attemptNumber: (retryLineage.failedAttempts + 1) as 2 | 3 | 4,
      retryLineage,
    })
  }

  return assessDueWindow({
    dueAt: input.plan.nextChargeAt,
    now: input.now,
    windowHours: input.initialDueWindowHours,
    billingKind: "INITIAL",
    intervalStart: input.plan.nextChargeAt,
    attemptNumber: 1,
    retryLineage: null,
  })
}

export function sameLegacyMembershipRebillingChargeIdentity(
  left: LegacyMembershipRebillingSafety,
  right: LegacyMembershipRebillingSafety
) {
  return Boolean(
    left.eligible &&
      right.eligible &&
      left.billingKind === right.billingKind &&
      left.attemptNumber === right.attemptNumber &&
      left.dueAt.getTime() === right.dueAt.getTime() &&
      left.intervalStart.getTime() === right.intervalStart.getTime()
  )
}
