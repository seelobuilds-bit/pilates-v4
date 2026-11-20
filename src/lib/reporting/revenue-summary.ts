import {
  addRevenueToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyRevenueBuckets,
} from "./monthly"
import { resolveBookingRevenue } from "./revenue"
import {
  type RevenueRefundMode,
  resolveStoreOrderRevenue,
  storeRevenueDate,
  storeSourceName,
  type StoreRevenueOrderLike,
} from "./store-revenue"
import {
  standalonePaymentDate,
  standalonePaymentRevenueSlices,
  type StandaloneReportPayment,
} from "./standalone-payments"
import { SALE_PERIOD_REVENUE_BASIS } from "./revenue-basis"
import { createRevenueSourceAccumulator, type RevenueSourceGroup } from "./revenue-sources"
import {
  convertReportCurrency,
  type RevenueCurrencyBreakdown,
  roundReportCurrency,
  roundReportCurrencyBucketsToAggregate,
} from "./currency-conversion"

type RevenueBookingLike = {
  status: string
  paidAmount: number | null
  currency?: string | null
  payment?: {
    status?: string | null
    refundedAmount?: number | null
    currency?: string | null
  } | null
  classSession: {
    startTime?: Date
    classType: {
      name?: string
      price: number | null
    }
    location?: {
      name: string
    }
  }
}

type RevenueSummary = {
  basis: typeof SALE_PERIOD_REVENUE_BASIS
  total: number
  previousTotal: number
  displayCurrency: string
  byCurrency: RevenueCurrencyBreakdown[]
  conversion: {
    estimated: boolean
    source: string
  }
  byLocation: Array<{ name: string; amount: number }>
  byClassType: Array<{ name: string; amount: number }>
  /** What customers paid for: memberships, class packs, intro offers, drop-ins … with their products. */
  bySource: RevenueSourceGroup[]
  monthly: Array<{ month: string; amount: number; target: number }>
}

function resolveReportedBookingRevenue(
  booking: RevenueBookingLike,
  refundMode: RevenueRefundMode
) {
  // Payment rows are the canonical cash source. A linked payment is therefore
  // reported through standalonePayments exactly once, even when it funds
  // multiple seats/bookings.
  if (booking.payment) return 0
  const gross = resolveBookingRevenue(booking.paidAmount, booking.classSession.classType.price, booking.payment)
  if (refundMode === "gross") return gross
  return gross
}

