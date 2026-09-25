import { createHmac, timingSafeEqual } from "node:crypto"
import type { BooleanStudioFeatureKey } from "@/lib/studio-features/registry"

// Pure rules for studio texts, kept apart from the database so the regression test covers them.

export const TEXT_KINDS = [
  "BOOKING_CONFIRMATION",
  "CLASS_REMINDER",
  "WAITLIST_SPOT",
  "CLASS_CANCELLED",
  "MARKETING",
  "STAFF",
  "TEST",
] as const
export type TextKind = (typeof TEXT_KINDS)[number]

/** The Features & rules switch each kind of text needs on top of "Text messages". */
export const TEXT_KIND_SWITCH: Partial<Record<TextKind, BooleanStudioFeatureKey>> = {
  BOOKING_CONFIRMATION: "texts.bookingConfirmations",
  CLASS_REMINDER: "texts.classReminders",
  WAITLIST_SPOT: "texts.waitlistSpots",
  CLASS_CANCELLED: "texts.classCancelled",
  MARKETING: "texts.marketing",
}

export const TEXT_KIND_LABELS: Record<TextKind, string> = {
  BOOKING_CONFIRMATION: "Booking confirmations",
  CLASS_REMINDER: "Class reminders",
  WAITLIST_SPOT: "Waitlist places",
  CLASS_CANCELLED: "Class cancelled",
  MARKETING: "Marketing",
  STAFF: "Sent by staff",
  TEST: "Test texts",
}

export type TextStatus =
  | "SENDING"
  | "QUEUED"
  | "SENT"
  | "DELIVERED"
  | "UNDELIVERED"
  | "FAILED"
  | "SKIPPED"
  | "INCLUDED"
  | "RECEIVED"

/** Texts handed to Twilio (or about to be): these count toward the monthly limit. */
export const COUNTED_TEXT_STATUSES: readonly TextStatus[] = ["SENDING", "QUEUED", "SENT", "DELIVERED", "UNDELIVERED"]

export type TextSkipReason =
  | "no_number"
  | "not_a_number"
  | "not_a_mobile"
  | "other_country"
  | "no_consent"
  | "opted_out"
  | "limit_reached"
  | "inactive_customer"

export const TEXT_SKIP_LABELS: Record<TextSkipReason, string> = {
  no_number: "No phone number",
  not_a_number: "Phone number has letters or symbols in it",
  not_a_mobile: "Landline or incomplete number",
  other_country: "Number from another country",
  no_consent: "Hasn't agreed to marketing texts",
  opted_out: "Replied STOP",
  limit_reached: "Monthly limit reached",
  inactive_customer: "Customer account closed",
}

const STATUS_RANK: Record<string, number> = { SENDING: 0, QUEUED: 1, SENT: 2, UNDELIVERED: 3, FAILED: 3, DELIVERED: 4 }

/** Twilio's status for a sent text, mapped onto ours. Unknown values give null. */
export function mapTwilioMessageStatus(value: string | null | undefined): TextStatus | null {
  switch ((value || "").toLowerCase()) {
    case "accepted":
    case "scheduled":
    case "queued":
      return "QUEUED"
    case "sending":
    case "sent":
      return "SENT"
    case "delivered":
    case "read":
      return "DELIVERED"
    case "undelivered":
      return "UNDELIVERED"
    case "failed":
    case "canceled":
      return "FAILED"
    default:
      return null
  }
}

/** Status callbacks can arrive out of order: never step back from delivered to sent. */
export function shouldApplyTextStatus(current: string, next: TextStatus) {
  const currentRank = STATUS_RANK[current]
  const nextRank = STATUS_RANK[next]
  if (currentRank === undefined || nextRank === undefined) return false
  return nextRank > currentRank || (nextRank === currentRank && current !== next)
}

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"])
const START_WORDS = new Set(["START", "UNSTOP"])

/** The whole reply must be the keyword ("Stop", "STOP!"), the same rule Twilio uses. */
export function parseTextReplyKeyword(body: string | null | undefined): "STOP" | "START" | null {
  const word = (body || "").trim().toUpperCase().replace(/[\s.!]+$/g, "").replace(/\s+/g, "")
  if (STOP_WORDS.has(word)) return "STOP"
  if (START_WORDS.has(word)) return "START"
  return null
}

export function textMonthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

export function nextTextMonthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
}

const HOUR_MS = 60 * 60 * 1000

/**
 * A reminder is due once the class is no more than `hoursBefore` away, and never in its last
 * half hour. Someone who booked inside that window has only just had their confirmation, so
 * they get no reminder. `notBefore` is when reminders were switched on: nothing earlier is owed.
 */
export function isClassReminderDue(params: {
  now: Date
  classStart: Date
  bookedAt: Date
  hoursBefore: number
  notBefore: Date
}) {
  const remindAt = params.classStart.getTime() - params.hoursBefore * HOUR_MS
  const now = params.now.getTime()
  if (remindAt > now) return false
  if (params.classStart.getTime() - now < 30 * 60 * 1000) return false
  if (params.bookedAt.getTime() > remindAt) return false
  return remindAt >= params.notBefore.getTime()
}

/** One text per customer: all their new bookings together, earliest class first. */
export function groupTextsByClient<T extends { clientId: string; classStart: Date }>(items: readonly T[]) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const group = groups.get(item.clientId) || []
    group.push(item)
    groups.set(item.clientId, group)
  }
  return [...groups.values()].map((group) => [...group].sort((a, b) => a.classStart.getTime() - b.classStart.getTime()))
}

// Short, stateless opt-out links for marketing texts sent from a sender name (nobody can reply
// STOP to a name). The link carries the client id and a signature; the page it opens asks the
// customer to confirm before anything changes.
function optOutSignature(secret: string, studioId: string, clientId: string) {
  return createHmac("sha256", secret).update(`text-opt-out:${studioId}:${clientId}`).digest("base64url").slice(0, 12)
}

export function buildTextOptOutCode(secret: string, studioId: string, clientId: string) {
  return `${clientId}.${optOutSignature(secret, studioId, clientId)}`
}

export function parseTextOptOutCode(code: string) {
  const match = /^([a-z0-9]{10,40})\.([A-Za-z0-9_-]{12})$/.exec(code)
  return match ? { clientId: match[1], signature: match[2] } : null
}

export function verifyTextOptOutCode(secret: string, studioId: string, clientId: string, signature: string) {
  const expected = Buffer.from(optOutSignature(secret, studioId, clientId))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
