// Turns a client's bookings, credit ledger, payments, refunds, memberships and
// waitlist entries into one plain-English, newest-first stream for the studio.
// Pure: no database access, so the wording and the rules can be unit tested.

import { ABANDONED_CHECKOUT_FAILURE_MESSAGE } from "./abandoned-checkout-payments"

export type ClientActivityCategory = "booking" | "cancellation" | "attendance" | "purchase" | "credit" | "membership" | "waitlist"

export type ClientActivityTone = "violet" | "red" | "emerald" | "blue" | "amber" | "gray"

export interface ClientActivityEvent {
  id: string
  at: string
  dateKey: string
  dayLabel: string
  timeLabel: string
  category: ClientActivityCategory
  tone: ClientActivityTone
  title: string
  // The one thing to read: how it was paid for, or what happened to the credit.
  headline: string | null
  details: string[]
  creditDelta: number | null
  amountLabel: string | null
  classSessionId: string | null
  paymentId: string | null
}

export interface ActivityCreditSource {
  title: string | null
  kind: string | null
  expiresAt?: Date | null
}

export interface ActivityLedgerRow {
  id: string
  delta: number
  reason: string
  source: string | null
  createdAt: Date
  metadata: unknown
  bookingId: string | null
  paymentId: string | null
  locationName: string | null
  grant: ActivityCreditSource | null
  plan: ActivityCreditSource | null
}

export interface ActivityClassSession {
  id: string
  startTime: Date
  timeZone: string
  className: string
  teacherName: string
  locationName: string
}

export interface ActivityBooking {
  id: string
  status: string
  createdAt: Date
  updatedAt: Date
  cancelledAt: Date | null
  cancellationReason: string | null
  notes: string | null
  paidAmount: number | null
  cashPaidAmountMinor: number | null
  membershipCreditStatus: string | null
  paymentId: string | null
  attendeeName: string | null
  isPrimarySeat: boolean
  classSession: ActivityClassSession
  payment: { amountMinor: number; currency: string; status: string } | null
}

export interface ActivityPayment {
  id: string
  amountMinor: number
  currency: string
  status: string
  origin: string
  collectionMethod: string | null
  description: string | null
  failureMessage: string | null
  createdAt: Date
  settledAt: Date | null
  initiatedByName: string | null
  bookingIds: string[]
}

export interface ActivityRefund {
  id: string
  paymentId: string
  bookingId: string | null
  amountMinor: number
  currency: string
  status: string
  source: string
  requestedAt: Date
  completedAt: Date | null
}

export interface ActivityPlan {
  id: string
  title: string
  kind: string
  source: string | null
  createdAt: Date
  startDate: Date | null
  cancelledAt: Date | null
  /** Closed because a paid payment link replaced it, not cancelled by the member. */
  replacedByPaymentLink?: boolean
}

export interface ActivityWaitlistEntry {
  id: string
  status: string
  createdAt: Date
  notifiedAt: Date | null
  classSession: ActivityClassSession
}

export interface BuildClientActivityStreamInput {
  timeZone: string
  cancellationWindowHours: number
  bookings: ActivityBooking[]
  ledger: ActivityLedgerRow[]
  payments: ActivityPayment[]
  refunds: ActivityRefund[]
  plans: ActivityPlan[]
  waitlist: ActivityWaitlistEntry[]
}

const PURCHASE_GRANT_REASONS = new Set([
  "pack_purchase",
  "credit_purchase",
  "membership_initial_grant",
  "membership_renewal",
  "pack_auto_renew",
])
const BOOKING_CREDIT_DEBIT_REVERSAL_REASON = "booking_credit_debit_reversal"
const FUTURE_MEMBERSHIP_RESERVATION_REASONS = new Set([
  "membership_future_booking",
  "membership_future_booking_settled",
  "membership_future_booking_voided",
])
const ZERO_DECIMAL_CURRENCIES = new Set(["jpy", "krw", "vnd", "clp", "isk", "huf"])

// ---------------------------------------------------------------------------
// Formatting: Irish conventions (day first, 24-hour clock) in the studio's timezone.
// ---------------------------------------------------------------------------

