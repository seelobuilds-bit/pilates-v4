// One place that turns stored codes into words people can read.
//
// The database keeps machine-friendly text (for example a booking's
// cancellationReason "Client cancelled via mobile (NO_REFUND); hoursUntilClass=22.2;
// nonRefundableWindowHours=12; refundStatus=CREDIT_FORFEITED; ..."). Other code parses
// those values, so they never change. This file only decides what a studio owner,
// teacher or member READS. Pure: no database, no Node-only imports, safe in the browser.

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

const CURRENCY_SYMBOLS: Record<string, string> = { EUR: "€", GBP: "£", USD: "$", CAD: "$", AUD: "$", NZD: "$" }

/** "€12.00" from a major amount (12) and a currency code ("eur"). */
export function formatMoneyPlain(amount: number, currency?: string | null) {
  const code = (currency || "").trim().toUpperCase()
  const symbol = CURRENCY_SYMBOLS[code]
  const value = Number.isFinite(amount) ? amount.toFixed(2) : "0.00"
  if (symbol) return `${symbol}${value}`
  return code ? `${code} ${value}` : value
}

/** "22 hours", "1 hour", "45 minutes", "3 days". Rounds the way people say it. */
export function describeHours(hours: number) {
  if (!Number.isFinite(hours)) return ""
  const absolute = Math.abs(hours)
  if (absolute < 1) {
    const minutes = Math.max(1, Math.round(absolute * 60))
    return `${minutes} minute${minutes === 1 ? "" : "s"}`
  }
  if (absolute >= 72) {
    const days = Math.round(absolute / 24)
    return `${days} day${days === 1 ? "" : "s"}`
  }
  const whole = Math.floor(absolute)
  return `${whole} hour${whole === 1 ? "" : "s"}`
}

/** "12-hour", "7-day": for "the 12-hour cut-off". */
export function describeCutOff(hours: number) {
  if (hours > 72 && hours % 24 === 0) return `${hours / 24}-day`
  return `${Math.round(hours)}-hour`
}

/**
 * Last resort for a code nobody has given words to yet: "PAST_DUE" -> "Past due",
 * "membership_future_booking" -> "Membership future booking". Never shows underscores.
 */
