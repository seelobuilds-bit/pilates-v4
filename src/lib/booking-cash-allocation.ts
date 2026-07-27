import { toMinorCurrencyAmount } from "./currency-minor-units"

export type BookingCashAllocation = {
  classSessionId: string
  seatNumber: number
  amountMinor: number
}

export type BookingSeatPrice = {
  classSessionId: string
  seatNumber: number
  priceMajor: number
}

function requireSafeMinorAmount(value: unknown) {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error("Booking cash allocation must be a non-negative minor-unit integer")
  }
  return amount
}

function allocationKey(classSessionId: string, seatNumber: number) {
  return `${classSessionId}:${seatNumber}`
}

export function buildBookingCashAllocations(input: {
  seats: readonly BookingSeatPrice[]
  creditFundedSeatCount: number
  currency: string
}) {
  const creditFundedSeatCount = Math.min(
    input.seats.length,
    Math.max(0, Math.trunc(input.creditFundedSeatCount))
  )

  return input.seats.map((seat, index): BookingCashAllocation => ({
    classSessionId: seat.classSessionId,
    seatNumber: seat.seatNumber,
    amountMinor:
      index < creditFundedSeatCount
        ? 0
        : toMinorCurrencyAmount(seat.priceMajor, input.currency),
  }))
}

export function applyDiscountToBookingCashAllocations(
  allocations: readonly BookingCashAllocation[],
  discountAmountMinor: number
) {
  if (!Number.isSafeInteger(discountAmountMinor) || discountAmountMinor < 0) {
    throw new Error("Booking discount allocation must be a non-negative minor-unit integer")
  }
  if (discountAmountMinor === 0) return allocations.map((entry) => ({ ...entry }))

  const cashTotal = allocations.reduce((sum, entry) => sum + requireSafeMinorAmount(entry.amountMinor), 0)
  if (discountAmountMinor > cashTotal) {
    throw new Error("Booking discount exceeds the allocated cash total")
  }
  if (discountAmountMinor === cashTotal) {
    return allocations.map((entry) => ({ ...entry, amountMinor: 0 }))
  }
  const targetTotal = cashTotal - discountAmountMinor
  const weighted = allocations.map((entry, index) => {
    const exactNumerator = entry.amountMinor * targetTotal
    return {
      index,
      floor: Math.floor(exactNumerator / cashTotal),
      remainder: exactNumerator % cashTotal,
    }
  })
  let remaining = targetTotal - weighted.reduce((sum, entry) => sum + entry.floor, 0)
  const priority = [...weighted].sort((left, right) =>
    right.remainder - left.remainder || left.index - right.index
  )
  const extras = new Set(priority.slice(0, remaining).map((entry) => entry.index))
  remaining = 0

  return allocations.map((entry, index) => ({
    ...entry,
    amountMinor: weighted[index].floor + (extras.has(index) ? 1 : 0),
  }))
}

export function parseBookingCashAllocations(value: unknown) {
  if (!Array.isArray(value)) return null

  const seen = new Set<string>()
  return value.map((entry): BookingCashAllocation => {
    if (!entry || typeof entry !== "object") {
      throw new Error("Booking cash allocation entry is invalid")
    }
    const record = entry as Record<string, unknown>
    const classSessionId = String(record.classSessionId || "").trim()
    const seatNumber = Number(record.seatNumber)
    if (!classSessionId || !Number.isSafeInteger(seatNumber) || seatNumber <= 0) {
      throw new Error("Booking cash allocation identity is invalid")
    }
    const key = allocationKey(classSessionId, seatNumber)
    if (seen.has(key)) throw new Error("Booking cash allocation contains a duplicate seat")
    seen.add(key)

    return {
      classSessionId,
      seatNumber,
      amountMinor: requireSafeMinorAmount(record.amountMinor),
    }
  })
}

export function findBookingCashAllocationMinor(
  value: unknown,
  classSessionId: string,
  seatNumber: number
) {
  const allocations = parseBookingCashAllocations(value)
  if (!allocations) return null
  const allocation = allocations.find(
    (entry) =>
      entry.classSessionId === classSessionId && entry.seatNumber === seatNumber
  )
  if (!allocation) throw new Error("Payment is missing a booking cash allocation")
  return allocation.amountMinor
}

/**
 * Existing single-booking payments are safe to infer from the whole Payment.
 * Historical shared payments are deliberately left unknown instead of using
 * the old averaged Booking.paidAmount value.
 */
export function resolveRefundableBookingCashMinor(input: {
  cashPaidAmountMinor?: number | null
  paymentAmountMinor: number
  paymentBookingCount: number
}) {
  if (input.cashPaidAmountMinor !== null && input.cashPaidAmountMinor !== undefined) {
    return requireSafeMinorAmount(input.cashPaidAmountMinor)
  }
  const paymentAmountMinor = requireSafeMinorAmount(input.paymentAmountMinor)
  return input.paymentBookingCount === 1 ? paymentAmountMinor : null
}

/**
 * Older pack or membership purchases can have their Payment linked directly
 * to the first booking without an exact credit-debit ledger or seat-level cash
 * allocation. In that shape the whole Payment bought an entitlement, not the
 * single class, so inferring the Payment total as this booking's cash is unsafe.
 */
export function isLegacyBenefitPaymentAllocationAmbiguous(input: {
  cashPaidAmountMinor?: number | null
  paymentCreditGrantCount: number
  hasSpentCreditLedger: boolean
}) {
  return (
    input.cashPaidAmountMinor == null &&
    input.paymentCreditGrantCount > 0 &&
    !input.hasSpentCreditLedger
  )
}
