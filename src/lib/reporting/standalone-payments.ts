import { toMajorCurrencyAmount } from "../currency-minor-units"
import { parseBookingCashAllocations } from "../booking-cash-allocation"
import type { RevenueRefundMode } from "./store-revenue"
import {
  classifyRevenueSale,
  otherPaymentName,
  type RevenueSale,
  type RevenueSourceCategory,
} from "./revenue-sources"

export type StandalonePaymentBookingAttribution = {
  id: string
  status: string
  paidAmount: number | null
  cashPaidAmountMinor: number | null
  classSessionId: string
  seatNumber: number | null
  classSession: {
    classType: { name: string }
    location: { id: string; name: string }
  }
}

export type StandalonePaymentCreditGrantAttribution = {
  id: string
  /** PACK, MEMBERSHIP, REFUND …: tells a pack sale from a cancellation credit. */
  kind?: string | null
  title: string
  totalCredits: number
  locationId: string | null
  location: { id: string; name: string } | null
}

export type StandaloneReportPayment = {
  id: string
  amount: number
  currency: string
  status: string
  refundedAmount: number | null
  refunds?: Array<{
    amountMinor: number
    status: string
    bookingId?: string | null
  }>
  description: string | null
  createdAt: Date
  settledAt?: Date | null
  bookingCashAllocations?: unknown
  bookings?: StandalonePaymentBookingAttribution[]
  creditGrants?: StandalonePaymentCreditGrantAttribution[]
  reportingLocationFallback?: { id: string; name: string } | null
  /** What was sold, for "Revenue by source". Loaded for the report window only. */
  origin?: string | null
  saleBookingType?: string | null
  salePurchaseKind?: string | null
  salePlanKind?: string | null
  saleName?: string | null
}

export type StandalonePaymentRevenueSlice = {
  classTypeName: string
  locationId: string | null
  locationName: string
  /** The kind of sale (membership, class pack, drop-in …) and the product sold. */
  sourceCategory: RevenueSourceCategory
  sourceName: string
  amount: number
}

function standalonePaymentRefundedAmountMajor(
  payment: StandaloneReportPayment,
  gross: number
) {
  if (payment.refunds && payment.refunds.length > 0) {
    let succeededMinor = 0
    for (const refund of payment.refunds) {
      if (refund.status !== "SUCCEEDED") continue
      if (!Number.isSafeInteger(refund.amountMinor) || refund.amountMinor < 0) {
        return gross
      }
      succeededMinor += refund.amountMinor
      if (!Number.isSafeInteger(succeededMinor)) return gross
    }
    return Math.min(
      gross,
      toMajorCurrencyAmount(succeededMinor, payment.currency)
    )
  }

  const raw = Number(payment.refundedAmount || 0)
  if (raw === 0) return 0
  if (!Number.isFinite(raw) || raw < 0) return gross

  // Current writes store this compatibility field in major units. Historic
  // imports sometimes stored minor units, so use that interpretation only when
  // treating the raw value as major units would exceed the whole payment.
  if (raw <= gross) return raw
  if (Number.isSafeInteger(raw) && raw <= payment.amount) {
    return toMajorCurrencyAmount(raw, payment.currency)
  }

  // Unknown or over-large legacy evidence must never make reported net revenue
  // negative or accidentally reopen revenue that may already be refunded.
  return gross
}

export function standalonePaymentRevenue(payment: StandaloneReportPayment, refundMode: RevenueRefundMode) {
  if (payment.status === "FAILED" || payment.status === "PENDING" || payment.status === "PROCESSING") return 0
  const gross = toMajorCurrencyAmount(payment.amount, payment.currency)
  if (refundMode === "gross") return gross
  if (payment.status === "REFUNDED") return 0
  return Math.max(0, gross - standalonePaymentRefundedAmountMajor(payment, gross))
}

export function standalonePaymentDate(payment: StandaloneReportPayment) {
  return new Date(payment.settledAt || payment.createdAt)
}

