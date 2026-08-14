export const MEMBERSHIP_ARRANGEMENT_MAX_BACKDATE_DAYS = 366
export const MEMBERSHIP_ARRANGEMENT_MAX_FUTURE_START_DAYS = 31
export const MEMBERSHIP_ARRANGEMENT_MAX_LINK_DAYS = 7
export const MEMBERSHIP_ARRANGEMENT_NEXT_CHARGE_GUARD_HOURS = 24

const DAY_MS = 24 * 60 * 60 * 1_000
const HOUR_MS = 60 * 60 * 1_000

export function membershipStartDate(dateOnly: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    throw new Error("Membership period start date is invalid")
  }
  // Noon UTC keeps a date-only membership boundary on the selected calendar
  // day across the time zones CURRENT currently serves.
  const date = new Date(`${dateOnly}T12:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateOnly) {
    throw new Error("Membership period start date is invalid")
  }
  return date
}

export function addMembershipInterval(
  startsAt: Date,
  interval: "week" | "month",
  count: number
) {
  if (!Number.isSafeInteger(count) || count <= 0 || count > 120) {
    throw new Error("Membership interval count is invalid")
  }
  const result = new Date(startsAt)
  if (interval === "week") {
    result.setUTCDate(result.getUTCDate() + count * 7)
    return result
  }
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + count)
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

export function dateOnlyDaysFrom(date: Date, days: number) {
  const shifted = new Date(date)
  shifted.setUTCDate(shifted.getUTCDate() + days)
  return shifted.toISOString().slice(0, 10)
}

export function resolveMembershipArrangementPeriod(input: {
  startsOn: string
  preparedAt: Date
  billingInterval: "week" | "month"
  billingIntervalCount: number
}) {
  const preparedAt = new Date(input.preparedAt)
  if (Number.isNaN(preparedAt.getTime())) {
    throw new Error("Membership payment preparation date is invalid")
  }
  const requestedStartsAt = membershipStartDate(input.startsOn)
  const preparedDateOnly = preparedAt.toISOString().slice(0, 10)
  const earliestDateOnly = dateOnlyDaysFrom(
    preparedAt,
    -MEMBERSHIP_ARRANGEMENT_MAX_BACKDATE_DAYS
  )
  const latestDateOnly = dateOnlyDaysFrom(
    preparedAt,
    MEMBERSHIP_ARRANGEMENT_MAX_FUTURE_START_DAYS
  )
  if (input.startsOn < earliestDateOnly || input.startsOn > latestDateOnly) {
    throw new Error(
      `Membership period start must be within the previous ${MEMBERSHIP_ARRANGEMENT_MAX_BACKDATE_DAYS} days or the next ${MEMBERSHIP_ARRANGEMENT_MAX_FUTURE_START_DAYS} days`
    )
  }

  // A period beginning today is active as soon as payment succeeds. Past and
  // future date-only boundaries use the stable noon anchor above.
  const startsAt = input.startsOn === preparedDateOnly
    ? preparedAt
    : requestedStartsAt
  const intervalEndsAt = addMembershipInterval(
    startsAt,
    input.billingInterval,
    input.billingIntervalCount
  )
  const minimumSafeNextCharge = new Date(
    preparedAt.getTime() + MEMBERSHIP_ARRANGEMENT_NEXT_CHARGE_GUARD_HOURS * HOUR_MS
  )
  if (intervalEndsAt <= minimumSafeNextCharge) {
    throw new Error(
      "This membership period ends too soon to collect safely with a new recurring link. Treat the ended period as an older amount and start the current period separately."
    )
  }

  // A customer must never be able to begin an old link inside the 24-hour
  // renewal safety boundary. Backdated links can therefore expire sooner than
  // the normal seven days.
  const normalExpiry = new Date(
    preparedAt.getTime() + MEMBERSHIP_ARRANGEMENT_MAX_LINK_DAYS * DAY_MS
  )
  const renewalSafeExpiry = new Date(
    intervalEndsAt.getTime() - MEMBERSHIP_ARRANGEMENT_NEXT_CHARGE_GUARD_HOURS * HOUR_MS
  )
  const expiresAt = normalExpiry < renewalSafeExpiry
    ? normalExpiry
    : renewalSafeExpiry

  return Object.freeze({
    startsAt,
    intervalEndsAt,
    nextChargeAt: intervalEndsAt,
    expiresAt,
    isBackdated: input.startsOn < preparedDateOnly,
    preparedDateOnly,
    earliestDateOnly,
    latestDateOnly,
  })
}
