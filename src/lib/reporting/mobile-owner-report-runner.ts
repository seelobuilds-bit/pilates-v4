import { buildMobileOwnerReportResponse } from "./mobile-owner-report-response"
import { buildMobileOwnerSeries } from "./mobile-owner-report-series"
import { type MobileReportsPayload } from "./mobile-report-payload"
import { buildStudioOwnerWindowMetrics } from "./studio-owner-window-metrics"
import type { StoreRevenueOrderLike } from "./store-revenue"
import type { StandaloneReportPayment } from "./standalone-payments"

type StudioSummary = MobileReportsPayload["studio"]

type OwnerBooking = {
  status: Parameters<typeof buildStudioOwnerWindowMetrics>[0]["currentBookings"][number]["status"]
  paidAmount: number | null
  payment?: Parameters<typeof buildStudioOwnerWindowMetrics>[0]["currentBookings"][number]["payment"]
  classSession: {
    startTime: Date
    classType: {
      price: number
    }
  }
}

type OwnerSession = {
  startTime: Date
  capacity: number
  classType: { name: string }
  bookings: Array<{
    status: Parameters<typeof buildStudioOwnerWindowMetrics>[0]["currentSessions"][number]["bookings"][number]["status"]
  }>
}

type OwnerBaseData = {
  bookings: OwnerBooking[]
  previousBookings: Parameters<typeof buildStudioOwnerWindowMetrics>[0]["previousBookings"]
  storeOrders?: StoreRevenueOrderLike[]
  previousStoreOrders?: StoreRevenueOrderLike[]
  payments?: StandaloneReportPayment[]
  previousPayments?: StandaloneReportPayment[]
  classSessions: OwnerSession[]
  studioClients: Array<{ createdAt: Date }>
  newClients: number
  previousNewClients: number
}

export function runMobileOwnerReport(args: {
  studio: StudioSummary
  periodDays: number
  currentStart: Date
  previousStart: Date
  periodEnd: Date
  responseEnd: Date
  currentBase: OwnerBaseData
  previousSessions: OwnerSession[]
}): MobileReportsPayload {
  const ownerMetrics = buildStudioOwnerWindowMetrics({
    currentBookings: args.currentBase.bookings,
    previousBookings: args.currentBase.previousBookings,
    currentStoreOrders: args.currentBase.storeOrders,
    previousStoreOrders: args.currentBase.previousStoreOrders,
    currentPayments: args.currentBase.payments,
    previousPayments: args.currentBase.previousPayments,
    currentSessions: args.currentBase.classSessions,
    previousSessions: args.previousSessions,
    currentNewClients: args.currentBase.newClients,
    previousNewClients: args.currentBase.previousNewClients,
    periodEnd: args.periodEnd,
  })

  const ownerSeries = buildMobileOwnerSeries({
    startDate: args.currentStart,
    endDate: args.periodEnd,
    bookings: args.currentBase.bookings,
    storeOrders: args.currentBase.storeOrders,
    payments: args.currentBase.payments,
    sessions: args.currentBase.classSessions,
    newClients: args.currentBase.studioClients,
  })

  return buildMobileOwnerReportResponse({
    studio: args.studio,
    periodDays: args.periodDays,
    periodEnd: args.periodEnd,
    rangeStart: args.currentStart,
    rangeEnd: args.responseEnd,
    metrics: ownerMetrics,
    sessions: args.currentBase.classSessions,
    series: ownerSeries,
  })
}