export function standalonePaymentLabel(payment: StandaloneReportPayment) {
  const description = payment.description?.trim()
  if (!description) return "Standalone payment"

  const withoutProvider = description.replace(/^LegitFit\s+/i, "").trim()
  const importedRevenueDescription = withoutProvider.match(
    /^(?:Package|Membership|Booking)(?:\s+(?:live delta|final delta|membership reconciliation))?\s*:\s*(.+)$/i
  )
  if (!importedRevenueDescription) return withoutProvider

  const productName = importedRevenueDescription[1]
    .replace(
      /\.\s*Source\s+LegitFit\s+payment\s+[a-z0-9_-]+\.?\s*$/i,
      ""
    )
    .replace(/\s+\([^()]+\)\.?\s*$/, "")
    .trim()

  // Keep the full Payment description in storage for migration provenance and
  // idempotency. Reports only need the source-backed product or class name.
  return productName || withoutProvider
}

export function resolveDescriptionLinkedPaymentLocation(
  description: string | null | undefined,
  locations: Array<{ id: string; name: string }>
) {
  const normalizedDescription = description?.toLocaleLowerCase()
  if (!normalizedDescription) return null

  const matches = locations.filter((location) => {
    const normalizedName = location.name.trim().toLocaleLowerCase()
    return Boolean(
      normalizedName && normalizedDescription.includes(`(${normalizedName})`)
    )
  })

  // More than one explicit location marker is ambiguous. Keeping that cash
  // unattributed is safer than assigning it to an arbitrary studio location.
  return matches.length === 1 ? matches[0] : null
}

type AttributionIdentity = Omit<StandalonePaymentRevenueSlice, "amount">

type WeightedAttribution = AttributionIdentity & {
  key: string
  weight: number
}

type PaymentAttribution = {
  weighted: WeightedAttribution[]
  bookingKeyById: Map<string, string>
  identityByKey: Map<string, AttributionIdentity>
  refundSource: Pick<AttributionIdentity, "sourceCategory" | "sourceName">
}

type InternalRevenueSlice = StandalonePaymentRevenueSlice & {
  key: string
  grossAmount: number
}

function attributionKey(input: AttributionIdentity) {
  return [
    input.classTypeName,
    input.locationId || "",
    input.locationName,
    input.sourceCategory,
    input.sourceName,
  ].join("\u0000")
}

export function standalonePaymentSale(payment: StandaloneReportPayment): RevenueSale {
  return classifyRevenueSale({
    origin: payment.origin,
    description: payment.description,
    saleBookingType: payment.saleBookingType,
    salePurchaseKind: payment.salePurchaseKind,
    salePlanKind: payment.salePlanKind,
    saleName: payment.saleName,
    creditGrants: payment.creditGrants,
    hasBookings: (payment.bookings || []).length > 0,
  })
}

function addWeightedAttribution(
  weighted: Map<string, WeightedAttribution>,
  input: AttributionIdentity & { weight: number }
) {
  if (!Number.isFinite(input.weight) || input.weight <= 0) return
  const key = attributionKey(input)
  const existing = weighted.get(key)
  if (existing) {
    existing.weight += input.weight
    return
  }
  weighted.set(key, { ...input, key })
}

function bookingAttribution(
  booking: StandalonePaymentBookingAttribution,
  weight: number,
  sale: RevenueSale
): AttributionIdentity & { weight: number } {
  const classTypeName = booking.classSession.classType.name || "Class payment"
  return {
    classTypeName,
    locationId: booking.classSession.location.id,
    locationName: booking.classSession.location.name || "Unknown location",
    // A pack bought with its first class is a pack sale; only a class paid for
    // on its own is named after the class.
    sourceCategory: sale.category,
    sourceName: sale.product || classTypeName,
    weight,
  }
}

