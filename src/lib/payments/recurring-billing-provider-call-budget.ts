export const RECURRING_BILLING_PROVIDER_CALL_LANES = [
  "LEGACY_MEMBERSHIP",
  "PROVIDER_NEUTRAL_MEMBERSHIP",
  "PROVIDER_NEUTRAL_PACK",
  "PROVIDER_NEUTRAL_VAULT",
] as const

export type RecurringBillingProviderCallLane =
  (typeof RECURRING_BILLING_PROVIDER_CALL_LANES)[number]

export const RECURRING_BILLING_BUDGET_WINDOW_MINUTES = 5

function nonNegativeInteger(value: number) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

/**
 * Treat an invalid caller override as zero so a malformed budget can never
 * accidentally remove the configured provider-call limit.
 */
export function boundedRecurringBillingProviderCallBudget(
  configuredMaximum: number,
  requestedMaximum?: number
) {
  const configured = nonNegativeInteger(configuredMaximum)
  if (requestedMaximum === undefined) return configured
  return Math.min(configured, nonNegativeInteger(requestedMaximum))
}

function positiveModulo(value: number, divisor: number) {
  return ((value % divisor) + divisor) % divisor
}

/**
 * Splits one hard provider-call ceiling between all recurring billing lanes.
 * Whole shares go to every lane and the remainder rotates every cron window.
 * This means even a global cap of one cannot permanently starve a lane.
 */
export function allocateRecurringBillingProviderCallBudget(input: {
  totalMaximum: number
  now: Date
  windowMinutes?: number
}) {
  const totalMaximum = nonNegativeInteger(input.totalMaximum)
  const requestedWindowMinutes = nonNegativeInteger(
    input.windowMinutes ?? RECURRING_BILLING_BUDGET_WINDOW_MINUTES
  )
  const windowMinutes = Math.max(1, requestedWindowMinutes)
  const windowMilliseconds = windowMinutes * 60 * 1000
  const windowNumber = Math.floor(input.now.getTime() / windowMilliseconds)
  const rotationOffset = positiveModulo(
    windowNumber,
    RECURRING_BILLING_PROVIDER_CALL_LANES.length
  )
  const laneOrder = RECURRING_BILLING_PROVIDER_CALL_LANES.map(
    (_, index) =>
      RECURRING_BILLING_PROVIDER_CALL_LANES[
        (rotationOffset + index) % RECURRING_BILLING_PROVIDER_CALL_LANES.length
      ]
  )
  const wholeShare = Math.floor(
    totalMaximum / RECURRING_BILLING_PROVIDER_CALL_LANES.length
  )
  const rotatingRemainder =
    totalMaximum % RECURRING_BILLING_PROVIDER_CALL_LANES.length
  const allocations = Object.fromEntries(
    RECURRING_BILLING_PROVIDER_CALL_LANES.map((lane) => [lane, wholeShare])
  ) as Record<RecurringBillingProviderCallLane, number>

  for (let index = 0; index < rotatingRemainder; index += 1) {
    allocations[laneOrder[index]] += 1
  }

  return {
    totalMaximum,
    windowMinutes,
    windowStartedAt: new Date(windowNumber * windowMilliseconds),
    rotationOffset,
    laneOrder,
    allocations,
  }
}
