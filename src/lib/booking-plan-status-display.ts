// How a client's memberships and packs are labelled and ordered on the studio
// client page. Plans that need someone to act come first, then current ones,
// then ones that are ending, then finished ones, so nothing that needs
// attention is hidden behind "Show more".

export type BookingPlanStatusTone = "success" | "warning" | "secondary"

const NEEDS_ATTENTION_STATUSES = new Set([
  "manual_review",
  "payment_method_required",
  "authentication_required",
  "past_due",
  "pending_payment",
  "paused",
  "billing",
])

const FINISHED_STATUSES = new Set(["expired", "cancelled", "canceled", "ended"])

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  ending: "Ending",
  manual_review: "Needs review",
  payment_method_required: "Card needed",
  authentication_required: "Card check needed",
  past_due: "Payment overdue",
  pending_payment: "Awaiting payment",
  paused: "Renewal paused",
  billing: "Renewing now",
  expired: "Ended",
  cancelled: "Cancelled",
  canceled: "Cancelled",
  ended: "Ended",
}

export function bookingPlanNeedsAttention(status: string) {
  return NEEDS_ATTENTION_STATUSES.has(status)
}

export function bookingPlanIsFinished(status: string) {
  return FINISHED_STATUSES.has(status)
}

export function bookingPlanStatusLabel(status: string) {
  return STATUS_LABELS[status] || status.replaceAll("_", " ")
}

export function bookingPlanStatusTone(status: string): BookingPlanStatusTone {
  if (status === "active") return "success"
  if (NEEDS_ATTENTION_STATUSES.has(status)) return "warning"
  return "secondary"
}

function bookingPlanStatusRank(status: string) {
  if (NEEDS_ATTENTION_STATUSES.has(status)) return 0
  if (status === "active") return 1
  if (status === "ending") return 2
  if (FINISHED_STATUSES.has(status)) return 4
  return 3
}

export function sortBookingPlansForDisplay<T extends { status: string; createdAt?: string | null }>(plans: T[]) {
  return plans
    .map((plan, index) => ({ plan, index }))
    .sort((a, b) => {
      const rank = bookingPlanStatusRank(a.plan.status) - bookingPlanStatusRank(b.plan.status)
      if (rank !== 0) return rank
      const aTime = a.plan.createdAt ? new Date(a.plan.createdAt).getTime() : NaN
      const bTime = b.plan.createdAt ? new Date(b.plan.createdAt).getTime() : NaN
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) return bTime - aTime
      return a.index - b.index
    })
    .map(({ plan }) => plan)
}
