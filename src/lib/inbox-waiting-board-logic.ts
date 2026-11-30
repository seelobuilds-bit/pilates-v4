// Rules behind the "Waiting for a reply" board at the top of the studio inbox (balance push,
// 29 Nov 2026). Who is waiting is decided by the inbox follow-up rules (resolveInboxFollowUp in
// inbox-follow-up-logic.ts, written in SQL in inbox-waiting-board.ts); this file only adds the
// automatic tags, the filters and the counts. Kept free of the database so the rules are tested
// on their own (scripts/tests/inbox-waiting-board-logic.ts).

export const INBOX_WAITING_TAGS = [
  "over_a_day",
  "new_lead",
  "booking_question",
  "payment_question",
  "reopened",
  "unassigned",
  "mine",
] as const
export type InboxWaitingTag = (typeof INBOX_WAITING_TAGS)[number]

export const INBOX_WAITING_TAG_LABELS: Record<InboxWaitingTag, string> = {
  over_a_day: "Waiting over a day",
  new_lead: "New lead",
  booking_question: "Booking question",
  payment_question: "Payment question",
  reopened: "Wrote again",
  unassigned: "Nobody following up",
  mine: "Mine",
}

export const INBOX_WAITING_TAG_HINTS: Record<InboxWaitingTag, string> = {
  over_a_day: "The first unanswered message came in more than 24 hours ago.",
  new_lead: "This customer has never booked a class.",
  booking_question: "Their message mentions booking, cancelling, moving a class, the timetable or the waiting list.",
  payment_question: "Their message mentions paying, refunds, charges, memberships, credits or prices.",
  reopened: "The conversation was marked waiting or done, and the customer wrote again.",
  unassigned: "Nobody has been picked under Following up.",
  mine: "You are following up.",
}

export const INBOX_WAITING_BOARD_PAGE_SIZE = 25
const DAY_MS = 24 * 60 * 60 * 1000

// Word starts, so "book" also matches "booking" and "booked", "cancel" matches "cancelled".
const BOOKING_WORDS =
  /(?:^|[^\p{L}])(book|rebook|cancel|reschedul|waitlist|waiting list|wait list|timetable|schedule|spot|spots|slot|swap|move my|switch my|class tomorrow|class today|late for)/iu
const PAYMENT_WORDS =
  /(?:^|[^\p{L}])(pay|paid|refund|charg|invoice|receipt|membership|subscription|credit|price|pricing|cost|discount|voucher|direct debit|card)|[€£$]\s?\d/iu

export type InboxWaitingRowInput = {
  clientId: string
  waitingSince: Date
  /** The conversation was reopened because the customer wrote after "waiting" or "done". */
  reopened: boolean
  assignedToUserId: string | null
  /** Whether the customer has ever booked a class (booked, attended or no-show). */
  hasBooked: boolean
  /** Subjects and texts of the unanswered customer messages. */
  unansweredText: string
  /** Location of the customer's latest booked class. */
  locationId: string | null
}

export function detectBookingQuestion(text: string) {
  return BOOKING_WORDS.test(text)
}

export function detectPaymentQuestion(text: string) {
  return PAYMENT_WORDS.test(text)
}

export function tagInboxWaitingRow(row: InboxWaitingRowInput, now: Date, viewerUserId: string | null): InboxWaitingTag[] {
  const tags: InboxWaitingTag[] = []
  if (now.getTime() - row.waitingSince.getTime() > DAY_MS) tags.push("over_a_day")
  if (!row.hasBooked) tags.push("new_lead")
  if (detectBookingQuestion(row.unansweredText)) tags.push("booking_question")
  if (detectPaymentQuestion(row.unansweredText)) tags.push("payment_question")
  if (row.reopened) tags.push("reopened")
  if (!row.assignedToUserId) tags.push("unassigned")
  else if (viewerUserId && row.assignedToUserId === viewerUserId) tags.push("mine")
  return tags
}

export function parseInboxWaitingTag(value: unknown): InboxWaitingTag | null {
  return typeof value === "string" && (INBOX_WAITING_TAGS as readonly string[]).includes(value) ? (value as InboxWaitingTag) : null
}

/** Opaque page marker: the position after the last row shown. */
export function parseInboxWaitingCursor(value: unknown) {
  const number = typeof value === "string" ? Number.parseInt(value, 10) : NaN
  return Number.isFinite(number) && number > 0 ? number : 0
}

export type InboxWaitingTaggedRow<T extends InboxWaitingRowInput = InboxWaitingRowInput> = T & { tags: InboxWaitingTag[] }

/**
 * Longest wait first, then filtered by tag and location, with counts per tag for the current
 * location (so the numbers on the tag buttons match what clicking them shows).
 */
export function buildInboxWaitingBoard<T extends InboxWaitingRowInput>(
  rows: readonly T[],
  options: {
    now: Date
    viewerUserId: string | null
    tag: InboxWaitingTag | null
    locationId: string | null
    cursor: number
    pageSize?: number
  }
) {
  const pageSize = options.pageSize ?? INBOX_WAITING_BOARD_PAGE_SIZE
  const tagged: InboxWaitingTaggedRow<T>[] = rows
    .map((row) => ({ ...row, tags: tagInboxWaitingRow(row, options.now, options.viewerUserId) }))
    .sort((a, b) => a.waitingSince.getTime() - b.waitingSince.getTime() || a.clientId.localeCompare(b.clientId))

  const locationCounts = new Map<string, number>()
  for (const row of tagged) {
    if (row.locationId) locationCounts.set(row.locationId, (locationCounts.get(row.locationId) ?? 0) + 1)
  }

  const inLocation = options.locationId ? tagged.filter((row) => row.locationId === options.locationId) : tagged
  const tagCounts = Object.fromEntries(INBOX_WAITING_TAGS.map((tag) => [tag, 0])) as Record<InboxWaitingTag, number>
  for (const row of inLocation) for (const tag of row.tags) tagCounts[tag] += 1

  const matching = options.tag ? inLocation.filter((row) => row.tags.includes(options.tag as InboxWaitingTag)) : inLocation
  const start = Math.min(options.cursor, matching.length)
  const page = matching.slice(start, start + pageSize)
  const next = start + page.length < matching.length ? String(start + page.length) : null

  return {
    total: tagged.length,
    totalInLocation: inLocation.length,
    matching: matching.length,
    tagCounts,
    locationCounts,
    page,
    nextCursor: next,
  }
}

/** How long someone has waited, as a big number and a unit: "5" + "days", "35" + "min", "now". */
export function splitWaitingTime(since: Date, now: Date) {
  const minutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000))
  if (minutes < 1) return { value: "now", unit: "" }
  if (minutes < 60) return { value: String(minutes), unit: "min" }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { value: String(hours), unit: hours === 1 ? "hour" : "hours" }
  const days = Math.floor(hours / 24)
  if (days < 14) return { value: String(days), unit: days === 1 ? "day" : "days" }
  if (days < 60) return { value: String(Math.floor(days / 7)), unit: "weeks" }
  return { value: String(Math.floor(days / 30)), unit: "months" }
}