export function humanizeCode(code: string | null | undefined) {
  const text = (code || "").trim()
  if (!text) return ""
  const spaced = text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

// ---------------------------------------------------------------------------
// Reading the stored "Lead sentence; key=value; key=value" audit text
// ---------------------------------------------------------------------------

export type ParsedAuditText = {
  lead: string
  fields: Record<string, string>
  extra: string[]
}

const KEY_VALUE = /^([A-Za-z][A-Za-z0-9]*)=(.*)$/

export function parseAuditText(text: string | null | undefined): ParsedAuditText {
  const parts = (text || "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
  const fields: Record<string, string> = {}
  const extra: string[] = []
  let lead = ""
  for (const part of parts) {
    const match = part.match(KEY_VALUE)
    if (match) {
      fields[match[1]] = match[2].trim()
    } else if (!lead) {
      lead = part
    } else {
      extra.push(part)
    }
  }
  return { lead, fields, extra }
}

function numberField(fields: Record<string, string>, key: string) {
  const raw = fields[key]
  if (raw === undefined || raw === "") return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

// ---------------------------------------------------------------------------
// Why a credit was not given back
// ---------------------------------------------------------------------------

const CREDIT_NOT_RESTORED_WORDS: Record<string, string> = {
  GRANT_EXPIRED: "the pack or membership it came from has already run out",
  GRANT_LINEAGE_UNPROVABLE: "we couldn't tell which pack or membership it came from",
  LEGACY_SCOPE_UNPROVABLE: "it was booked from an old balance that can't be traced",
  PAYMENT_NOT_ELIGIBLE: "the payment it came from can't take credits back",
  GRANT_REFUNDED_OR_VOID: "the purchase it came from was refunded or cancelled",
  GRANT_REFUNDED: "the purchase it came from was refunded",
  PAYMENT_REFUNDED: "the purchase it came from was refunded",
}

export function describeCreditNotRestored(code: string | null | undefined) {
  const key = (code || "").trim().toUpperCase()
  if (!key) return "the reason wasn't recorded"
  return CREDIT_NOT_RESTORED_WORDS[key] || humanizeCode(key).toLowerCase()
}

// ---------------------------------------------------------------------------
// Booking cancellation reasons
// ---------------------------------------------------------------------------

export type CancellationReasonContext = {
  /** Shown as "the member" by default; pass "you" for member-facing text. */
  audience?: "staff" | "member"
  currency?: string | null
}

// Fixed sentences written by the payment and booking code. Keys are lower case.
const FIXED_REASON_WORDS: Array<[RegExp, string]> = [
  [/^card on file payment was not completed/i, "The card payment wasn't finished, so the place wasn't kept."],
  [/^card on file payment failed/i, "The saved card was declined, so the place wasn't kept."],
  [/^staff card-on-file payment failed/i, "The saved card was declined when staff booked this, so the place wasn't kept."],
  [/^class cancelled while the card payment was being taken/i, "The class was cancelled while the card payment was going through."],
  [/^membership renewal did not complete/i, "Released automatically: the membership renewal payment didn't go through."],
  [/^membership payment was fully refunded/i, "Released automatically: the membership payment was refunded."],
  [/^saved-card payment completed after a refund rollback/i, "The card payment came through after the booking had already been stopped. The money is being sent back."],
  [/^saved-card payment cannot confirm because a refund/i, "The booking was stopped because its payment is being refunded."],
  [/^saved-card payment completed after the booking was stopped/i, "The card payment came through after the booking had already been stopped. The money is being sent back."],
  [/^saved-card charge succeeded but booking finalization failed/i, "The card was charged but the booking couldn't be finished. The money is being sent back."],
  [/^saved-card payment completed but its reservation could not be confirmed/i, "The card was charged but the place couldn't be kept. The money is being sent back."],
  [/^saved-card reservation stopped because its payment has a refund/i, "The booking was stopped because its payment was refunded."],
  [/^payment confirmation stopped because/i, "The booking was stopped because its payment is being refunded."],
  [/^checkout booking stopped because its payment is refunded/i, "The booking was stopped because its payment was refunded."],
  [/^checkout booking stopped because a refund is committed/i, "The booking was stopped because its payment is being refunded."],
  [/^checkout completed after its pending booking was stopped/i, "The payment came through after the booking had already been stopped. The money is being sent back."],
  [/^paymentintent booking stopped because its payment is refunded/i, "The booking was stopped because its payment was refunded."],
  [/^paymentintent booking stopped because a refund is committed/i, "The booking was stopped because its payment is being refunded."],
  [/^paymentintent completed after its pending booking was stopped/i, "The payment came through after the booking had already been stopped. The money is being sent back."],
]

function describeClientCancellation(parsed: ParsedAuditText, viaApp: boolean, type: string, context: CancellationReasonContext) {
  const member = context.audience === "member"
  const who = member ? "You cancelled" : "Cancelled by the member"
  const where = viaApp ? " in the app" : " online"
  const hours = numberField(parsed.fields, "hoursUntilClass")
  const windowHours = numberField(parsed.fields, "nonRefundableWindowHours")
  const when = hours === null ? "" : hours <= 0 ? ", after the class had started" : `, ${describeHours(hours)} before the class`
  const first = `${who}${where}${when}.`

  const refundStatus = (parsed.fields.refundStatus || "").toUpperCase()
  const refundAmount = numberField(parsed.fields, "refundAmount") || 0
  const creditBooking = parsed.fields.creditBooking === "true" || parsed.fields.untrackedImportedCreditBooking === "true"
  const heldMembershipPlace = parsed.fields.membershipFutureReservation === "true"
  const windowText = windowHours ? `the ${describeCutOff(windowHours)} cut-off` : "the cancellation cut-off"

  let outcome: string
  if (heldMembershipPlace) {
    outcome = "It was a place held for the next membership period, so nothing was charged."
  } else if (type === "FREE") {
    if (refundStatus === "PROCESSED" && refundAmount > 0) {
      outcome = `${formatMoneyPlain(refundAmount, context.currency)} refunded to the card.`
    } else if (refundStatus === "PENDING") {
      outcome = "A refund to the card is on its way."
    } else if (refundStatus === "ALREADY_REFUNDED") {
      outcome = "The payment had already been refunded."
    } else if (parsed.fields.creditNotRestoredReason) {
      outcome = `In time, but the class credit wasn't given back automatically because ${describeCreditNotRestored(parsed.fields.creditNotRestoredReason)}. The studio will check it.`
    } else if (parsed.fields.expiredCreditReplaced === "true") {
      outcome = "In time. The original credit had run out, so a new credit was given that lasts 30 days."
    } else if (refundStatus === "CREDIT_RESTORED" || creditBooking) {
      outcome = "In time, so the class credit was given back."
    } else {
      outcome = "In time. Nothing had been paid, so there was nothing to give back."
    }
  } else if (type === "LATE") {
    outcome = `Late cancellation (inside ${windowText}), so part of the payment was kept.`
  } else {
    outcome = creditBooking || refundStatus === "CREDIT_FORFEITED"
      ? `Too late to get the credit back (inside ${windowText}).`
      : `Too late for a refund (inside ${windowText}).`
  }
  return `${first} ${outcome}`
}

function describeStaffRemoval(parsed: ParsedAuditText, context: CancellationReasonContext) {
  const member = context.audience === "member"
  const byTeacher = parsed.fields.source === "teacher_schedule"
  const first = member
    ? byTeacher ? "Your teacher took you off this class." : "The studio took you off this class."
    : byTeacher ? "Removed from the class by a teacher." : "Removed from the class by the studio."
  const notes: string[] = []
  if (parsed.fields.membershipFutureReservationReleased === "true") {
    notes.push("It was a place held for the next membership period, so nothing was charged.")
  } else if (parsed.fields.expiredCreditReplaced === "true") {
    notes.push("The original credit had run out, so a new credit was given that lasts 30 days.")
  } else if (parsed.fields.creditRestored === "true") {
    notes.push("The class credit was given back.")
  } else if (parsed.fields.creditNotRestoredReason) {
    notes.push(`The credit wasn't given back because ${describeCreditNotRestored(parsed.fields.creditNotRestoredReason)}.`)
  } else if (parsed.fields.creditRestored === "false") {
    notes.push("The class credit wasn't given back.")
  }
  if (parsed.fields.paymentNotAutomaticallyRefunded === "true") {
    notes.push(member ? "Any card payment is refunded by the studio separately." : "The card payment wasn't refunded automatically: refund it from the payment if needed.")
  }
  return [first, ...notes].join(" ")
}

function describeStudioClassCancellation(parsed: ParsedAuditText, context: CancellationReasonContext) {
  const member = context.audience === "member"
  const reason = (parsed.fields.reason || "").trim()
  const first = member ? "The studio cancelled this class." : "The studio cancelled this class."
  return reason ? `${first} Reason given: ${reason}` : first
}

function describeProviderRefundFinalised(parsed: ParsedAuditText, context: CancellationReasonContext) {
  const amountMinor = numberField(parsed.fields, "amountMinor")
  const currency = parsed.fields.currency || context.currency
  const amount = amountMinor !== null ? formatMoneyPlain(amountMinor / 100, currency) : null
  const who = context.audience === "member" ? "You cancelled" : "Cancelled by the member"
  return amount ? `${who}. ${amount} refunded to the card.` : `${who}. The refund to the card went through.`
}

/** "FREE" -> "Cancelled in time". For {{cancellationType}} in studio email templates. */
export function describeCancellationType(type: string | null | undefined) {
  const key = (type || "").toUpperCase()
  if (key === "FREE") return "Cancelled in time"
  if (key === "LATE") return "Late cancellation"
  if (key === "NO_REFUND") return "Cancelled too late for a refund"
  return humanizeCode(key)
}

/**
 * Turns a booking's stored cancellationReason into one or two plain sentences.
 * Returns null when there is nothing worth showing.
 */
export function describeCancellationReason(
  reason: string | null | undefined,
  context: CancellationReasonContext = {}
): string | null {
  const text = (reason || "").trim()
  if (!text) return null
  const parsed = parseAuditText(text)
  const lead = parsed.lead

  const client = lead.match(/^client cancelled( via mobile)? \((FREE|LATE|NO_REFUND)\)/i)
  if (client) return describeClientCancellation(parsed, Boolean(client[1]), client[2].toUpperCase(), context)

  if (/^client cancellation finali[sz]ed after the payment provider confirmed the refund/i.test(lead)) {
    return describeProviderRefundFinalised(parsed, context)
  }
  if (/^staff removed client from class/i.test(lead)) return describeStaffRemoval(parsed, context)
  if (/^class cancelled by studio/i.test(lead)) return describeStudioClassCancellation(parsed, context)

  for (const [pattern, words] of FIXED_REASON_WORDS) {
    if (pattern.test(lead)) return words
  }

  // Unknown text: keep any normal sentence, drop key=value clutter and (CODES).
  const cleaned = [lead, ...parsed.extra]
    .join(". ")
    .replace(/\(([A-Z][A-Z_]+)\)/g, (_match, code: string) => `(${humanizeCode(code).toLowerCase()})`)
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, (code) => humanizeCode(code).toLowerCase())
    .replace(/\s+/g, " ")
    .trim()
  if (!cleaned) return null
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`
}

/**
 * A short heading for grouping cancellations in reports ("Why clients leave"):
 * every member cancellation inside the cut-off lands in one row, not one row each.
 */
export function cancellationReasonGroup(reason: string | null | undefined) {
  const text = (reason || "").trim()
  if (!text) return "No reason recorded"
  const lead = parseAuditText(text).lead
  const client = lead.match(/^client cancelled(?: via mobile)? \((FREE|LATE|NO_REFUND)\)/i)
  if (client) return client[1].toUpperCase() === "FREE" ? "Member cancelled in time" : "Member cancelled too late"
  if (/^client cancellation finali[sz]ed/i.test(lead)) return "Member cancelled and was refunded"
  if (/^staff removed client from class/i.test(lead)) return "Removed by the studio or a teacher"
  if (/^class cancelled by studio/i.test(lead)) return "Studio cancelled the class"
  if (/^membership (renewal|payment)/i.test(lead)) return "Membership payment problem"
  if (/card|payment|checkout|refund/i.test(lead)) return "Payment didn't go through"
  return describeCancellationReason(text)?.replace(/\.$/, "") || "No reason recorded"
}

// ---------------------------------------------------------------------------
// Membership and pack renewal problems (stored as billingFailureMessage)
// ---------------------------------------------------------------------------

const BILLING_PROBLEM_WORDS: Array<[RegExp, { staff: string; member: string }]> = [
  [/quarantined|could not be proven safe/i, {
    staff: "Automatic renewal is on hold because we couldn't confirm when it's due. Nothing was charged. Check the dates, then restart it.",
    member: "Your automatic renewal is on hold. Nothing was charged. The studio will be in touch.",
  }],
  [/requires action|requires_action|requires_payment_method|authentication/i, {
    staff: "The member's bank wants them to confirm the payment, or the card needs replacing. Ask them to update their card in their account.",
    member: "Your bank needs you to confirm this payment, or your card needs replacing. Please update your card.",
  }],
  [/retry windows have passed|permitted renewal attempts|retry_cap/i, {
    staff: "Renewal is paused: the card was declined on every try. Ask the member to update their card.",
    member: "Your renewal is paused because your card was declined. Please update your card.",
  }],
  [/declined|card was declined|insufficient funds|expired card/i, {
    staff: "The card was declined. Ask the member to update their card.",
    member: "Your card was declined. Please update your card.",
  }],
  [/credit settlement is in progress/i, {
    staff: "Payment received. The credits are being added.",
    member: "Payment received. Your credits are being added.",
  }],
  [/refill payment is being verified/i, {
    staff: "Checking the pack refill payment.",
    member: "We're checking your pack refill payment.",
  }],
  [/backup stripe purchases are one-time|never renew automatically/i, {
    staff: "This was a one-off purchase, so it doesn't renew on its own.",
    member: "This was a one-off purchase, so it doesn't renew on its own.",
  }],
  [/member updated their payment method\. studio review/i, {
    staff: "The member added a new card. Check the membership, then restart billing.",
    member: "Thanks, your new card is saved. The studio will restart your renewal.",
  }],
  [/can no longer be used|payment method needs attention/i, {
    staff: "The saved card can't be used any more. Ask the member to add a new one.",
    member: "Your saved card can't be used any more. Please add a new one.",
  }],
]

/**
 * A membership or pack's stored billing problem in plain words. Always returns text
 * when there was a message (the apps treat "has a message" as "needs attention").
 */
export function describeBillingProblem(message: string | null | undefined, audience: "staff" | "member" = "staff") {
  const text = (message || "").trim()
  if (!text) return message ?? null
  for (const [pattern, words] of BILLING_PROBLEM_WORDS) {
    if (pattern.test(text)) return words[audience]
  }
  const cleaned = text
    .replace(/\s*Safety reason:[^.]*\.?/gi, "")
    .replace(/\s*\(([a-z]+_[a-z_]+)\)/g, "")
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, (code) => humanizeCode(code).toLowerCase())
    .replace(/\s+/g, " ")
    .trim()
  return cleaned || (audience === "member" ? "There's a problem with this payment. Please contact the studio." : "There's a problem with this payment.")
}

// ---------------------------------------------------------------------------
// Payment companies
// ---------------------------------------------------------------------------

const PAYMENT_PROVIDER_WORDS: Record<string, string> = {
  STRIPE: "Stripe",
  SUMUP: "SumUp",
  PAYPAL: "PayPal",
  PAYPAL_BRAINTREE: "PayPal",
  BRAINTREE: "PayPal",
  CHECKOUT_COM: "Checkout.com",
  MOLLIE: "Mollie",
  ADYEN: "Adyen",
  SQUARE: "Square",
  GOCARDLESS: "GoCardless",
  MANUAL: "Recorded by the studio",
  CASH: "Cash",
}

export function describePaymentProvider(provider: string | null | undefined) {
  const key = (provider || "").trim().toUpperCase()
  if (!key) return ""
  return PAYMENT_PROVIDER_WORDS[key] || humanizeCode(key)
}

// ---------------------------------------------------------------------------
// Status words
// ---------------------------------------------------------------------------

const BOOKING_STATUS_WORDS: Record<string, string> = {
  PENDING: "Waiting for payment",
  CONFIRMED: "Booked",
  COMPLETED: "Attended",
  ATTENDED: "Attended",
  CHECKED_IN: "Checked in",
  CANCELLED: "Cancelled",
  NO_SHOW: "Didn't show up",
  LATE_CANCEL: "Late cancellation",
  WAITLISTED: "On the waiting list",
}

const PAYMENT_STATUS_WORDS: Record<string, string> = {
  PENDING: "Waiting to be paid",
  PROCESSING: "Going through",
  REQUIRES_ACTION: "Needs the customer to confirm",
  REQUIRES_PAYMENT_METHOD: "Needs a card",
  SUCCEEDED: "Paid",
  PAID: "Paid",
  COMPLETED: "Paid",
  FAILED: "Didn't go through",
  CANCELLED: "Cancelled",
  CANCELED: "Cancelled",
  REFUNDED: "Refunded",
  PARTIALLY_REFUNDED: "Partly refunded",
  DISPUTED: "Disputed by the customer",
  EXPIRED: "Not finished in time",
  VOID: "Cancelled",
  VERIFYING: "Checking with the card company",
  CHARGED: "Paid",
  NOT_CHARGED: "Not charged",
  UNKNOWN: "Not sure yet",
}

const REFUND_STATUS_WORDS: Record<string, string> = {
  REQUESTING: "Refund being sent",
  PENDING: "Refund on its way",
  REQUIRES_ACTION: "Refund needs checking",
  SUCCEEDED: "Refunded",
  FAILED: "Refund didn't go through",
  CANCELLED: "Refund cancelled",
  CANCELED: "Refund cancelled",
  NONE: "No refund",
  PROCESSED: "Refunded",
  ALREADY_REFUNDED: "Already refunded",
  CREDIT_RESTORED: "Credit given back",
  CREDIT_FORFEITED: "Credit kept (late cancellation)",
  REFUND_FAILED: "Refund didn't go through",
}

const MEMBERSHIP_STATUS_WORDS: Record<string, string> = {
  ACTIVE: "Active",
  TRIALING: "On a free trial",
  PAST_DUE: "Payment overdue",
  UNPAID: "Payment overdue",
  INCOMPLETE: "Waiting for the first payment",
  INCOMPLETE_EXPIRED: "First payment not made",
  PAUSED: "Paused",
  CANCELLED: "Ended",
  CANCELED: "Ended",
  ENDED: "Ended",
  EXPIRED: "Ended",
  PENDING: "Starting soon",
  PENDING_PAYMENT: "Waiting for payment",
  MANUAL_REVIEW: "Needs checking by the studio",
  SCHEDULED_CANCEL: "Ends at the end of this period",
  REFUNDED: "Refunded",
}

const WAITLIST_STATUS_WORDS: Record<string, string> = {
  WAITING: "Waiting",
  NOTIFIED: "Spot offered",
  OFFERED: "Spot offered",
  CLAIMED: "Booked from the waiting list",
  BOOKED: "Booked from the waiting list",
  CONVERTED: "Booked from the waiting list",
  EXPIRED: "Offer ran out",
  CANCELLED: "Left the waiting list",
  REMOVED: "Taken off the waiting list",
}

const MESSAGE_STATUS_WORDS: Record<string, string> = {
  QUEUED: "Waiting to send",
  PENDING: "Waiting to send",
  SCHEDULED: "Scheduled",
  SENDING: "Sending",
  SENT: "Sent",
  DELIVERED: "Delivered",
  OPENED: "Opened",
  CLICKED: "Clicked",
  BOUNCED: "Bounced (address not working)",
  COMPLAINED: "Marked as spam",
  FAILED: "Didn't send",
  SKIPPED: "Not sent",
  CANCELLED: "Cancelled",
  DRAFT: "Draft",
  ACTIVE: "On",
  PAUSED: "Paused",
  COMPLETED: "Finished",
}

const ORDER_STATUS_WORDS: Record<string, string> = {
  PENDING: "Waiting for payment",
  PROCESSING: "Being prepared",
  PAID: "Paid",
  CONFIRMED: "Confirmed",
  READY: "Ready to collect",
  READY_FOR_PICKUP: "Ready to collect",
  SHIPPED: "Sent",
  DELIVERED: "Delivered",
  COLLECTED: "Collected",
  COMPLETED: "Done",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
}

const REQUEST_STATUS_WORDS: Record<string, string> = {
  PENDING: "Waiting for a reply",
  REQUESTED: "Waiting for a reply",
  APPROVED: "Approved",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  REJECTED: "Declined",
  DENIED: "Declined",
  CANCELLED: "Cancelled",
  SCHEDULED: "Booked in",
  COMPLETED: "Done",
  IN_PROGRESS: "In progress",
}

export type StatusKind = "booking" | "payment" | "refund" | "membership" | "waitlist" | "message" | "order" | "request"

const STATUS_WORDS: Record<StatusKind, Record<string, string>> = {
  booking: BOOKING_STATUS_WORDS,
  payment: PAYMENT_STATUS_WORDS,
  refund: REFUND_STATUS_WORDS,
  membership: MEMBERSHIP_STATUS_WORDS,
  waitlist: WAITLIST_STATUS_WORDS,
  message: MESSAGE_STATUS_WORDS,
  order: ORDER_STATUS_WORDS,
  request: REQUEST_STATUS_WORDS,
}

const INTERVAL_WORDS: Record<string, string> = {
  DAY: "Daily",
  WEEK: "Weekly",
  MONTH: "Monthly",
  QUARTER: "Every 3 months",
  YEAR: "Yearly",
  ANNUAL: "Yearly",
  ONE_TIME: "One-off",
}

/** "month" -> "Monthly". */
export function describeInterval(interval: string | null | undefined) {
  const key = (interval || "").trim().toUpperCase().replace(/LY$/, "")
  if (!key) return ""
  return INTERVAL_WORDS[key] || INTERVAL_WORDS[(interval || "").trim().toUpperCase()] || humanizeCode(interval)
}

/** "PAST_DUE" (membership) -> "Payment overdue". Unknown codes fall back to humanizeCode. */
export function describeStatus(kind: StatusKind, status: string | null | undefined) {
  const key = (status || "").trim().toUpperCase()
  if (!key) return ""
  return STATUS_WORDS[kind][key] || humanizeCode(key)
}

const STAFF_ROLE_WORDS: Record<string, string> = {
  HQ_ADMIN: "a Current team admin",
  SALES_AGENT: "a Current sales team member",
  OWNER: "a studio owner",
  TEACHER: "a teacher",
  INSTRUCTOR: "a teacher",
  STAFF: "a staff member",
  FRONT_DESK: "a front desk team member",
  MANAGER: "a studio manager",
  CLIENT: "a member",
}

/** "HQ_ADMIN" -> "a Current team admin". For "You've been invited to join as ...". */
export function describeStaffRole(role: string | null | undefined) {
  const key = (role || "").trim().toUpperCase()
  if (STAFF_ROLE_WORDS[key]) return STAFF_ROLE_WORDS[key]
  const words = humanizeCode(key).toLowerCase()
  if (!words) return "a team member"
  return /^[aeiou]/.test(words) ? `an ${words}` : `a ${words}`
}

// ---------------------------------------------------------------------------
// Credit history (ledger) reasons
// ---------------------------------------------------------------------------

const LEDGER_REASON_WORDS: Record<string, string> = {
  booking: "Used for a booking",
  pack_booking: "Used for a booking",
  pack_purchase: "Class pack bought",
  pack_auto_renew: "Class pack renewed",
  membership_initial_grant: "Membership started",
  membership_renewal: "Membership renewed",
  membership_future_booking: "Place held for next membership period",
  membership_future_booking_settled: "Held place paid from new membership credits",
  membership_future_booking_voided: "Held place released",
  booking_credit_debit_reversal: "Credit given back (booking cancelled)",
  studio_class_cancellation_restore: "Credit given back (studio cancelled the class)",
  direct_payment_cancellation_credit: "Credit added instead of a refund",
  expired_credit_cancellation_replacement: "Replacement credit (original had run out)",
  credit_expiry: "Credits ran out",
  gift_credit_claim: "Gift credit claimed",
  manual_adjustment: "Changed by the studio",
  manual: "Changed by the studio",
  class_subscription_invoice_fallback: "Membership payment",
}

export function describeLedgerReason(reason: string | null | undefined) {
  const key = (reason || "").trim()
  if (!key) return ""
  const lower = key.toLowerCase()
  if (LEDGER_REASON_WORDS[lower]) return LEDGER_REASON_WORDS[lower]
  if (lower.endsWith("_cancellation_restore")) return "Credit given back (booking cancelled)"
  return humanizeCode(key)
}

// ---------------------------------------------------------------------------
// Error messages people see
// ---------------------------------------------------------------------------

const ERROR_CODE_WORDS: Record<string, string> = {
  UNAUTHORIZED: "Please sign in again, then try once more.",
  FORBIDDEN: "Your account doesn't have access to this. Ask the studio owner if you need it.",
  NOT_FOUND: "We couldn't find that. It may have been removed. Refresh the page and try again.",
  BOOKING_NOT_FOUND: "We couldn't find that booking. Refresh the page and try again.",
  CLASS_NOT_FOUND: "We couldn't find that class. It may have been moved or cancelled.",
  CLIENT_NOT_FOUND: "We couldn't find that customer. Refresh the page and try again.",
  LOCATION_NOT_FOUND: "We couldn't find that location. Refresh the page and try again.",
  CHECKOUT_NOT_FOUND: "That payment page has run out. Please start the booking again.",
  REFUND_FAILED: "The refund didn't go through. Nothing was cancelled. Please try again, or refund it from the payment.",
  PAYMENT_FAILED: "The payment didn't go through. No money was taken. Please try again or use another card.",
  CARD_DECLINED: "The card was declined. No money was taken. Please try another card.",
  CLASS_FULL: "Sorry, this class is full. You can join the waiting list instead.",
  RATE_LIMITED: "Too many tries in a row. Please wait a minute and try again.",
  TOO_MANY_REQUESTS: "Too many tries in a row. Please wait a minute and try again.",
  INTERNAL_SERVER_ERROR: "Something went wrong on our side. Please try again in a moment.",
  SERVER_ERROR: "Something went wrong on our side. Please try again in a moment.",
  NETWORK_ERROR: "We couldn't reach the server. Check your internet connection and try again.",
}

const TECHNICAL_ERROR_PATTERNS: Array<[RegExp, string]> = [
  [/abort|signal is aborted|the operation was aborted/i, "This took too long to load. Please try again."],
  [/failed to fetch|networkerror|network request failed|load failed/i, ERROR_CODE_WORDS.NETWORK_ERROR],
  [/^unauthori[sz]ed$|not authenticated|jwt|token (expired|invalid)/i, ERROR_CODE_WORDS.UNAUTHORIZED],
  [/^forbidden$/i, ERROR_CODE_WORDS.FORBIDDEN],
  [/^not found$/i, ERROR_CODE_WORDS.NOT_FOUND],
  [/internal server error|^server error$|unexpected token|is not valid json|prisma|p20\d\d|econn|etimedout|timed? ?out|^failed to load [a-z ]+ \(\d{3}\)$/i, ERROR_CODE_WORDS.INTERNAL_SERVER_ERROR],
  [/too many requests|rate limit/i, ERROR_CODE_WORDS.RATE_LIMITED],
]

/** Looks like a code or a programmer's message rather than a sentence for people. */
export function isTechnicalErrorText(text: string) {
  const value = text.trim()
  if (!value) return true
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value)) return true
  if (/^HTTP \d{3}|^\d{3}\b|status code \d{3}/i.test(value)) return true
  return TECHNICAL_ERROR_PATTERNS.some(([pattern]) => pattern.test(value))
}

/**
 * The text to show a person for an error. Keeps a friendly server message as it is,
 * swaps codes and programmer text for what went wrong and what to do next.
 * The original stays in the logs; this is display only.
 */
export function friendlyErrorMessage(
  error: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  const raw =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : error && typeof error === "object" && typeof (error as { error?: unknown }).error === "string"
          ? String((error as { error: string }).error)
          : error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
            ? String((error as { message: string }).message)
            : ""
  const text = raw.trim()
  if (!text) return fallback
  const code = text.toUpperCase()
  if (ERROR_CODE_WORDS[code]) return ERROR_CODE_WORDS[code]
  for (const [pattern, words] of TECHNICAL_ERROR_PATTERNS) {
    if (pattern.test(text)) return words
  }
  if (isTechnicalErrorText(text)) return fallback
  return text
}

// ---------------------------------------------------------------------------
// Dates and links
// ---------------------------------------------------------------------------

/** "Tue 2 Dec, 6:30pm" in the studio's time zone ("Tue 2 Dec 2025, 6:30pm" with withYear). */
export function formatFriendlyDateTime(value: Date | string | null | undefined, timeZone?: string, options: { withYear?: boolean } = {}) {
  if (!value) return ""
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(options.withYear ? { year: "numeric" as const } : {}),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ""
  const dayPeriod = get("dayPeriod").replace(/\./g, "").replace(/\s/g, "").toLowerCase()
  const year = options.withYear ? ` ${get("year")}` : ""
  return `${get("weekday")} ${get("day")} ${get("month")}${year}, ${get("hour")}:${get("minute")}${dayPeriod}`
}

/** "Tuesday 2 December" in the studio's time zone. */
export function formatFriendlyDate(value: Date | string | null | undefined, timeZone: string) {
  if (!value) return ""
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long" }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ""
  return `${get("weekday")} ${get("day")} ${get("month")}`
}

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|mc_eid|mc_cid|_hsenc|_hsmi|ref_src)$/i

/**
 * Removes tracking clutter (utm_*, fbclid, gclid...) from a web address. Leaves every
 * other part alone, so sign-in codes and booking links keep working.
 */
export function stripTrackingParams(url: string) {
  try {
    const parsed = new URL(url)
    const keys = Array.from(parsed.searchParams.keys())
    let changed = false
    for (const key of keys) {
      if (TRACKING_PARAMS.test(key)) {
        parsed.searchParams.delete(key)
        changed = true
      }
    }
    if (!changed) return url
    return parsed.toString()
  } catch {
    return url
  }
}

/** "thecurrent.app/reformed/book" from a full address, for short link text. */
export function shortLinkLabel(url: string, maxLength = 40) {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, "")
    const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/, "")
    const label = `${host}${path}`
    return label.length > maxLength ? `${label.slice(0, maxLength - 1)}…` : label
  } catch {
    return url.length > maxLength ? `${url.slice(0, maxLength - 1)}…` : url
  }
}

/** "13 Nov 2026". Without a time zone it uses the viewer's own (fine for a day on a profile). */
export function formatShortDate(value: Date | string | null | undefined, timeZone?: string) {
  if (!value) return ""
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(date)
}

/** "6:30pm" in the studio's time zone. Same style as the text messages. */
export function formatFriendlyTime(value: Date | string | null | undefined, timeZone: string) {
  if (!value) return ""
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ""
  const dayPeriod = get("dayPeriod").replace(/\./g, "").replace(/\s/g, "").toLowerCase()
  return `${get("hour")}:${get("minute")}${dayPeriod}`
}

/** "Monday 30 November 2026": for expiry dates, where the year matters. */
export function formatFriendlyDateWithYear(value: Date | string | null | undefined, timeZone: string) {
  if (!value) return ""
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ""
  return `${get("weekday")} ${get("day")} ${get("month")} ${get("year")}`
}

// ---------------------------------------------------------------------------
// Long addresses inside emails
// ---------------------------------------------------------------------------

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi

function escapeAttribute(value: string) {
  return value.replace(/&(?!amp;|lt;|gt;|quot;|#39;)/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function escapeText(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function decodeBasicEntities(value: string) {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
}

/**
 * In an email's HTML, turns a web address written out as text into a short link:
 * `https://www.thecurrent.app/reformed/book?promo=X` becomes "Book with your offer"
 * (when `labels` knows that address) or "thecurrent.app/reformed/book". Addresses
 * already inside a link, or inside a tag, are left alone. The link still goes to
 * the same full address, so nothing stops working.
 */
export function linkifyEmailHtml(html: string, labels: Record<string, string> = {}, linkColor?: string | null) {
  if (!html || !/https?:\/\//i.test(html)) return html
  const knownLabels = new Map<string, string>()
  for (const [url, label] of Object.entries(labels)) {
    if (url && label) knownLabels.set(url, label)
  }
  const pieces = html.split(/(<[^>]*>)/g)
  let insideLink = 0
  let insideSkip = 0
  const style = linkColor ? ` style="color:${escapeAttribute(linkColor)};"` : ""
  return pieces
    .map((piece) => {
      if (piece.startsWith("<")) {
        if (/^<a[\s>]/i.test(piece)) insideLink += 1
        else if (/^<\/a\s*>/i.test(piece)) insideLink = Math.max(0, insideLink - 1)
        else if (/^<(style|script|title|head)[\s>]/i.test(piece)) insideSkip += 1
        else if (/^<\/(style|script|title|head)\s*>/i.test(piece)) insideSkip = Math.max(0, insideSkip - 1)
        return piece
      }
      if (insideLink > 0 || insideSkip > 0 || !/https?:\/\//i.test(piece)) return piece
      return piece.replace(URL_IN_TEXT, (match) => {
        const url = decodeBasicEntities(match)
        const label = knownLabels.get(url) || shortLinkLabel(url)
        return `<a href="${escapeAttribute(url)}"${style}>${escapeText(label)}</a>`
      })
    })
    .join("")
}
