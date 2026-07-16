type MembershipCreditDisplayPlan = {
  creditsPerInterval: number | null
  creditsUsedInInterval: number
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
}

type MembershipCreditDisplayGrant = {
  status: string
  remainingCredits: number
  startsAt: Date
  expiresAt: Date | null
  payment: {
    amount: number
    currency: string
    status: string
    refunds?: Array<{
      amountMinor: number
      currency: string
      status: string
    }>
  } | null
}

function getLegacyMembershipRemainingCredits(plan: MembershipCreditDisplayPlan) {
  return Math.max(0, (plan.creditsPerInterval || 0) - plan.creditsUsedInInterval)
}

function overlapsCurrentMembershipInterval(
  plan: MembershipCreditDisplayPlan,
  grant: MembershipCreditDisplayGrant,
  now: Date
) {
  if (plan.currentIntervalStart && grant.startsAt < plan.currentIntervalStart) return false
  if (plan.currentIntervalEnd && grant.startsAt >= plan.currentIntervalEnd) return false

  if (!plan.currentIntervalStart && !plan.currentIntervalEnd) {
    return grant.startsAt <= now && (!grant.expiresAt || grant.expiresAt > now)
  }

  return !plan.currentIntervalStart || !grant.expiresAt || grant.expiresAt > plan.currentIntervalStart
}

function normalizeCurrency(value: string) {
  return value.trim().toLowerCase()
}

function isMembershipGrantPaymentEligible(
  payment: MembershipCreditDisplayGrant["payment"]
) {
  if (payment === null) return true
  if (payment.status !== "SUCCEEDED" && payment.status !== "PARTIALLY_REFUNDED") {
    return false
  }

  const refunds = payment.refunds || []
  if (
    refunds.some((refund) =>
      refund.status === "REQUESTING" ||
      refund.status === "PENDING" ||
      refund.status === "REQUIRES_ACTION"
    )
  ) {
    return false
  }

  const paymentCurrency = normalizeCurrency(payment.currency)
  if (!paymentCurrency || !Number.isFinite(payment.amount) || payment.amount < 0) {
    return false
  }
  const succeededRefunds = refunds.filter((refund) => refund.status === "SUCCEEDED")
  if (
    succeededRefunds.some(
      (refund) =>
        !Number.isFinite(refund.amountMinor) ||
        refund.amountMinor < 0 ||
        normalizeCurrency(refund.currency) !== paymentCurrency
    )
  ) {
    return false
  }

  // Payment compatibility fields are updated transactionally in the normal
  // path, but Stripe/webhook reconciliation can briefly expose a succeeded full
  // refund before Payment.status becomes REFUNDED. Match booking's locked spend
  // check and fail closed on the authoritative refund sum during that window.
  const succeededRefundMinor = succeededRefunds.reduce(
    (sum, refund) => sum + Math.round(refund.amountMinor),
    0
  )
  const paymentAmountMinor = Math.max(0, Math.round(payment.amount))
  const hasFullRefundEvidence = paymentAmountMinor === 0
    ? succeededRefundMinor > 0
    : succeededRefundMinor >= paymentAmountMinor
  return !hasFullRefundEvidence
}

export function resolveMembershipRemainingCredits(input: {
  plan: MembershipCreditDisplayPlan
  currentGrants: MembershipCreditDisplayGrant[]
  now?: Date
}) {
  const fallback = getLegacyMembershipRemainingCredits(input.plan)
  const now = input.now || new Date()
  const currentGrants = input.currentGrants.filter((grant) =>
    overlapsCurrentMembershipInterval(input.plan, grant, now)
  )

  // Older plans may not have a linked grant. Keep their existing counter-based
  // display until their next grant-backed renewal rather than incorrectly showing 0.
  if (currentGrants.length === 0) {
    return fallback
  }

  // Once current-period grants exist they are authoritative. Sum only usable
  // grants so a refunded retry cannot shadow a valid replacement payment for
  // the same interval, then cap at the plan's interval allowance.
  const remainingCredits = currentGrants.reduce((sum, currentGrant) => {
    const isUsable =
      currentGrant.status === "ACTIVE" &&
      isMembershipGrantPaymentEligible(currentGrant.payment) &&
      currentGrant.remainingCredits > 0 &&
      currentGrant.startsAt <= now &&
      (!currentGrant.expiresAt || currentGrant.expiresAt > now)
    return isUsable ? sum + Math.max(0, currentGrant.remainingCredits) : sum
  }, 0)

  const intervalLimit = input.plan.creditsPerInterval || 0
  return intervalLimit > 0
    ? Math.min(intervalLimit, remainingCredits)
    : remainingCredits
}
