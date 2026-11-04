// Reports > Accountancy > Accountant: who the accountant is and when the monthly pack goes.
// No imports, so the Accountant tab (browser) and the API (server) share the same rules.

export const ACCOUNTANT_MAX_EMAILS = 3
export const ACCOUNTANT_SEND_DAY_MIN = 1
/** 28 so every month has the day, February included. */
export const ACCOUNTANT_SEND_DAY_MAX = 28
export const ACCOUNTANT_DEFAULT_SEND_DAY = 5
export const ACCOUNTANT_NAME_MAX = 120

/** Manual sends ("Send me a test" and "Send last month's pack now") allowed per studio per hour. */
export const ACCOUNTANT_MANUAL_SENDS_PER_HOUR = 5

export type AccountantSettingsValue = {
  accountantName: string | null
  accountantEmails: string[]
  sendDay: number
  isEnabled: boolean
  includeReceipts: boolean
  copyOwner: boolean
}

export const DEFAULT_ACCOUNTANT_SETTINGS: AccountantSettingsValue = {
  accountantName: null,
  accountantEmails: [],
  sendDay: ACCOUNTANT_DEFAULT_SEND_DAY,
  isEnabled: false,
  includeReceipts: true,
  copyOwner: true,
}

/** One row of the send history, as the Accountant tab shows it. */
export type AccountantSendHistoryItem = {
  id: string
  month: string
  monthLabel: string
  status: "SENT" | "FAILED" | "SKIPPED" | string
  trigger: "schedule" | "manual" | "test" | string
  recipients: string[]
  error: string | null
  at: string
}

/** What GET /api/studio/accountancy/accountant answers. */
export type AccountantTabData = {
  schemaReady: boolean
  settings: AccountantSettingsValue
  lastSentMonth: string | null
  /** The studio owner's address: "Send a copy to me" and replies go here. */
  ownerEmail: string | null
  /** The signed-in owner's own address: the only place a test goes. */
  testEmail: string | null
  /** The month a pack would cover if sent now ("last month"), YYYY-MM, and its label. */
  lastMonth: string
  lastMonthLabel: string
  /** Finished months that can be sent by hand, newest first. */
  months: Array<{ value: string; label: string }>
  /** Plain sentence about the next scheduled send, e.g. "October's pack goes on 5 November." */
  nextSendText: string
  /** The same sentence as if the monthly email were on (for the "Switch on" question). */
  nextSendTextIfOn: string
  /** A pack is being sent right now. */
  sending: boolean
  history: AccountantSendHistoryItem[]
}

// Deliberately simple: something@something.something, no spaces, one @. The email provider has
// the final say; this catches typos like a missing @ or a trailing comma.
const EMAIL_PATTERN = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()".]{2,}$/

export function isValidEmailAddress(value: string) {
  return value.length <= 254 && EMAIL_PATTERN.test(value)
}

/** Trim, lower-case, drop blanks and repeats. Says which address is wrong, in plain words. */
export function cleanAccountantEmails(input: unknown): { emails: string[]; error: string | null } {
  if (input == null) return { emails: [], error: null }
  if (!Array.isArray(input)) return { emails: [], error: "Email addresses must be a list." }
  const emails: string[] = []
  for (const raw of input) {
    if (typeof raw !== "string") return { emails: [], error: "Email addresses must be text." }
    const email = raw.trim().toLowerCase()
    if (!email) continue
    if (!isValidEmailAddress(email)) return { emails: [], error: `"${raw.trim()}" doesn't look like an email address.` }
    if (!emails.includes(email)) emails.push(email)
  }
  if (emails.length > ACCOUNTANT_MAX_EMAILS) {
    return { emails: [], error: `You can add up to ${ACCOUNTANT_MAX_EMAILS} email addresses.` }
  }
  return { emails, error: null }
}

export function isValidSendDay(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= ACCOUNTANT_SEND_DAY_MIN && value <= ACCOUNTANT_SEND_DAY_MAX
}

/** Check what the Accountant tab saves. Missing fields keep their current value. */
export function validateAccountantSettingsInput(
  body: unknown,
  current: AccountantSettingsValue = DEFAULT_ACCOUNTANT_SETTINGS
): { ok: true; value: AccountantSettingsValue } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Nothing to save." }
  const input = body as Record<string, unknown>
  const next: AccountantSettingsValue = { ...current, accountantEmails: [...current.accountantEmails] }

  if ("accountantName" in input) {
    if (input.accountantName != null && typeof input.accountantName !== "string") return { ok: false, error: "The name must be text." }
    const name = String(input.accountantName ?? "").replace(/\s+/g, " ").trim()
    if (name.length > ACCOUNTANT_NAME_MAX) return { ok: false, error: `Keep the name under ${ACCOUNTANT_NAME_MAX} letters.` }
    next.accountantName = name || null
  }
  if ("accountantEmails" in input) {
    const cleaned = cleanAccountantEmails(input.accountantEmails)
    if (cleaned.error) return { ok: false, error: cleaned.error }
    next.accountantEmails = cleaned.emails
  }
  if ("sendDay" in input) {
    const day = typeof input.sendDay === "string" && /^\d+$/.test(input.sendDay) ? Number(input.sendDay) : input.sendDay
    if (!isValidSendDay(day)) {
      return { ok: false, error: `Pick a day between ${ACCOUNTANT_SEND_DAY_MIN} and ${ACCOUNTANT_SEND_DAY_MAX}.` }
    }
    next.sendDay = day
  }
  for (const key of ["isEnabled", "includeReceipts", "copyOwner"] as const) {
    if (key in input) {
      if (typeof input[key] !== "boolean") return { ok: false, error: "Something went wrong with a switch. Please try again." }
      next[key] = input[key] as boolean
    }
  }
  if (next.isEnabled && next.accountantEmails.length === 0) {
    return {
      ok: false,
      error: current.isEnabled
        ? "Switch the monthly email off before removing every address."
        : "Add your accountant's email address before switching the monthly email on.",
    }
  }
  return { ok: true, value: next }
}

/** "1st", "2nd", "3rd", "5th", "21st", "28th". */
export function ordinalDay(day: number) {
  const tens = day % 100
  if (tens >= 11 && tens <= 13) return `${day}th`
  const last = day % 10
  return `${day}${last === 1 ? "st" : last === 2 ? "nd" : last === 3 ? "rd" : "th"}`
}
