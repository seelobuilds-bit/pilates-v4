// Who got a campaign or automation email and what they did with it: opened, clicked, booked
// afterwards, bounced. One row per person. Used by the "People" list on the campaign and
// automation pages and by the "Email results" group rule, so both always agree.
//
// Pure (no database): src/lib/marketing/email-recipients.ts loads the rows.

import {
  CAMPAIGN_CONVERSION_BOOKING_STATUSES,
  CAMPAIGN_CONVERSION_WINDOW_DAYS,
} from "./campaign-conversions"

export { CAMPAIGN_CONVERSION_BOOKING_STATUSES as EMAIL_RECIPIENT_BOOKING_STATUSES }

export const EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS = CAMPAIGN_CONVERSION_WINDOW_DAYS
export const EMAIL_RECIPIENT_MAX_BOOKED_DAYS = 90

const DAY_MS = 24 * 60 * 60 * 1000

export type EmailSourceKind = "campaign" | "automation"

export type EmailVariant = "A" | "B"

/** One copy of the email sent to one person (a campaign delivery, or one automation email). */
export type EmailRecipientSend = {
  clientId: string
  name: string
  email: string
  sentAt: Date | null
  openedAt: Date | null
  clickedAt: Date | null
  /** Bounced, failed or marked as spam: the email never properly reached them. */
  bouncedAt: Date | null
  variant: EmailVariant | null
}

export type EmailRecipientBooking = { clientId: string; createdAt: Date }

export type EmailRecipientRow = {
  clientId: string
  name: string
  email: string
  /** First and latest time this person was sent the email (automations can send it more than once). */
  firstSentAt: Date
  lastSentAt: Date
  emails: number
  openedAt: Date | null
  clickedAt: Date | null
  bouncedAt: Date | null
  /** First booking made within the window after one of their emails. */
  bookedAt: Date | null
  variant: EmailVariant | null
}

export const EMAIL_RECIPIENT_FILTERS = [
  "all",
  "opened",
  "not_opened",
  "clicked",
  "not_clicked",
  "booked",
  "not_booked",
  "bounced",
] as const

export type EmailRecipientFilter = (typeof EMAIL_RECIPIENT_FILTERS)[number]

export const EMAIL_RECIPIENT_FILTER_LABELS: Record<EmailRecipientFilter, string> = {
  all: "Everyone",
  opened: "Opened",
  not_opened: "Didn't open",
  clicked: "Clicked",
  not_clicked: "Didn't click",
  booked: "Booked after",
  not_booked: "Didn't book",
  bounced: "Bounced",
}

export function parseEmailRecipientFilter(value: unknown): EmailRecipientFilter {
  return (EMAIL_RECIPIENT_FILTERS as readonly string[]).includes(String(value)) ? (value as EmailRecipientFilter) : "all"
}

export function parseEmailVariant(value: unknown): EmailVariant | null {
  return value === "A" || value === "B" ? value : null
}

/** 1 to 90 days; anything else falls back to the 7-day default. */
export function clampBookedDays(value: unknown) {
  const days = typeof value === "number" ? value : Number(String(value ?? "").trim())
  if (!Number.isFinite(days) || days < 1) return EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS
  return Math.min(EMAIL_RECIPIENT_MAX_BOOKED_DAYS, Math.round(days))
}

function earliest(current: Date | null, next: Date | null) {
  if (!next) return current
  if (!current) return next
  return next.getTime() < current.getTime() ? next : current
}

function firstBookingInWindows(sortedBookingTimes: number[], windows: Array<[number, number]>) {
  let best: number | null = null
  for (const [start, end] of windows) {
    // First booking at or after start; it counts if it is before end.
    let low = 0
    let high = sortedBookingTimes.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (sortedBookingTimes[middle] < start) low = middle + 1
      else high = middle
    }
    if (low < sortedBookingTimes.length && sortedBookingTimes[low] < end) {
      if (best === null || sortedBookingTimes[low] < best) best = sortedBookingTimes[low]
    }
  }
  return best
}

/**
 * One row per person who was actually sent the email. Unsent copies (skipped, still queued) are
 * left out. Booked = a booking made within `bookedDays` of one of their emails, the same rule as
 * the campaign page's "Booked" figure.
 */
