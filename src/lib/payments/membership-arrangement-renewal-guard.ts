import type { Prisma } from "@prisma/client"

// While a payment link that replaces a membership is being paid, or has been
// paid but not finished (for example it went to a studio check, or a late
// payment landed on an expired link), the old membership must not be renewed
// or retried: the member would pay twice for the same period. A COMPLETED
// link has already closed the old membership, so it needs no hold.

function holdingLinkConditions(): Prisma.MembershipArrangementWhereInput[] {
  return [
    { status: "PROCESSING" },
    {
      status: { in: ["MANUAL_REVIEW", "EXPIRED", "CANCELLED", "READY", "OPENED"] },
      payment: { is: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] } } },
    },
  ]
}

/** For `sourceMembershipArrangements: { none: … }` on the plan a renewal would charge. */
export const replacingLinkHoldsRenewalWhere: Prisma.MembershipArrangementWhereInput = {
  OR: holdingLinkConditions(),
}

/** Links that block staff retries and early restarts: holding ones, plus unused links that can still be paid. */
export function openReplacingPaymentLinkWhere(planId: string, now: Date): Prisma.MembershipArrangementWhereInput {
  return {
    existingPlanId: planId,
    OR: [...holdingLinkConditions(), { status: { in: ["READY", "OPENED"] }, expiresAt: { gt: now } }],
  }
}
