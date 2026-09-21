export type BookingCancellationRefundStatus =
  | "CREDIT_RESTORED"
  | "CASH_REFUNDED"
  | "CREDIT_AND_CASH"
  | "PENDING"
  | "NOT_REFUNDED"

type CancellationCreditLedgerEntry = {
  delta: number
  reason: string
  createdAt?: Date | null
  clientCreditGrant?: {
    title: string
    kind?: string | null
  } | null
  clientBookingPlan?: {
    title: string
    kind?: string | null
  } | null
}

type CancellationPayment = {
  status?: string | null
  refundedAmount?: number | null
  refundedAt?: Date | null
  currency?: string | null
  refunds?: Array<{
    amountMinor?: number | null
    status?: string | null
    completedAt?: Date | null
  }>
} | null

export type BookingCancellationEvidence = {
  payment?: CancellationPayment
  creditLedger?: CancellationCreditLedgerEntry[]
}

// A returned credit is written as "booking_credit_debit_reversal" today and as one of
// the "..._cancellation_restore" / "..._cancellation_credit" reasons on older rows.
export function isCancellationCreditReturnReason(reason: string) {
  const normalized = reason.toLowerCase()
  return (
    normalized.includes("cancellation") ||
    normalized.includes("reversal") ||
    normalized.includes("restore")
  )
}

export function resolveBookingCancellationRefund(
  booking: BookingCancellationEvidence
): {
  status: BookingCancellationRefundStatus
  label: string
  details: string[]
  refundedAt: Date | null
} {
  const refunds = booking.payment?.refunds || []
  const succeededRefunds = refunds.filter((refund) => refund.status === "SUCCEEDED")
  const pendingRefunds = refunds.filter((refund) =>
    ["REQUESTING", "PENDING", "REQUIRES_ACTION"].includes(refund.status || "")
  )
  const cashRefunded =
    (booking.payment?.refundedAmount || 0) > 0 ||
    booking.payment?.status === "REFUNDED" ||
    booking.payment?.status === "PARTIALLY_REFUNDED" ||
    succeededRefunds.some((refund) => (refund.amountMinor || 0) > 0)
  const restoredEntries = (booking.creditLedger || []).filter(
    (entry) => entry.delta > 0 && isCancellationCreditReturnReason(entry.reason)
  )
  const restoredCredits = restoredEntries.reduce((sum, entry) => sum + entry.delta, 0)
  const refundedAt =
    booking.payment?.refundedAt ||
    succeededRefunds
      .map((refund) => refund.completedAt)
      .filter((value): value is Date => Boolean(value))
      .sort((left, right) => right.getTime() - left.getTime())[0] ||
    restoredEntries
      .map((entry) => entry.createdAt)
      .filter((value): value is Date => Boolean(value))
      .sort((left, right) => right.getTime() - left.getTime())[0] ||
    null

  const refundAmount = booking.payment?.refundedAmount || 0
  const refundCurrency = (booking.payment?.currency || "").toUpperCase()
  const details = [
    cashRefunded
      ? refundAmount > 0
        ? `Cash refunded: ${refundCurrency ? `${refundCurrency} ` : ""}${refundAmount.toFixed(2)}`
        : "Cash refunded"
      : null,
    restoredCredits > 0
      ? `${restoredCredits} class credit${restoredCredits === 1 ? "" : "s"} restored`
      : null,
  ].filter((value): value is string => Boolean(value))

  if (cashRefunded && restoredCredits > 0) {
    return {
      status: "CREDIT_AND_CASH",
      label: "Credit returned and money refunded",
      details,
      refundedAt,
    }
  }

  if (cashRefunded) {
    return {
      status: "CASH_REFUNDED",
      label: "Money refunded",
      details,
      refundedAt,
    }
  }

  if (restoredCredits > 0) {
    return {
      status: "CREDIT_RESTORED",
      label: "Credit returned",
      details,
      refundedAt,
    }
  }

  if (pendingRefunds.length > 0) {
    return {
      status: "PENDING",
      label: "Refund pending",
      details: ["Cash refund is awaiting processor confirmation"],
      refundedAt: null,
    }
  }

  return {
    status: "NOT_REFUNDED",
    label: "Not refunded",
    details: [],
    refundedAt: null,
  }
}

export function resolveBookingProduct(
  booking: Pick<BookingCancellationEvidence, "creditLedger">
): { label: string; kind: "PACKAGE" | "MEMBERSHIP" | "OTHER" } | null {
  const ledger = [...(booking.creditLedger || [])].sort((left, right) => {
    if (left.delta < 0 && right.delta >= 0) return -1
    if (right.delta < 0 && left.delta >= 0) return 1
    return 0
  })

  for (const entry of ledger) {
    const source = entry.clientBookingPlan || entry.clientCreditGrant
    const label = source?.title?.trim()
    if (!label) continue
    const normalizedKind = (source?.kind || entry.clientCreditGrant?.kind || "").toUpperCase()
    return {
      label,
      kind:
        normalizedKind === "MEMBERSHIP"
          ? "MEMBERSHIP"
          : normalizedKind === "PACK"
            ? "PACKAGE"
            : "OTHER",
    }
  }

  return null
}

export function formatLocalDateTime(
  value: Date,
  timeZone: string,
  locale = "en-IE"
) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(value)
}

export function formatLocalDate(value: Date, timeZone: string, locale = "en-IE") {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone,
  }).format(value)
}