export function buildRevenueSummary({
  bookings,
  previousBookings,
  monthlyBookings,
  storeOrders = [],
  previousStoreOrders = [],
  monthlyStoreOrders = [],
  standalonePayments,
  previousStandalonePayments,
  monthlyStandalonePayments,
  referenceDate = new Date(),
  refundMode = "net",
  displayCurrency,
  locationId,
}: {
  bookings: RevenueBookingLike[]
  previousBookings: RevenueBookingLike[]
  monthlyBookings: RevenueBookingLike[]
  storeOrders?: StoreRevenueOrderLike[]
  previousStoreOrders?: StoreRevenueOrderLike[]
  monthlyStoreOrders?: StoreRevenueOrderLike[]
  standalonePayments: StandaloneReportPayment[]
  previousStandalonePayments: StandaloneReportPayment[]
  monthlyStandalonePayments: StandaloneReportPayment[]
  referenceDate?: Date
  refundMode?: RevenueRefundMode
  displayCurrency: string
  locationId?: string
}): RevenueSummary {
  const revenueByLocation: Record<string, number> = {}
  const revenueByClassType: Record<string, number> = {}
  const revenueBySource = createRevenueSourceAccumulator()
  const revenueByCurrency: Record<string, number> = {}
  let totalRevenue = 0
  const resolvedDisplayCurrency = displayCurrency.toLowerCase()

  const addRevenue = (amount: number, sourceCurrency: string | null | undefined) => {
    if (amount <= 0) return 0
    const normalizedCurrency = (sourceCurrency || resolvedDisplayCurrency || "usd").toLowerCase()
    revenueByCurrency[normalizedCurrency] = roundReportCurrency((revenueByCurrency[normalizedCurrency] || 0) + amount)
    const convertedAmount = resolvedDisplayCurrency
      ? convertReportCurrency(amount, normalizedCurrency, resolvedDisplayCurrency)
      : amount
    totalRevenue += convertedAmount
    return convertedAmount
  }

  const addPreviousRevenue = (amount: number, sourceCurrency: string | null | undefined) =>
    amount <= 0
      ? 0
      : resolvedDisplayCurrency
        ? convertReportCurrency(amount, sourceCurrency || resolvedDisplayCurrency, resolvedDisplayCurrency)
        : amount

  const addMonthlyRevenue = (date: Date, amount: number, sourceCurrency: string | null | undefined) => {
    const convertedAmount =
      amount <= 0
        ? 0
        : resolvedDisplayCurrency
          ? convertReportCurrency(amount, sourceCurrency || resolvedDisplayCurrency, resolvedDisplayCurrency)
          : amount
    if (convertedAmount <= 0) return
    addRevenueToMonthlyBuckets(monthlyRevenueLookup, date, convertedAmount)
  }

  bookings.forEach((booking, bookingIndex) => {
    if (booking.status === "CANCELLED") return
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    const convertedAmount = addRevenue(amount, booking.payment?.currency || booking.currency)
    if (convertedAmount <= 0) return

    const locationName = booking.classSession.location?.name || "Unattributed payments"
    revenueByLocation[locationName] = (revenueByLocation[locationName] || 0) + convertedAmount

    const className = booking.classSession.classType.name || "Class payment"
    revenueByClassType[className] = (revenueByClassType[className] || 0) + convertedAmount
    // Older bookings paid without a Payment row: a class paid for on its own.
    revenueBySource.add("dropin", className, convertedAmount, `booking:${bookingIndex}`)
  })

  for (const order of storeOrders) {
    const amount = resolveStoreOrderRevenue(order, { refundMode })
    if (amount <= 0) continue
    const convertedAmount = addRevenue(amount, order.payment?.currency)

    const sourceName = storeSourceName(order)
    revenueByClassType[sourceName] = (revenueByClassType[sourceName] || 0) + convertedAmount
    revenueByLocation["Online store"] = (revenueByLocation["Online store"] || 0) + convertedAmount
    revenueBySource.add("store", sourceName, convertedAmount, `store:${order.id}`)
  }

  for (const payment of standalonePayments) {
    const slices = standalonePaymentRevenueSlices(payment, refundMode, { locationId })
    const amount = slices.reduce((sum, slice) => sum + slice.amount, 0)
    if (amount <= 0) continue
    addRevenue(amount, payment.currency)

    for (const slice of slices) {
      const convertedAmount = convertReportCurrency(
        slice.amount,
        payment.currency,
        resolvedDisplayCurrency
      )
      revenueByClassType[slice.classTypeName] =
        (revenueByClassType[slice.classTypeName] || 0) + convertedAmount
      revenueByLocation[slice.locationName] =
        (revenueByLocation[slice.locationName] || 0) + convertedAmount
      revenueBySource.add(slice.sourceCategory, slice.sourceName, convertedAmount, `payment:${payment.id}`)
    }
  }

  const previousBookingRevenue = previousBookings.reduce((sum, booking) => {
    if (booking.status === "CANCELLED") return sum
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    return sum + addPreviousRevenue(amount, booking.payment?.currency || booking.currency)
  }, 0)
  const previousStoreRevenue = previousStoreOrders.reduce(
    (sum, order) => sum + addPreviousRevenue(resolveStoreOrderRevenue(order, { refundMode }), order.payment?.currency),
    0
  )
  const previousStandaloneRevenue = previousStandalonePayments.reduce(
    (sum, payment) =>
      sum +
      addPreviousRevenue(
        standalonePaymentRevenueSlices(payment, refundMode, { locationId }).reduce(
          (paymentSum, slice) => paymentSum + slice.amount,
          0
        ),
        payment.currency
      ),
    0
  )
  const previousTotalRevenue = previousBookingRevenue + previousStoreRevenue + previousStandaloneRevenue

  const monthlyRevenueBuckets = buildMonthlyRevenueBuckets(referenceDate, 6)
  const monthlyRevenueLookup = buildMonthlyBucketLookup(monthlyRevenueBuckets)

  for (const booking of monthlyBookings) {
    if (booking.status === "CANCELLED") continue
    if (!booking.classSession.startTime) continue
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    addMonthlyRevenue(new Date(booking.classSession.startTime), amount, booking.payment?.currency || booking.currency)
  }

  for (const order of monthlyStoreOrders) {
    const amount = resolveStoreOrderRevenue(order, { refundMode })
    if (amount <= 0) continue
    addMonthlyRevenue(storeRevenueDate(order), amount, order.payment?.currency)
  }

  for (const payment of monthlyStandalonePayments) {
    const amount = standalonePaymentRevenueSlices(payment, refundMode, {
      locationId,
    }).reduce((sum, slice) => sum + slice.amount, 0)
    if (amount <= 0) continue
    addMonthlyRevenue(standalonePaymentDate(payment), amount, payment.currency)
  }

  const outputCurrency = resolvedDisplayCurrency || Object.keys(revenueByCurrency)[0] || "usd"
  const roundedLocationAmounts = roundReportCurrencyBucketsToAggregate(
    Object.values(revenueByLocation)
  )
  const roundedClassTypeAmounts = roundReportCurrencyBucketsToAggregate(
    Object.values(revenueByClassType)
  )

  return {
    basis: SALE_PERIOD_REVENUE_BASIS,
    total: roundReportCurrency(totalRevenue),
    previousTotal: roundReportCurrency(previousTotalRevenue),
    displayCurrency: outputCurrency,
    byCurrency: Object.entries(revenueByCurrency)
      .map(([currency, amount]) => ({ currency, amount: roundReportCurrency(amount) }))
      .sort((left, right) => left.currency.localeCompare(right.currency)),
    conversion: {
      estimated: Boolean(resolvedDisplayCurrency && Object.keys(revenueByCurrency).some((currency) => currency !== resolvedDisplayCurrency)),
      source: "Configured reporting estimate",
    },
    byLocation: Object.keys(revenueByLocation).map((name, index) => ({
      name,
      amount: roundedLocationAmounts[index],
    })),
    byClassType: Object.keys(revenueByClassType).map((name, index) => ({
      name,
      amount: roundedClassTypeAmounts[index],
    })),
    bySource: revenueBySource.build(roundReportCurrencyBucketsToAggregate),
    monthly: monthlyRevenueBuckets.map((bucket) => ({
      month: bucket.month,
      amount: roundReportCurrency(bucket.revenue),
      target: roundReportCurrency(bucket.revenue),
    })),
  }
}