export function summarizeEmailRecipients(
  sends: readonly EmailRecipientSend[],
  bookings: readonly EmailRecipientBooking[],
  bookedDays: number = EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS
): EmailRecipientRow[] {
  const windowMs = clampBookedDays(bookedDays) * DAY_MS
  const rows = new Map<string, EmailRecipientRow & { windows: Array<[number, number]> }>()
  for (const send of sends) {
    if (!send.sentAt || !Number.isFinite(send.sentAt.getTime())) continue
    const sentTime = send.sentAt.getTime()
    const row = rows.get(send.clientId)
    if (!row) {
      rows.set(send.clientId, {
        clientId: send.clientId,
        name: send.name,
        email: send.email,
        firstSentAt: send.sentAt,
        lastSentAt: send.sentAt,
        emails: 1,
        openedAt: send.openedAt || send.clickedAt,
        clickedAt: send.clickedAt,
        bouncedAt: send.bouncedAt,
        bookedAt: null,
        variant: send.variant,
        windows: [[sentTime, sentTime + windowMs]],
      })
      continue
    }
    row.emails += 1
    if (sentTime < row.firstSentAt.getTime()) row.firstSentAt = send.sentAt
    if (sentTime > row.lastSentAt.getTime()) {
      row.lastSentAt = send.sentAt
      // The latest copy decides the name and address shown.
      row.name = send.name || row.name
      row.email = send.email || row.email
    }
    // A click is proof of an open, even when the open itself was not reported.
    row.openedAt = earliest(row.openedAt, send.openedAt || send.clickedAt)
    row.clickedAt = earliest(row.clickedAt, send.clickedAt)
    row.bouncedAt = earliest(row.bouncedAt, send.bouncedAt)
    row.variant = row.variant || send.variant
    row.windows.push([sentTime, sentTime + windowMs])
  }

  const bookingTimes = new Map<string, number[]>()
  for (const booking of bookings) {
    const time = booking.createdAt.getTime()
    if (!Number.isFinite(time) || !rows.has(booking.clientId)) continue
    const list = bookingTimes.get(booking.clientId)
    if (list) list.push(time)
    else bookingTimes.set(booking.clientId, [time])
  }
  for (const list of bookingTimes.values()) list.sort((a, b) => a - b)

  return [...rows.values()]
    .map(({ windows, ...row }) => {
      const times = bookingTimes.get(row.clientId)
      const booked = times ? firstBookingInWindows(times, windows) : null
      return { ...row, bookedAt: booked === null ? null : new Date(booked) }
    })
    .sort((left, right) => right.lastSentAt.getTime() - left.lastSentAt.getTime() || left.name.localeCompare(right.name))
}

export function matchesEmailRecipientFilter(row: EmailRecipientRow, filter: EmailRecipientFilter) {
  switch (filter) {
    case "all":
      return true
    case "opened":
      return Boolean(row.openedAt)
    case "not_opened":
      return !row.openedAt && !row.bouncedAt
    case "clicked":
      return Boolean(row.clickedAt)
    case "not_clicked":
      return !row.clickedAt && !row.bouncedAt
    case "booked":
      return Boolean(row.bookedAt)
    case "not_booked":
      return !row.bookedAt && !row.bouncedAt
    case "bounced":
      return Boolean(row.bouncedAt)
  }
}

export function countEmailRecipientsByFilter(rows: readonly EmailRecipientRow[]) {
  const counts = Object.fromEntries(EMAIL_RECIPIENT_FILTERS.map((filter) => [filter, 0])) as Record<EmailRecipientFilter, number>
  for (const row of rows) {
    for (const filter of EMAIL_RECIPIENT_FILTERS) {
      if (matchesEmailRecipientFilter(row, filter)) counts[filter] += 1
    }
  }
  return counts
}

export type EmailVariantResult = {
  variant: EmailVariant
  sent: number
  opened: number
  clicked: number
  booked: number
  bounced: number
}

/** A/B test results: the same counts, per version. */
export function summarizeEmailVariants(rows: readonly EmailRecipientRow[]): EmailVariantResult[] {
  return (["A", "B"] as const).map((variant) => {
    const own = rows.filter((row) => row.variant === variant)
    return {
      variant,
      sent: own.length,
      opened: own.filter((row) => row.openedAt).length,
      clicked: own.filter((row) => row.clickedAt).length,
      booked: own.filter((row) => row.bookedAt).length,
      bounced: own.filter((row) => row.bouncedAt).length,
    }
  })
}

function csvCell(value: string) {
  // Leading =, +, - or @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function csvDate(value: Date | null) {
  return value ? value.toISOString().replace("T", " ").slice(0, 16) + " UTC" : ""
}

export function emailRecipientsToCsv(rows: readonly EmailRecipientRow[], options: { showVariant: boolean }) {
  const header = ["Name", "Email", "Sent", "Emails", "Opened", "Clicked", "Booked", "Bounced", ...(options.showVariant ? ["Version"] : [])]
  const lines = [header.join(",")]
  for (const row of rows) {
    lines.push(
      [
        row.name,
        row.email,
        csvDate(row.lastSentAt),
        String(row.emails),
        csvDate(row.openedAt),
        csvDate(row.clickedAt),
        csvDate(row.bookedAt),
        csvDate(row.bouncedAt),
        ...(options.showVariant ? [row.variant || ""] : []),
      ]
        .map(csvCell)
        .join(",")
    )
  }
  return `${lines.join("\r\n")}\r\n`
}