function buildWeightedPaymentAttribution(payment: StandaloneReportPayment) {
  const sale = standalonePaymentSale(payment)
  const weighted = new Map<string, WeightedAttribution>()
  const bookings = payment.bookings || []
  const bookingsBySeat = new Map<string, StandalonePaymentBookingAttribution>()
  const bookingsBySession = new Map<string, StandalonePaymentBookingAttribution[]>()
  const bookingKeyById = new Map<string, string>()
  const identityByKey = new Map<string, AttributionIdentity>()

  for (const booking of bookings) {
    const identity = bookingAttribution(booking, 1, sale)
    const key = attributionKey(identity)
    bookingKeyById.set(booking.id, key)
    identityByKey.set(key, identity)

    const sessionBookings = bookingsBySession.get(booking.classSessionId) || []
    sessionBookings.push(booking)
    bookingsBySession.set(booking.classSessionId, sessionBookings)
    if (Number.isSafeInteger(booking.seatNumber) && Number(booking.seatNumber) > 0) {
      bookingsBySeat.set(
        `${booking.classSessionId}:${booking.seatNumber}`,
        booking
      )
    }
  }

  let parsedAllocations: ReturnType<typeof parseBookingCashAllocations> = null
  try {
    parsedAllocations = parseBookingCashAllocations(payment.bookingCashAllocations)
  } catch {
    parsedAllocations = null
  }

  if (parsedAllocations && parsedAllocations.length > 0) {
    let unknownAllocationMinor = 0
    for (const allocation of parsedAllocations) {
      if (allocation.amountMinor <= 0) continue
      const sessionBookings = bookingsBySession.get(allocation.classSessionId) || []
      const booking =
        bookingsBySeat.get(
          `${allocation.classSessionId}:${allocation.seatNumber}`
        ) || (sessionBookings.length === 1 ? sessionBookings[0] : undefined)
      if (!booking) {
        unknownAllocationMinor += allocation.amountMinor
        continue
      }
      addWeightedAttribution(
        weighted,
        bookingAttribution(booking, allocation.amountMinor, sale)
      )
    }
    if (unknownAllocationMinor > 0) {
      addWeightedAttribution(weighted, {
        classTypeName: "Unattributed payment",
        locationId: null,
        locationName: "Unattributed payments",
        sourceCategory: sale.category,
        sourceName: sale.product || "Unattributed payment",
        weight: unknownAllocationMinor,
      })
    }
  }

  if (weighted.size === 0 && bookings.length > 0) {
    const exactSeatCash = bookings.filter(
      (booking) =>
        Number.isSafeInteger(booking.cashPaidAmountMinor) &&
        Number(booking.cashPaidAmountMinor) > 0
    )
    if (exactSeatCash.length > 0) {
      for (const booking of exactSeatCash) {
        addWeightedAttribution(
          weighted,
          bookingAttribution(booking, Number(booking.cashPaidAmountMinor), sale)
        )
      }
    } else {
      const paidWeights = bookings.map((booking) => ({
        booking,
        weight:
          typeof booking.paidAmount === "number" && booking.paidAmount > 0
            ? booking.paidAmount
            : 0,
      }))
      const paidWeightTotal = paidWeights.reduce(
        (sum, entry) => sum + entry.weight,
        0
      )
      for (const { booking, weight } of paidWeights) {
        addWeightedAttribution(
          weighted,
          bookingAttribution(
            booking,
            paidWeightTotal > 0 ? weight : 1,
            sale
          )
        )
      }
    }
  }

  if (weighted.size === 0 && (payment.creditGrants || []).length > 0) {
    for (const grant of payment.creditGrants || []) {
      addWeightedAttribution(weighted, {
        classTypeName: grant.title || standalonePaymentLabel(payment),
        locationId: grant.location?.id || grant.locationId,
        locationName:
          grant.location?.name ||
          payment.reportingLocationFallback?.name ||
          "Unattributed payments",
        sourceCategory: sale.category,
        sourceName: sale.product || grant.title || otherPaymentName(payment.origin),
        weight: Math.max(1, grant.totalCredits || 0),
      })
    }
  }

  if (weighted.size === 0) {
    addWeightedAttribution(weighted, {
      classTypeName: standalonePaymentLabel(payment),
      locationId: payment.reportingLocationFallback?.id || null,
      locationName:
        payment.reportingLocationFallback?.name || "Imported payments",
      sourceCategory: sale.category,
      // Never the free-text description: staff may have typed a name into it.
      sourceName: sale.product || otherPaymentName(payment.origin),
      weight: 1,
    })
  }

  for (const entry of weighted.values()) {
    identityByKey.set(entry.key, entry)
  }

  // A refund that cannot be matched to one of the payment's classes still
  // belongs to what the payment bought.
  const firstBooking = bookings[0]
  const refundSource = {
    sourceCategory: sale.category,
    sourceName:
      sale.product ||
      (firstBooking ? firstBooking.classSession.classType.name || "Class payment" : null) ||
      otherPaymentName(payment.origin),
  }

  return {
    weighted: Array.from(weighted.values()),
    bookingKeyById,
    identityByKey,
    refundSource,
  } satisfies PaymentAttribution
}

