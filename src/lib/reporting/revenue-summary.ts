import {
  addRevenueToMonthlyBuckets,
  buildMonthlyBucketLookup,
  buildMonthlyRevenueBuckets,
} from "./monthly"
import {
  type RevenueRefundMode,
  resolveStoreOrderRevenue,
  storeRevenueDate,
  storeSourceName,
  type StoreRevenueOrderLike,
} from "./store-revenue"
import {
  standalonePaymentDate,
  standalonePaymentClassAttributions,
  standalonePaymentLocationAttributions,
  standalonePaymentRevenue,
  type StandaloneReportPayment,
} from "./standalone-payments"
import {
  convertReportCurrency,
  type RevenueCurrencyBreakdown,
  roundReportCurrency,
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
  monthly: Array<{ month: string; amount: number; target: number }>
}

function resolveReportedBookingRevenue(booking: RevenueBookingLike, refundMode: RevenueRefundMode) {
  // Every captured booking payment is loaded once through
  // standalonePayments. Booking rows remain the attendance/class dimension,
  // never a second source of cash revenue.
  void booking
  void refundMode
  return 0
}

function addAttributedRevenue(
  target: Record<string, number>,
  amount: number,
  attributions: Array<{ name: string; share: number }>
) {
  for (const attribution of attributions) {
    const attributedAmount = amount * attribution.share
    if (attributedAmount <= 0) continue
    target[attribution.name] = (target[attribution.name] || 0) + attributedAmount
  }
}

export function buildRevenueSummary({
  bookings,
  previousBookings,
  monthlyBookings,
  storeOrders = [],
  previousStoreOrders = [],
  monthlyStoreOrders = [],
  standalonePayments = [],
  previousStandalonePayments = [],
  monthlyStandalonePayments = [],
  referenceDate = new Date(),
  refundMode = "net",
  displayCurrency,
}: {
  bookings: RevenueBookingLike[]
  previousBookings: RevenueBookingLike[]
  monthlyBookings: RevenueBookingLike[]
  storeOrders?: StoreRevenueOrderLike[]
  previousStoreOrders?: StoreRevenueOrderLike[]
  monthlyStoreOrders?: StoreRevenueOrderLike[]
  standalonePayments?: StandaloneReportPayment[]
  previousStandalonePayments?: StandaloneReportPayment[]
  monthlyStandalonePayments?: StandaloneReportPayment[]
  referenceDate?: Date
  refundMode?: RevenueRefundMode
  displayCurrency?: string
}): RevenueSummary {
  const revenueByLocation: Record<string, number> = {}
  const revenueByClassType: Record<string, number> = {}
  const revenueByCurrency: Record<string, number> = {}
  let totalRevenue = 0
  const resolvedDisplayCurrency = displayCurrency?.toLowerCase()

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

  for (const booking of bookings) {
    if (booking.status === "CANCELLED") continue
    const amount = resolveReportedBookingRevenue(booking, refundMode)
    if (amount <= 0) continue
    const convertedAmount = addRevenue(amount, booking.payment?.currency || booking.currency)

    const locationName = booking.classSession.location?.name
    if (locationName) {
      revenueByLocation[locationName] = (revenueByLocation[locationName] || 0) + convertedAmount
    }

    const className = booking.classSession.classType.name
    if (className) {
      revenueByClassType[className] = (revenueByClassType[className] || 0) + convertedAmount
    }
  }

  for (const order of storeOrders) {
    const amount = resolveStoreOrderRevenue(order, { refundMode })
    if (amount <= 0) continue
    const convertedAmount = addRevenue(amount, order.payment?.currency)

    const sourceName = storeSourceName(order)
    revenueByClassType[sourceName] = (revenueByClassType[sourceName] || 0) + convertedAmount
    revenueByLocation["Online store"] = (revenueByLocation["Online store"] || 0) + convertedAmount
  }

  for (const payment of standalonePayments) {
    const amount = standalonePaymentRevenue(payment, refundMode)
    if (amount <= 0) continue
    const convertedAmount = addRevenue(amount, payment.currency)

    addAttributedRevenue(
      revenueByClassType,
      convertedAmount,
      standalonePaymentClassAttributions(payment)
    )
    addAttributedRevenue(
      revenueByLocation,
      convertedAmount,
      standalonePaymentLocationAttributions(payment)
    )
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
    (sum, payment) => sum + addPreviousRevenue(standalonePaymentRevenue(payment, refundMode), payment.currency),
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
    const amount = standalonePaymentRevenue(payment, refundMode)
    if (amount <= 0) continue
    addMonthlyRevenue(standalonePaymentDate(payment), amount, payment.currency)
  }

  const outputCurrency = resolvedDisplayCurrency || Object.keys(revenueByCurrency)[0] || "usd"

  return {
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
    byLocation: Object.entries(revenueByLocation).map(([name, amount]) => ({ name, amount: roundReportCurrency(amount) })),
    byClassType: Object.entries(revenueByClassType).map(([name, amount]) => ({ name, amount: roundReportCurrency(amount) })),
    monthly: monthlyRevenueBuckets.map((bucket) => ({
      month: bucket.month,
      amount: roundReportCurrency(bucket.revenue),
      target: roundReportCurrency(bucket.revenue),
    })),
  }
}
