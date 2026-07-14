import { toMajorCurrencyAmount } from "../currency-minor-units"
import type { RevenueRefundMode } from "./store-revenue"

export type StandaloneReportPayment = {
  id: string
  amount: number
  currency: string
  status: string
  refundedAmount: number | null
  description: string | null
  createdAt: Date
  /**
   * A report payment is the authoritative cash row even when it fulfilled one
   * or more bookings. Linked booking data is optional so imported and legacy
   * payment-only rows continue to work.
   */
  bookings?: Array<{
    cashPaidAmountMinor?: number | null
    classSession: {
      classType?: {
        name: string
      } | null
      location?: {
        id?: string
        name: string
      } | null
    }
  }>
  /** Optional projection applied by a location-filtered report. */
  reportingAllocationShare?: number
  reportingLocationId?: string
  reportingLocationName?: string
}

export type StandalonePaymentRevenueAttribution = {
  name: string
  share: number
}

function normalizedLinkedBookings(payment: StandaloneReportPayment) {
  const bookings = payment.bookings || []
  return payment.reportingLocationId
    ? bookings.filter(
        (booking) => booking.classSession.location?.id === payment.reportingLocationId
      )
    : bookings
}

function exactCashAllocationShares(
  payment: StandaloneReportPayment,
  resolveName: (booking: NonNullable<StandaloneReportPayment["bookings"]>[number]) => string | null
) {
  const bookings = normalizedLinkedBookings(payment)
  if (
    bookings.length === 0 ||
    bookings.some(
      (booking) =>
        booking.cashPaidAmountMinor === null ||
        booking.cashPaidAmountMinor === undefined ||
        !Number.isSafeInteger(booking.cashPaidAmountMinor) ||
        booking.cashPaidAmountMinor < 0
    )
  ) {
    return null
  }

  const reportingShare = Math.min(1, Math.max(0, payment.reportingAllocationShare ?? 1))
  const paymentAmountMinor = Math.round(Math.trunc(payment.amount) * reportingShare)
  const allocatedMinor = bookings.reduce(
    (sum, booking) => sum + (booking.cashPaidAmountMinor || 0),
    0
  )
  if (paymentAmountMinor <= 0 || allocatedMinor !== paymentAmountMinor) return null

  const amountsByName = new Map<string, number>()
  for (const booking of bookings) {
    const name = resolveName(booking)
    const amountMinor = booking.cashPaidAmountMinor || 0
    if (!name || amountMinor <= 0) continue
    amountsByName.set(name, (amountsByName.get(name) || 0) + amountMinor)
  }

  if (amountsByName.size === 0) return null
  return Array.from(amountsByName.entries()).map(([name, amountMinor]) => ({
    name,
    share: amountMinor / paymentAmountMinor,
  }))
}

function uniqueLinkedNames(
  payment: StandaloneReportPayment,
  resolveName: (booking: NonNullable<StandaloneReportPayment["bookings"]>[number]) => string | null
) {
  return Array.from(
    new Set(
      normalizedLinkedBookings(payment)
        .map(resolveName)
        .filter((name): name is string => Boolean(name))
    )
  )
}

export function standalonePaymentRevenue(payment: StandaloneReportPayment, refundMode: RevenueRefundMode) {
  if (payment.status === "FAILED" || payment.status === "PENDING" || payment.status === "PROCESSING") return 0
  const gross = toMajorCurrencyAmount(payment.amount, payment.currency)
  const reportingShare = Math.min(1, Math.max(0, payment.reportingAllocationShare ?? 1))
  if (refundMode === "gross") return gross * reportingShare
  if (payment.status === "REFUNDED") return 0
  const net = Math.max(
    0,
    gross -
      (payment.refundedAmount
        ? toMajorCurrencyAmount(payment.refundedAmount, payment.currency)
        : 0)
  )
  return net * reportingShare
}

export function standalonePaymentDate(payment: StandaloneReportPayment) {
  return new Date(payment.createdAt)
}

export function standalonePaymentLabel(payment: StandaloneReportPayment) {
  return payment.description?.replace(/^LegitFit\s+/i, "") || "Standalone payment"
}

