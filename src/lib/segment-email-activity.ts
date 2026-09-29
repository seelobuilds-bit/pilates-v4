// The "Email results" group rule: people who opened, didn't open, clicked, didn't click, booked
// after or didn't book after one particular campaign or automation email. Browser-safe, so the
// group form can use it; segments.ts loads the rows (src/lib/marketing/email-recipients.ts).

import {
  EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS,
  clampBookedDays,
  matchesEmailRecipientFilter,
  type EmailRecipientFilter,
  type EmailRecipientRow,
  type EmailSourceKind,
} from "./marketing/email-recipients-logic"

export const EMAIL_ACTIVITY_FIELD = "email_activity"

export const EMAIL_ACTIVITY_OPERATORS = [
  { value: "received", label: "was sent" },
  { value: "opened", label: "opened" },
  { value: "not_opened", label: "didn't open" },
  { value: "clicked", label: "clicked a link in" },
  { value: "not_clicked", label: "didn't click" },
  { value: "booked", label: "booked a class after" },
  { value: "not_booked", label: "didn't book after" },
] as const

export type EmailActivityOperator = (typeof EMAIL_ACTIVITY_OPERATORS)[number]["value"]

export type EmailActivityRuleValue = { kind: EmailSourceKind; id: string; days: number }

const RECIPIENT_FILTER_BY_OPERATOR: Record<EmailActivityOperator, EmailRecipientFilter> = {
  received: "all",
  opened: "opened",
  not_opened: "not_opened",
  clicked: "clicked",
  not_clicked: "not_clicked",
  booked: "booked",
  not_booked: "not_booked",
}

export function isEmailActivityOperator(value: unknown): value is EmailActivityOperator {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(RECIPIENT_FILTER_BY_OPERATOR, value)
}

/** The rule for a People-list tab ("Didn't open" → not_opened). Bounced has no rule. */
export function emailActivityOperatorForFilter(filter: EmailRecipientFilter): EmailActivityOperator | null {
  if (filter === "all") return "received"
  if (filter === "bounced") return null
  return filter
}

export function encodeEmailActivityValue(value: { kind: EmailSourceKind; id: string; days?: number | null }) {
  return JSON.stringify({ k: value.kind, id: value.id, days: clampBookedDays(value.days ?? EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS) })
}

export function parseEmailActivityValue(raw: unknown): EmailActivityRuleValue | null {
  if (typeof raw !== "string" || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as { k?: unknown; id?: unknown; days?: unknown }
    const kind = parsed.k === "campaign" || parsed.k === "automation" ? parsed.k : null
    const id = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : null
    if (!kind || !id) return null
    return { kind, id, days: clampBookedDays(parsed.days) }
  } catch {
    return null
  }
}

/** Everyone the rule can match was sent the email: a person who never got it matches nothing. */
export function matchesEmailActivityCondition(row: EmailRecipientRow | undefined, operator: string) {
  if (!row || !isEmailActivityOperator(operator)) return false
  return matchesEmailRecipientFilter(row, RECIPIENT_FILTER_BY_OPERATOR[operator])
}

/** Plain words: 'Opened the campaign "Summer Sale"', 'Didn't book within 7 days of the automatic email "Win back"'. */
export function describeEmailActivityCondition(condition: { operator: string; value?: string | number | null; valueLabel?: string | null }) {
  const value = parseEmailActivityValue(typeof condition.value === "string" ? condition.value : null)
  const noun = value?.kind === "automation" ? "the automatic email" : "the campaign"
  const name = condition.valueLabel?.trim() ? `${noun} "${condition.valueLabel.trim()}"` : noun
  const days = value?.days ?? EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS
  switch (condition.operator) {
    case "received":
      return `Was sent ${name}`
    case "opened":
      return `Opened ${name}`
    case "not_opened":
      return `Was sent ${name} and didn't open it`
    case "clicked":
      return `Clicked a link in ${name}`
    case "not_clicked":
      return `Was sent ${name} and didn't click`
    case "booked":
      return `Booked a class within ${days} days of ${name}`
    case "not_booked":
      return `Was sent ${name} and didn't book within ${days} days`
    default:
      return `Email results for ${name}`
  }
}

/** Key for loading each email's rows once per evaluation. */
export function emailActivitySourceKey(value: EmailActivityRuleValue) {
  return `${value.kind}:${value.id}:${value.days}`
}