function allocateGrossRevenue(
  weighted: WeightedAttribution[],
  gross: number
): InternalRevenueSlice[] {
  const allWeight = weighted.reduce((sum, entry) => sum + entry.weight, 0)
  if (gross <= 0 || allWeight <= 0) return []

  let allocated = 0
  return weighted.map((entry, index) => {
    const amount =
      index === weighted.length - 1
        ? gross - allocated
        : (gross * entry.weight) / allWeight
    allocated += amount
    return {
      key: entry.key,
      classTypeName: entry.classTypeName,
      locationId: entry.locationId,
      locationName: entry.locationName,
      sourceCategory: entry.sourceCategory,
      sourceName: entry.sourceName,
      grossAmount: amount,
      amount,
    }
  })
}

function succeededRefundRows(payment: StandaloneReportPayment) {
  if (!payment.refunds || payment.refunds.length === 0) return []
  return payment.refunds
    .filter((refund) => refund.status === "SUCCEEDED")
    .map((refund) => ({
      amount: toMajorCurrencyAmount(refund.amountMinor, payment.currency),
      bookingId: refund.bookingId || null,
    }))
}

const UNATTRIBUTED_REFUND_KEY = "Unattributed refund\u0000\u0000Unattributed refunds"

function addUnattributedRefund(
  slices: InternalRevenueSlice[],
  amount: number,
  source: PaymentAttribution["refundSource"]
) {
  if (amount <= 0) return
  const key = UNATTRIBUTED_REFUND_KEY
  const existing = slices.find((slice) => slice.key === key)
  if (existing) {
    existing.amount -= amount
    return
  }
  slices.push({
    key,
    classTypeName: "Unattributed refund",
    locationId: null,
    locationName: "Unattributed refunds",
    sourceCategory: source.sourceCategory,
    sourceName: source.sourceName,
    grossAmount: 0,
    amount: -amount,
  })
}

/**
 * "Revenue by source" only: a refund that could not be matched to one of the
 * payment's classes comes off what is left of the payment, shared across what
 * it bought in proportion, so no single class or product goes below zero. The
 * piece keeps its "Unattributed refund" class and location, so the class-type
 * and location splits are exactly as before.
 */
function shareUnattributedRefundAcrossSources(slices: InternalRevenueSlice[]) {
  const index = slices.findIndex((slice) => slice.key === UNATTRIBUTED_REFUND_KEY)
  if (index < 0) return slices
  const refund = slices[index]
  const shares = new Map<string, { sourceCategory: RevenueSourceCategory; sourceName: string; amount: number }>()
  slices.forEach((slice, sliceIndex) => {
    if (sliceIndex === index || slice.amount <= 0) return
    const key = `${slice.sourceCategory}\u0000${slice.sourceName}`
    const share = shares.get(key) || { sourceCategory: slice.sourceCategory, sourceName: slice.sourceName, amount: 0 }
    share.amount += slice.amount
    shares.set(key, share)
  })
  const entries = Array.from(shares.values())
  const positiveTotal = entries.reduce((sum, entry) => sum + entry.amount, 0)
  if (entries.length === 0 || positiveTotal <= 0) return slices

  let allocated = 0
  const pieces = entries.map((entry, entryIndex) => {
    const amount =
      entryIndex === entries.length - 1
        ? refund.amount - allocated
        : (refund.amount * entry.amount) / positiveTotal
    allocated += amount
    return {
      ...refund,
      key: `${refund.key}\u0000${entry.sourceCategory}\u0000${entry.sourceName}`,
      sourceCategory: entry.sourceCategory,
      sourceName: entry.sourceName,
      amount,
    }
  })
  return [...slices.slice(0, index), ...pieces, ...slices.slice(index + 1)]
}