/**
 * Split a payment across class types only when seat-level cash allocations
 * prove the split. A single unallocated class remains safe for historical
 * payments; ambiguous shared payments stay in one explicit bucket.
 */
export function standalonePaymentClassAttributions(
  payment: StandaloneReportPayment
): StandalonePaymentRevenueAttribution[] {
  const resolveClassName = (
    booking: NonNullable<StandaloneReportPayment["bookings"]>[number]
  ) => booking.classSession.classType?.name || null
  const names = uniqueLinkedNames(payment, resolveClassName)
  if (names.length === 0) return [{ name: standalonePaymentLabel(payment), share: 1 }]

  const exactShares = exactCashAllocationShares(payment, resolveClassName)
  if (exactShares) return exactShares

  const hasKnownSeatCash = normalizedLinkedBookings(payment).some(
    (booking) => booking.cashPaidAmountMinor !== null && booking.cashPaidAmountMinor !== undefined
  )
  if (names.length === 1 && !hasKnownSeatCash) return [{ name: names[0], share: 1 }]
  if (names.length === 1) return [{ name: standalonePaymentLabel(payment), share: 1 }]
  return [{ name: "Multiple classes", share: 1 }]
}

/**
 * A payment linked only to one location belongs wholly to that location. A
 * multi-location payment is split only with exact seat-level cash evidence.
 */
export function standalonePaymentLocationAttributions(
  payment: StandaloneReportPayment
): StandalonePaymentRevenueAttribution[] {
  const resolveLocationName = (
    booking: NonNullable<StandaloneReportPayment["bookings"]>[number]
  ) => booking.classSession.location?.name || null
  const names = uniqueLinkedNames(payment, resolveLocationName)
  if (names.length === 0) {
    return [{ name: payment.reportingLocationName || "Imported payments", share: 1 }]
  }
  if (names.length === 1) return [{ name: names[0], share: 1 }]

  const exactShares = exactCashAllocationShares(payment, resolveLocationName)
  return exactShares || [{ name: "Multiple locations", share: 1 }]
}

/**
 * Resolve how much of one authoritative payment belongs in a location-filtered
 * report. Shared payments require exact seat cash evidence; returning zero for
 * an ambiguous historical split prevents the same cash appearing in multiple
 * location reports.
 */
export function standalonePaymentLocationShare(
  payment: StandaloneReportPayment,
  locationId: string
) {
  const bookings = payment.bookings || []
  if (bookings.length === 0) return null

  const locationIds = Array.from(
    new Set(
      bookings
        .map((booking) => booking.classSession.location?.id)
        .filter((id): id is string => Boolean(id))
    )
  )
  if (locationIds.length === 0) return 0
  if (locationIds.length === 1) return locationIds[0] === locationId ? 1 : 0

  if (
    bookings.some(
      (booking) =>
        booking.cashPaidAmountMinor === null ||
        booking.cashPaidAmountMinor === undefined ||
        !Number.isSafeInteger(booking.cashPaidAmountMinor) ||
        booking.cashPaidAmountMinor < 0
    )
  ) {
    return 0
  }

  const paymentAmountMinor = Math.trunc(payment.amount)
  const allocatedMinor = bookings.reduce(
    (sum, booking) => sum + (booking.cashPaidAmountMinor || 0),
    0
  )
  if (paymentAmountMinor <= 0 || allocatedMinor !== paymentAmountMinor) return 0

  const locationAmountMinor = bookings.reduce(
    (sum, booking) =>
      booking.classSession.location?.id === locationId
        ? sum + (booking.cashPaidAmountMinor || 0)
        : sum,
    0
  )
  return locationAmountMinor / paymentAmountMinor
}

export function standalonePaymentDisplayAttribution(payment: StandaloneReportPayment) {
  const classAttributions = standalonePaymentClassAttributions(payment)
  const locationAttributions = standalonePaymentLocationAttributions(payment)
  return {
    classLabel:
      classAttributions.length === 1 ? classAttributions[0].name : "Multiple classes",
    locationLabel:
      locationAttributions.length === 1 ? locationAttributions[0].name : "Multiple locations",
    linkedBookingCount: normalizedLinkedBookings(payment).length,
  }
}
