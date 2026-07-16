type MembershipCreditDisplayPlan = {
  creditsPerInterval: number | null
  creditsUsedInInterval: number
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
}

type MembershipCreditDisplayGrant = {
  status: string
  totalCredits?: number
  remainingCredits: number
  startsAt: Date
  expiresAt: Date | null
  metadata?: unknown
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

type MembershipCreditProjection = {
  remainingCredits: number
  currentIntervalBonusCredits: number
  currentIntervalCreditAllowance: number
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

function isStudioAddedMembershipCredit(grant: MembershipCreditDisplayGrant) {
  const metadata = grant.metadata
  return Boolean(
    metadata &&
      !Array.isArray(metadata) &&
      typeof metadata === "object" &&
      "manualMembershipTopUp" in metadata &&
      metadata.manualMembershipTopUp === true
  )
}

export function resolveMembershipCreditProjection(input: {
  plan: MembershipCreditDisplayPlan
  currentGrants: MembershipCreditDisplayGrant[]
  now?: Date
}): MembershipCreditProjection {
  const fallback = getLegacyMembershipRemainingCredits(input.plan)
  const now = input.now || new Date()
  const currentGrants = input.currentGrants.filter((grant) =>
    overlapsCurrentMembershipInterval(input.plan, grant, now)
  )
  const intervalLimit = input.plan.creditsPerInterval || 0

  let regularRemainingCredits = 0
  let bonusRemainingCredits = 0
  let bonusAllowanceCredits = 0
  let hasRegularCurrentGrant = false

  for (const currentGrant of currentGrants) {
    const isTopUp = isStudioAddedMembershipCredit(currentGrant)
    if (isTopUp) {
      bonusAllowanceCredits += Math.max(
        0,
        currentGrant.totalCredits ?? currentGrant.remainingCredits
      )
    } else {
      hasRegularCurrentGrant = true
    }

    const isUsable =
      currentGrant.status === "ACTIVE" &&
      isMembershipGrantPaymentEligible(currentGrant.payment) &&
      currentGrant.remainingCredits > 0 &&
      currentGrant.startsAt <= now &&
      (!currentGrant.expiresAt || currentGrant.expiresAt > now)
    if (!isUsable) continue

    if (isTopUp) {
      bonusRemainingCredits += Math.max(0, currentGrant.remainingCredits)
    } else {
      regularRemainingCredits += Math.max(0, currentGrant.remainingCredits)
    }
  }

  // Keep the normal interval cap so duplicate/retried renewal grants cannot
  // inflate a membership. Studio-added top-ups are intentionally outside that
  // base cap, but remain bounded by their current-period expiry. An imported
  // plan can have no linked renewal grant yet; adding its first top-up must not
  // replace the counter-based base allowance with only that top-up.
  const cappedRegularRemaining = hasRegularCurrentGrant
    ? intervalLimit > 0
      ? Math.min(intervalLimit, regularRemainingCredits)
      : regularRemainingCredits
    : fallback

  return {
    remainingCredits: cappedRegularRemaining + bonusRemainingCredits,
    currentIntervalBonusCredits: bonusAllowanceCredits,
    currentIntervalCreditAllowance: intervalLimit + bonusAllowanceCredits,
  }
}

export function resolveMembershipRemainingCredits(input: {
  plan: MembershipCreditDisplayPlan
  currentGrants: MembershipCreditDisplayGrant[]
  now?: Date
}) {
  return resolveMembershipCreditProjection(input).remainingCredits
}
