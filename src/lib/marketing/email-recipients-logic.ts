// Who got a campaign or automation email and what they did with it: opened, clicked, booked
// from it, bounced. One row per person. Used by the "People" list on the campaign and automation
// pages and by the "Email results" group rule, so both always agree. "Booked" is the shared
// "booked from this email" rule (email-attribution.ts), the same as every other email result.
//
// Pure (no database): src/lib/marketing/email-recipients.ts loads the rows.

import { EMAIL_ATTRIBUTION_DAYS } from "./email-attribution"

/** Days after a click that a booking still counts as from the email (the shared rule). */
export const EMAIL_RECIPIENT_BOOKED_DAYS = EMAIL_ATTRIBUTION_DAYS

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
  /** When they first booked from this email (used its offer or code, or clicked and booked). */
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
  booked: "Booked",
  not_booked: "Didn't book",
  bounced: "Bounced",
}

export function parseEmailRecipientFilter(value: unknown): EmailRecipientFilter {
  return (EMAIL_RECIPIENT_FILTERS as readonly string[]).includes(String(value)) ? (value as EmailRecipientFilter) : "all"
}

export function parseEmailVariant(value: unknown): EmailVariant | null {
  return value === "A" || value === "B" ? value : null
}

function earliest(current: Date | null, next: Date | null) {
  if (!next) return current
  if (!current) return next
  return next.getTime() < current.getTime() ? next : current
}

/**
 * One row per person who was actually sent the email. Unsent copies (skipped, still queued) are
 * left out. `bookedAtByClient` holds when each person first booked from this email, by the shared
 * "booked from this email" rule.
 */
export function summarizeEmailRecipients(
  sends: readonly EmailRecipientSend[],
  bookedAtByClient: ReadonlyMap<string, Date> = new Map()
): EmailRecipientRow[] {
  const rows = new Map<string, EmailRecipientRow>()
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
  }

  return [...rows.values()]
    .map((row) => ({ ...row, bookedAt: bookedAtByClient.get(row.clientId) || null }))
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
  // Leading =, +, -, @, tab or carriage return would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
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