function getParts(date: Date, timeZone: string, options: Intl.DateTimeFormatOptions) {
  const parts = new Intl.DateTimeFormat("en-IE", { timeZone, hourCycle: "h23", ...options }).formatToParts(date)
  const lookup: Record<string, string> = {}
  for (const part of parts) lookup[part.type] = part.value
  return lookup
}

export function formatIrishDateKey(date: Date, timeZone: string) {
  const parts = getParts(date, timeZone, { year: "numeric", month: "2-digit", day: "2-digit" })
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function formatIrishDayLabel(date: Date, timeZone: string) {
  const parts = getParts(date, timeZone, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`
}

export function formatIrishTime(date: Date, timeZone: string, withSeconds = true) {
  const parts = getParts(date, timeZone, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  return withSeconds ? `${parts.hour}:${parts.minute}:${parts.second}` : `${parts.hour}:${parts.minute}`
}

export function formatIrishDate(date: Date, timeZone: string) {
  const parts = getParts(date, timeZone, { year: "numeric", month: "2-digit", day: "2-digit" })
  return `${parts.day}/${parts.month}/${parts.year}`
}

export function formatIrishClassTime(date: Date, timeZone: string) {
  const parts = getParts(date, timeZone, { weekday: "short" })
  return `${parts.weekday} ${formatIrishDate(date, timeZone)} at ${formatIrishTime(date, timeZone, false)}`
}

export function formatMoneyMinor(amountMinor: number, currency: string) {
  const code = (currency || "eur").toLowerCase()
  const major = ZERO_DECIMAL_CURRENCIES.has(code) ? amountMinor : amountMinor / 100
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency: code.toUpperCase() }).format(major)
  } catch {
    return `${code.toUpperCase()} ${major.toFixed(2)}`
  }
}

function pluralCredits(count: number) {
  const absolute = Math.abs(count)
  return `${absolute} credit${absolute === 1 ? "" : "s"}`
}

function formatDuration(hours: number) {
  const totalMinutes = Math.max(0, Math.floor(hours * 60))
  const days = Math.floor(totalMinutes / (24 * 60))
  const remainingHours = Math.floor((totalMinutes - days * 24 * 60) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days} day${days === 1 ? "" : "s"} ${remainingHours} h`
  if (remainingHours > 0) return `${remainingHours} h ${minutes} min`
  return `${minutes} min`
}

// ---------------------------------------------------------------------------
// Where a credit came from
// ---------------------------------------------------------------------------

export function describeCreditSource(row: Pick<ActivityLedgerRow, "grant" | "plan" | "source">) {
  const grantKind = (row.grant?.kind || "").toUpperCase()
  const planKind = (row.plan?.kind || "").toUpperCase()
  const title = row.plan?.title?.trim() || row.grant?.title?.trim() || null

  if (grantKind === "MEMBERSHIP" || planKind === "MEMBERSHIP") return title ? `Membership: ${title}` : "Membership credits"
  if (grantKind === "PACK" || planKind === "PACK") return title ? `Class pack: ${title}` : "Class pack"
  if (grantKind === "GIFT") return title ? `Gift: ${title}` : "Gift credits"
  if (grantKind === "MANUAL") return "Credit added by the studio"
  if (grantKind === "REFUND") return "Credit returned from an earlier cancelled booking"
  if (grantKind === "IMPORT") return title ? `Brought over from LegitFit: ${title}` : "Brought over from LegitFit"
  if (grantKind === "LEGACY") return "Existing credit balance"
  return title || "Credit balance (source not recorded)"
}

function importedBookingSource(notes: string | null) {
  const match = notes?.match(/LegitFit service used:\s*(.+)$/im)
  const value = match?.[1]?.trim()
  return value && value.toLowerCase() !== "n/a" ? value : null
}

function readMetadataString(metadata: unknown, key: string) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const value = (metadata as Record<string, unknown>)[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function isRestoreRow(row: ActivityLedgerRow) {
  if (row.delta <= 0 || PURCHASE_GRANT_REASONS.has(row.reason)) return false
  const reason = row.reason.toLowerCase()
  return reason.includes("reversal") || reason.includes("restore") || reason.includes("cancellation")
}

function describeNotRestoredReason(code: string | null) {
  switch (code) {
    case "GRANT_EXPIRED":
      return "the pack or membership it came from has already expired"
    case "LEGACY_SCOPE_UNPROVABLE":
      return "it was booked from an old balance that cannot be traced"
    case "GRANT_REFUNDED":
    case "PAYMENT_REFUNDED":
      return "the purchase it came from was refunded"
    default:
      return code ? code.toLowerCase().replaceAll("_", " ") : "reason not recorded"
  }
}

// ---------------------------------------------------------------------------
// Cancellations
// ---------------------------------------------------------------------------

export type CancellationActor = "client" | "studio_class" | "teacher" | "studio" | "system" | "unknown"

export function resolveCancellationActor(reason: string | null): CancellationActor {
  const text = (reason || "").toLowerCase()
  if (text.startsWith("client cancelled") || text.includes("client cancellation")) return "client"
  if (text.includes("class cancelled by studio")) return "studio_class"
  if (text.includes("source=teacher")) return "teacher"
  if (text.includes("staff removed") || text.includes("staff cancelled") || text.includes("studio") || text.includes("owner")) return "studio"
  if (text.includes("membership renewal did not complete") || text.includes("refund")) return "system"
  return "unknown"
}

function describeCancellationActor(actor: CancellationActor) {
  switch (actor) {
    case "client":
      return "Cancelled by the customer"
    case "studio_class":
      return "The studio cancelled this class"
    case "teacher":
      return "Removed from the class by a teacher"
    case "studio":
      return "Removed from the class by the studio"
    case "system":
      return "Cancelled automatically"
    default:
      return "Cancelled (who cancelled was not recorded)"
  }
}

function readRecordedWindowHours(reason: string | null) {
  const match = reason?.match(/nonRefundableWindowHours=(\d+(?:\.\d+)?)/)
  return match ? Number(match[1]) : null
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export function buildClientActivityStream(input: BuildClientActivityStreamInput): ClientActivityEvent[] {
  const { timeZone } = input
  const events: ClientActivityEvent[] = []

  const push = (
    event: Omit<ClientActivityEvent, "at" | "dateKey" | "dayLabel" | "timeLabel" | "details"> & { at: Date; details: Array<string | null | false | undefined> }
  ) => {
    if (Number.isNaN(event.at.getTime())) return
    events.push({
      ...event,
      at: event.at.toISOString(),
      dateKey: formatIrishDateKey(event.at, timeZone),
      dayLabel: formatIrishDayLabel(event.at, timeZone),
      timeLabel: formatIrishTime(event.at, timeZone),
      details: event.details.filter((line): line is string => Boolean(line)),
    })
  }

  const ledgerByBooking = new Map<string, ActivityLedgerRow[]>()
  const grantRowsByPayment = new Map<string, ActivityLedgerRow[]>()
  const consumedLedgerIds = new Set<string>()
  for (const row of input.ledger) {
    if (row.bookingId) {
      ledgerByBooking.set(row.bookingId, [...(ledgerByBooking.get(row.bookingId) || []), row])
    }
    if (row.paymentId && row.delta > 0 && PURCHASE_GRANT_REASONS.has(row.reason)) {
      grantRowsByPayment.set(row.paymentId, [...(grantRowsByPayment.get(row.paymentId) || []), row])
    }
  }
  const refundsByBooking = new Map<string, ActivityRefund[]>()
  for (const refund of input.refunds) {
    if (refund.bookingId) refundsByBooking.set(refund.bookingId, [...(refundsByBooking.get(refund.bookingId) || []), refund])
  }
  const paymentsCoveredByBooking = new Set<string>()

  // --- Bookings, cancellations, attendance ---------------------------------------
  for (const booking of input.bookings) {
    const cls = booking.classSession
    const classLine = `Class: ${formatIrishClassTime(cls.startTime, cls.timeZone)} · ${cls.locationName} · with ${cls.teacherName}`
    const guestLine = !booking.isPrimarySeat && booking.attendeeName ? `Extra seat for ${booking.attendeeName}` : null
    const rows = ledgerByBooking.get(booking.id) || []
    const debitRows = rows.filter((row) => row.delta < 0)
    const reservationRow = rows.find((row) => row.delta === 0 && FUTURE_MEMBERSHIP_RESERVATION_REASONS.has(row.reason))
    const purchaseRowOnBooking = rows.find((row) => row.delta > 0 && PURCHASE_GRANT_REASONS.has(row.reason))
    const debited = debitRows.reduce((total, row) => total + Math.abs(row.delta), 0)
    const bookedByStaff = debitRows.some((row) => (row.source || "").startsWith("studio_") || row.reason === "staff booking")
    const imported = importedBookingSource(booking.notes)
    const cashMinor =
      booking.cashPaidAmountMinor ??
      (booking.paidAmount && booking.paidAmount > 0 && debited === 0 ? Math.round(booking.paidAmount * 100) : 0)
    const currency = booking.payment?.currency || "eur"

    for (const row of debitRows) consumedLedgerIds.add(row.id)
    if (reservationRow) consumedLedgerIds.add(reservationRow.id)

    let headline: string
    let creditDelta: number | null = null
    let amountLabel: string | null = null
    if (debited > 0) {
      creditDelta = -debited
      headline = `Used ${pluralCredits(debited)} · ${describeCreditSource(debitRows[0])}`
      if (purchaseRowOnBooking) headline += " (bought while booking)"
    } else if (reservationRow || booking.membershipCreditStatus) {
      headline = `Held against next period's membership credits · ${describeCreditSource(reservationRow || { grant: null, plan: null, source: null })}`
    } else if (imported) {
      headline = `Booked in LegitFit using: ${imported}`
    } else if (cashMinor > 0) {
      amountLabel = formatMoneyMinor(cashMinor, currency)
      headline = `Single class purchase · paid ${amountLabel} by card`
      if (booking.paymentId) paymentsCoveredByBooking.add(booking.paymentId)
    } else if (booking.paymentId && booking.payment && booking.payment.amountMinor > 0) {
      headline = "Paid by card as part of a larger payment"
    } else {
      headline = "No charge (free class or added without a credit)"
    }

    push({
      id: `booking:${booking.id}`,
      at: booking.createdAt,
      category: "booking",
      tone: "violet",
      title: `Booked ${cls.className}`,
      headline,
      details: [classLine, guestLine, bookedByStaff ? "Booked for them by the studio" : null],
      creditDelta,
      amountLabel,
      classSessionId: cls.id,
      paymentId: booking.paymentId,
    })

    if (booking.status === "CANCELLED") {
      const cancelledAt = booking.cancelledAt || booking.updatedAt
      const actor = resolveCancellationActor(booking.cancellationReason)
      const hoursBefore = (cls.startTime.getTime() - cancelledAt.getTime()) / 3_600_000
      const windowHours = readRecordedWindowHours(booking.cancellationReason) ?? input.cancellationWindowHours
      const restoreRows = rows.filter(isRestoreRow)
      const blockedRow = rows.find((row) => row.delta === 0 && readMetadataString(row.metadata, "creditNotRestoredReason"))
      const restored = restoreRows.reduce((total, row) => total + row.delta, 0)
      const cashRefunds = (refundsByBooking.get(booking.id) || []).filter((refund) => refund.status === "SUCCEEDED")
      const refundedMinor = cashRefunds.reduce((total, refund) => total + refund.amountMinor, 0)
      for (const row of restoreRows) consumedLedgerIds.add(row.id)
      if (blockedRow) consumedLedgerIds.add(blockedRow.id)

      const isLate = hoursBefore < windowHours
      // A replacement credit (not a return to the original pack) can carry its own expiry.
      const replacementExpiry = restoreRows
        .filter((row) => row.reason !== BOOKING_CREDIT_DEBIT_REVERSAL_REASON)
        .map((row) => row.grant?.expiresAt)
        .find((value): value is Date => Boolean(value))
      let cancelHeadline: string
      let tone: ClientActivityTone = "red"
      if (restored > 0) {
        // A reversal puts the credit back where it came from. Any other reason is a new
        // replacement credit: for a card payment, or because the original pack had expired.
        const returnedToSource = restoreRows.every((row) => row.reason === BOOKING_CREDIT_DEBIT_REVERSAL_REASON)
        cancelHeadline = returnedToSource
          ? `${pluralCredits(restored)} returned · ${describeCreditSource(restoreRows[0])}`
          : debited > 0
            ? `${pluralCredits(restored)} given as a replacement (it could not go back to the original pack or membership)`
            : `${pluralCredits(restored)} given instead of a card refund`
        tone = "emerald"
      } else if (refundedMinor > 0) {
        cancelHeadline = `${formatMoneyMinor(refundedMinor, cashRefunds[0].currency)} refunded to their card`
        tone = "emerald"
      } else if (blockedRow) {
        cancelHeadline = `Credit NOT returned: ${describeNotRestoredReason(readMetadataString(blockedRow.metadata, "creditNotRestoredReason"))}`
        tone = "amber"
      } else if (actor === "client" && isLate && (debited > 0 || cashMinor > 0)) {
        cancelHeadline = debited > 0 ? "Credit NOT returned: late cancellation" : "No refund or credit: late cancellation"
      } else if (debited === 0 && cashMinor === 0) {
        cancelHeadline = "Nothing to return (no credit or payment was used)"
        tone = "gray"
      } else {
        cancelHeadline = debited > 0 ? "Credit NOT returned" : "No refund or credit given"
        tone = "amber"
      }

      const timingLine =
        hoursBefore >= 0
          ? `${formatDuration(hoursBefore)} before the class${
              actor === "client"
                ? isLate
                  ? ` · inside the ${windowHours}-hour cancellation window (late)`
                  : ` · outside the ${windowHours}-hour cancellation window (on time)`
                : ""
            }`
          : "After the class had started"

      push({
        id: `cancel:${booking.id}`,
        at: cancelledAt,
        category: "cancellation",
        tone,
        title: `Cancelled ${cls.className}`,
        headline: cancelHeadline,
        details: [
          classLine,
          describeCancellationActor(actor),
          timingLine,
          restored > 0 && replacementExpiry ? `Replacement credit expires ${formatIrishDate(replacementExpiry, timeZone)}` : null,
          restored > 0 && refundedMinor > 0 ? `${formatMoneyMinor(refundedMinor, cashRefunds[0].currency)} also refunded to their card` : null,
          booking.cancelledAt ? null : "Exact cancellation time was not recorded; showing when the booking last changed",
        ],
        creditDelta: restored > 0 ? restored : null,
        amountLabel: refundedMinor > 0 ? formatMoneyMinor(refundedMinor, cashRefunds[0].currency) : null,
        classSessionId: cls.id,
        paymentId: booking.paymentId,
      })
    } else if (booking.status === "COMPLETED" || booking.status === "NO_SHOW") {
      push({
        id: `attendance:${booking.id}`,
        at: cls.startTime,
        category: "attendance",
        tone: booking.status === "COMPLETED" ? "emerald" : "amber",
        title: booking.status === "COMPLETED" ? `Attended ${cls.className}` : `No-show for ${cls.className}`,
        headline: null,
        details: [`${cls.locationName} · with ${cls.teacherName}`, "Shown at the class start time"],
        creditDelta: null,
        amountLabel: null,
        classSessionId: cls.id,
        paymentId: null,
      })
    }
  }

  // --- Purchases and failed payments --------------------------------------------
  for (const payment of input.payments) {
    const grantRows = grantRowsByPayment.get(payment.id) || []
    for (const row of grantRows) consumedLedgerIds.add(row.id)
    const amountLabel = formatMoneyMinor(payment.amountMinor, payment.currency)
    const succeeded = ["SUCCEEDED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status)
    const failed = payment.status === "FAILED"
    if (!succeeded && !failed) continue
    // A checkout the customer walked away from took no money; it is not an event.
    if (failed && payment.failureMessage === ABANDONED_CHECKOUT_FAILURE_MESSAGE) continue
    // A single-class card payment is already shown on its "Booked" line.
    if (succeeded && grantRows.length === 0 && paymentsCoveredByBooking.has(payment.id) && payment.bookingIds.length <= 1) continue

    const credits = grantRows.reduce((total, row) => total + row.delta, 0)
    const expiry = grantRows.map((row) => row.grant?.expiresAt).find((value): value is Date => Boolean(value))
    const what = payment.description?.trim() || grantRows[0]?.grant?.title?.trim() || describePaymentOrigin(payment.origin)

    push({
      id: `payment:${payment.id}`,
      at: payment.settledAt || payment.createdAt,
      category: "purchase",
      tone: failed ? "amber" : "blue",
      title: failed ? `Payment failed: ${what}` : `Bought ${what}`,
      headline: failed
        ? `${amountLabel} was not taken${payment.failureMessage ? ` · ${payment.failureMessage}` : ""}`
        : credits > 0
          ? `Paid ${amountLabel} · ${pluralCredits(credits)} added${expiry ? ` · expire ${formatIrishDate(expiry, timeZone)}` : " · no expiry"}`
          : `Paid ${amountLabel}`,
      details: [
        `${describePaymentOrigin(payment.origin)}${payment.collectionMethod ? ` · ${describeCollectionMethod(payment.collectionMethod)}` : ""}`,
        payment.initiatedByName ? `Taken by ${payment.initiatedByName}` : null,
        payment.bookingIds.length > 1 ? `Covers ${payment.bookingIds.length} bookings` : null,
        payment.status === "REFUNDED" ? "Later refunded in full" : payment.status === "PARTIALLY_REFUNDED" ? "Later partly refunded" : null,
      ],
      creditDelta: credits > 0 ? credits : null,
      amountLabel,
      classSessionId: null,
      paymentId: payment.id,
    })
  }

  // --- Card refunds ------------------------------------------------------------
  for (const refund of input.refunds) {
    if (refund.status !== "SUCCEEDED" && refund.status !== "FAILED") continue
    // Refunds tied to a cancelled booking are already on that cancellation line.
    if (refund.status === "SUCCEEDED" && refund.bookingId && input.bookings.some((b) => b.id === refund.bookingId && b.status === "CANCELLED")) continue
    const amountLabel = formatMoneyMinor(refund.amountMinor, refund.currency)
    push({
      id: `refund:${refund.id}`,
      at: refund.completedAt || refund.requestedAt,
      category: "purchase",
      tone: refund.status === "SUCCEEDED" ? "emerald" : "amber",
      title: refund.status === "SUCCEEDED" ? `Refunded ${amountLabel} to their card` : `Refund of ${amountLabel} failed`,
      headline: null,
      details: [refund.source ? `Reason: ${refund.source.toLowerCase().replaceAll("_", " ")}` : null],
      creditDelta: null,
      amountLabel,
      classSessionId: null,
      paymentId: refund.paymentId,
    })
  }

  // --- Credit movements that are not part of a booking or purchase above --------------
  for (const row of input.ledger) {
    if (consumedLedgerIds.has(row.id) || row.delta === 0) continue
    const reason = row.reason.toLowerCase()
    const source = (row.source || "").toLowerCase()
    const where = row.locationName ? ` · ${row.locationName}` : ""
    const sourceLabel = describeCreditSource(row)
    let title: string
    let headline: string | null = sourceLabel
    let tone: ClientActivityTone = row.delta > 0 ? "emerald" : "amber"

    if (reason === "credit_expiry" || reason.includes("expiry")) {
      title = `${pluralCredits(row.delta)} expired`
      tone = "gray"
    } else if (source.includes("manual") || reason.startsWith("manual credit adjustment") || reason.startsWith("initial manual")) {
      title = row.delta > 0 ? `Studio added ${pluralCredits(row.delta)}` : `Studio removed ${pluralCredits(row.delta)}`
      headline = `Manual adjustment${where}`
    } else if (reason === "payment_full_refund_credit_revocation") {
      title = `${pluralCredits(row.delta)} removed`
      headline = "The purchase they came from was refunded"
    } else if (reason === "gift_credit_claim") {
      title = `${pluralCredits(row.delta)} received as a gift`
    } else if (source.includes("legitfit") || reason.includes("migration") || reason.includes("final_delta") || reason.includes("cutover")) {
      title = row.delta > 0 ? `${pluralCredits(row.delta)} brought over from LegitFit` : `${pluralCredits(row.delta)} removed to match LegitFit`
      tone = "gray"
    } else if (isRestoreRow(row)) {
      title = `${pluralCredits(row.delta)} returned`
    } else if (row.delta > 0) {
      title = `${pluralCredits(row.delta)} added`
    } else {
      title = `${pluralCredits(row.delta)} used`
    }

    const expiresAt = row.delta > 0 ? row.grant?.expiresAt : null
    // An expiry row is written when the clean-up runs, which can be after the pass really ended.
    // Say when it ended, so nobody reads the clean-up's date as the last day it could be used.
    const endedAt =
      row.delta < 0 && (reason === "credit_expiry" || reason.includes("expiry")) && row.grant?.expiresAt && row.grant.expiresAt <= row.createdAt
        ? row.grant.expiresAt
        : null
    const lastDay = row.delta < 0 && !endedAt ? readMetadataString(row.metadata, "lastDay") : null
    push({
      id: `ledger:${row.id}`,
      at: row.createdAt,
      category: "credit",
      tone,
      title,
      headline,
      details: [
        expiresAt ? `Expire ${formatIrishDate(expiresAt, timeZone)}` : null,
        endedAt ? `Pass ended ${formatIrishDate(endedAt, timeZone)}` : null,
        lastDay ? `Last day to use it was ${formatIrishDate(new Date(`${lastDay}T12:00:00Z`), timeZone)}` : null,
      ],
      creditDelta: row.delta,
      amountLabel: null,
      classSessionId: null,
      paymentId: row.paymentId,
    })
  }

  // --- Memberships ---------------------------------------------------------------
  for (const plan of input.plans) {
    if (plan.kind.toUpperCase() !== "MEMBERSHIP") continue
    const imported = (plan.source || "").toLowerCase().includes("legitfit")
    push({
      id: `plan-start:${plan.id}`,
      at: imported && plan.startDate ? plan.startDate : plan.createdAt,
      category: "membership",
      tone: "blue",
      title: `Membership started: ${plan.title}`,
      headline: imported ? "Brought over from LegitFit" : null,
      details: [],
      creditDelta: null,
      amountLabel: null,
      classSessionId: null,
      paymentId: null,
    })
    if (plan.cancelledAt) {
      push({
        id: `plan-cancel:${plan.id}`,
        at: plan.cancelledAt,
        category: "membership",
        tone: plan.replacedByPaymentLink ? "blue" : "red",
        title: plan.replacedByPaymentLink
          ? `Old membership record closed: ${plan.title}`
          : `Membership cancelled: ${plan.title}`,
        headline: plan.replacedByPaymentLink
          ? "Replaced by the membership paid through a payment link. The member did not cancel."
          : null,
        details: [],
        creditDelta: null,
        amountLabel: null,
        classSessionId: null,
        paymentId: null,
      })
    }
  }

  // --- Waiting list ---------------------------------------------------------------
  for (const entry of input.waitlist) {
    const cls = entry.classSession
    const classLine = `Class: ${formatIrishClassTime(cls.startTime, cls.timeZone)} · ${cls.locationName}`
    push({
      id: `waitlist:${entry.id}`,
      at: entry.createdAt,
      category: "waitlist",
      tone: "gray",
      title: `Joined the waiting list for ${cls.className}`,
      headline: null,
      details: [classLine],
      creditDelta: null,
      amountLabel: null,
      classSessionId: cls.id,
      paymentId: null,
    })
    if (entry.notifiedAt) {
      push({
        id: `waitlist-notified:${entry.id}`,
        at: entry.notifiedAt,
        category: "waitlist",
        tone: "gray",
        title: `Told a spot opened in ${cls.className}`,
        headline: null,
        details: [classLine],
        creditDelta: null,
        amountLabel: null,
        classSessionId: cls.id,
        paymentId: null,
      })
    }
  }

  return events.sort((left, right) => (left.at === right.at ? right.id.localeCompare(left.id) : right.at.localeCompare(left.at)))
}

function describePaymentOrigin(origin: string) {
  switch (origin) {
    case "BOOKING":
      return "Class booking"
    case "CREDIT_PURCHASE":
      return "Class pack"
    case "MEMBERSHIP":
      return "Membership payment"
    case "GIFT":
      return "Gift credits"
    case "STORE":
      return "Store purchase"
    case "VAULT":
      return "On-demand content"
    case "TAP_TO_PAY":
      return "Tap to pay"
    case "INSTRUCTOR_CHARGE":
      return "Charged by a teacher"
    case "MANUAL":
      return "Manual payment"
    default:
      return origin.toLowerCase().replaceAll("_", " ")
  }
}

function describeCollectionMethod(method: string) {
  switch (method) {
    case "ONLINE":
      return "paid online"
    case "CARD_ON_FILE":
      return "saved card"
    case "TAP_TO_PAY":
      return "tap to pay"
    case "EXTERNAL":
      return "paid outside the system"
    default:
      return method.toLowerCase().replaceAll("_", " ")
  }
}