/**
 * A Payment is the canonical cash total. These slices distribute that one
 * total across its linked classes/locations, apply booking-scoped refunds to
 * their exact slice first, and keep the final sum equal to the headline.
 */
export function standalonePaymentRevenueSlices(
  payment: StandaloneReportPayment,
  refundMode: RevenueRefundMode,
  options: { locationId?: string } = {}
): StandalonePaymentRevenueSlice[] {
  const totalRevenue = standalonePaymentRevenue(payment, refundMode)
  if (totalRevenue <= 0) return []

  const gross = toMajorCurrencyAmount(payment.amount, payment.currency)
  const attribution = buildWeightedPaymentAttribution(payment)
  const allSlices = allocateGrossRevenue(attribution.weighted, gross)
  if (allSlices.length === 0) return []

  if (refundMode !== "gross") {
    let remainingRefund = Math.max(0, gross - totalRevenue)
    let unscopedRefund = 0

    for (const refund of succeededRefundRows(payment)) {
      if (remainingRefund <= 0) break
      const appliedAmount = Math.min(remainingRefund, refund.amount)
      remainingRefund -= appliedAmount
      if (appliedAmount <= 0) continue

      if (!refund.bookingId) {
        unscopedRefund += appliedAmount
        continue
      }

      const bookingKey = attribution.bookingKeyById.get(refund.bookingId)
      if (!bookingKey) {
        addUnattributedRefund(allSlices, appliedAmount, attribution.refundSource)
        continue
      }

      let target = allSlices.find((slice) => slice.key === bookingKey)
      if (!target) {
        const identity = attribution.identityByKey.get(bookingKey)
        if (identity) {
          target = {
            key: bookingKey,
            ...identity,
            grossAmount: 0,
            amount: 0,
          }
          allSlices.push(target)
        }
      }
      if (target) {
        const targetedAmount = Math.min(
          appliedAmount,
          Math.max(0, target.amount)
        )
        target.amount -= targetedAmount
        addUnattributedRefund(allSlices, appliedAmount - targetedAmount, attribution.refundSource)
      } else {
        addUnattributedRefund(allSlices, appliedAmount, attribution.refundSource)
      }
    }

    // Compatibility refund evidence has no booking scope. Any remainder after
    // the canonical ledger is therefore distributed proportionally instead of
    // being assigned to an arbitrary linked class or location.
    unscopedRefund += remainingRefund
    if (unscopedRefund > 0) {
      const proportionalTargets = allSlices.filter(
        (slice) => slice.grossAmount > 0
      )
      const proportionalGross = proportionalTargets.reduce(
        (sum, slice) => sum + slice.grossAmount,
        0
      )
      if (proportionalGross > 0) {
        let allocatedRefund = 0
        proportionalTargets.forEach((slice, index) => {
          const refundAmount =
            index === proportionalTargets.length - 1
              ? unscopedRefund - allocatedRefund
              : (unscopedRefund * slice.grossAmount) / proportionalGross
          allocatedRefund += refundAmount
          slice.amount -= refundAmount
        })
      } else {
        addUnattributedRefund(allSlices, unscopedRefund, attribution.refundSource)
      }
    }

    const allocatedNet = allSlices.reduce((sum, slice) => sum + slice.amount, 0)
    const remainder = totalRevenue - allocatedNet
    if (Math.abs(remainder) > Number.EPSILON) {
      allSlices[allSlices.length - 1].amount += remainder
    }
  }

  const output = shareUnattributedRefundAcrossSources(allSlices)
    .filter((slice) => Math.abs(slice.amount) > Number.EPSILON)
    .map(({ classTypeName, locationId, locationName, sourceCategory, sourceName, amount }) => ({
      classTypeName,
      locationId,
      locationName,
      sourceCategory,
      sourceName,
      amount,
    }))

  return options.locationId
    ? output.filter((slice) => slice.locationId === options.locationId)
    : output
}
