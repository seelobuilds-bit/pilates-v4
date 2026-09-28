// Where a membership stands with a pause, worked out from the plan row alone so
// the studio's client page, the member's account and the pause actions agree.
// Safe to import in the browser: no server-only imports.
//
// - "scheduled": the member (or studio) chose a future period to skip, stored in
//   metadata.membershipPause until the renewal run reaches it.
// - "in_progress": the renewal run skipped the current period. Only renewals on
//   CURRENT's own schedule leave a marker (metadata.providerMembershipPauseApplied)
//   that matches the current period, so older Stripe-billed memberships never show
//   an in-progress pause.

export type MembershipPauseStatus =
  | { state: "none" }
  | { state: "scheduled"; intervalStart: string; intervalEnd: string }
  | { state: "in_progress"; intervalStart: string; intervalEnd: string }

export type MembershipPauseStatePlan = {
  kind: string
  status: string
  autoRenew: boolean
  currentIntervalStart: Date | string | null
  currentIntervalEnd: Date | string | null
  metadata?: unknown
}

const NONE: MembershipPauseStatus = { state: "none" }
const SCHEDULED_PAUSE_PLAN_STATUSES = new Set(["active", "pending_payment"])

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function toDate(value: unknown): Date | null {
  if (!(value instanceof Date) && typeof value !== "string") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function resolveMembershipPauseStatus(
  plan: MembershipPauseStatePlan,
  now: Date = new Date()
): MembershipPauseStatus {
  if (plan.kind !== "MEMBERSHIP" || !plan.autoRenew) return NONE
  const metadata = record(plan.metadata)

  const applied = record(metadata?.providerMembershipPauseApplied)
  if (applied && plan.status === "active" && !applied.endedEarlyAt) {
    const start = toDate(applied.intervalStart)
    const end = toDate(applied.intervalEnd)
    const currentStart = toDate(plan.currentIntervalStart)
    const currentEnd = toDate(plan.currentIntervalEnd)
    if (
      start &&
      end &&
      currentStart &&
      currentEnd &&
      start.getTime() === currentStart.getTime() &&
      end.getTime() === currentEnd.getTime() &&
      now.getTime() < end.getTime()
    ) {
      return { state: "in_progress", intervalStart: start.toISOString(), intervalEnd: end.toISOString() }
    }
  }

  const scheduled = record(metadata?.membershipPause)
  if (scheduled && SCHEDULED_PAUSE_PLAN_STATUSES.has(plan.status)) {
    const start = toDate(scheduled.intervalStart)
    const end = toDate(scheduled.intervalEnd)
    if (start && end && end.getTime() > start.getTime() && end.getTime() > now.getTime()) {
      return { state: "scheduled", intervalStart: start.toISOString(), intervalEnd: end.toISOString() }
    }
  }

  return NONE
}

/** The period a restart today would start, so both confirmations quote the same dates. */
export function resolveRestartPeriodEnd(input: {
  restartAt: Date
  billingInterval: string | null
  billingIntervalCount: number | null
}) {
  const count = Number(input.billingIntervalCount)
  if (!Number.isFinite(count) || count <= 0) return null
  const end = new Date(input.restartAt)
  if (input.billingInterval === "month") {
    end.setMonth(end.getMonth() + Math.round(count))
    return end
  }
  if (input.billingInterval === "week") {
    end.setDate(end.getDate() + Math.round(count) * 7)
    return end
  }
  return null
}
