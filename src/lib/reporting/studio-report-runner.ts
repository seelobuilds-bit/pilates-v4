import { NextResponse } from "next/server"
import { buildMarketingSummary } from "@/lib/reporting/marketing"
import { buildBookingSummary } from "@/lib/reporting/bookings"
import { buildClassesSummary } from "@/lib/reporting/classes"
import { buildInstructorRows, buildPreviousClassCountByTeacherId } from "@/lib/reporting/instructors"
import { buildSocialSummary } from "@/lib/reporting/social"
import { buildRevenueSummary } from "@/lib/reporting/revenue-summary"
import {
  buildRetentionAndClientSummary,
} from "@/lib/reporting/retention-composition"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import { buildStudioReportPayload } from "./studio-report-payload"
import { buildNonRefundableCancellationReportMetrics } from "./non-refundable-cancellations"
import { buildStudioReportSeries } from "./studio-report-series"
import type { RevenueRefundMode } from "./store-revenue"

type StudioReportLoadedData = Awaited<ReturnType<typeof loadStudioReportData>>

export async function runStudioReport(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  locationId?: string
  currency?: string
  displayCurrency?: string
  refundMode?: RevenueRefundMode
  data: StudioReportLoadedData
}) {
  const { studioId, days, startDate, reportEndDate, locationId, data, displayCurrency, refundMode = "net" } = args
  const {
    bookings,
    previousBookings,
    monthlyBookings,
    classSessions,
    totalClients,
    newClients,
    activeClients,
    churnedClients,
    previousClassCounts,
    studioTeachers,
    studioClients,
    cancelledBookingsInPeriod,
    periodMessages,
    previousPeriodMessages,
    reminderAutomations,
    winbackAutomations,
    activeSocialFlows,
    totalSocialTriggered,
    totalSocialResponded,
    totalSocialBooked,
    activeClientVisitRows,
    locations,
    storeOrders,
    previousStoreOrders,
    monthlyStoreOrders,
    standalonePayments,
    previousStandalonePayments,
    monthlyStandalonePayments,
    paymentCurrencies,
    studioCurrency,
  } = data
  const reportDisplayCurrency = displayCurrency || studioCurrency || paymentCurrencies[0] || "usd"

  const revenue = buildRevenueSummary({
    bookings,
    previousBookings,
    monthlyBookings,
    storeOrders,
    previousStoreOrders,
    monthlyStoreOrders,
    standalonePayments,
    previousStandalonePayments,
    monthlyStandalonePayments,
    refundMode,
    displayCurrency: reportDisplayCurrency,
  })
  const grossRevenue = refundMode === "gross"
    ? revenue
    : buildRevenueSummary({
      bookings,
      previousBookings,
      monthlyBookings,
      storeOrders,
      previousStoreOrders,
      monthlyStoreOrders,
      standalonePayments,
      previousStandalonePayments,
      monthlyStandalonePayments,
      refundMode: "gross",
      displayCurrency: reportDisplayCurrency,
    })

  const classesSummary = buildClassesSummary(classSessions)

  const clientCreatedAtById = new Map(studioClients.map((client) => [client.id, client.createdAt]))
  const bookingSummary = buildBookingSummary({
    bookings,
    clientCreatedAtById,
    startDate,
    reportEndDate,
  })

  const totalCapacity = classSessions.reduce((sum, session) => sum + session.capacity, 0)
  const lateCancellationMetrics = buildNonRefundableCancellationReportMetrics({
    cancelledBookingsInPeriod,
    totalCapacity,
  })

  const marketing = await buildMarketingSummary({
    studioId,
    startDate,
    reportEndDate,
    periodMessages,
    previousPeriodMessages,
    reminderAutomations,
    winbackAutomations,
    bookings,
    previousBookings,
  })

  const social = buildSocialSummary({
    activeFlows: activeSocialFlows,
    totalTriggered: totalSocialTriggered,
    totalResponded: totalSocialResponded,
    totalBooked: totalSocialBooked,
  })

  const previousClassCountByTeacherId = buildPreviousClassCountByTeacherId(previousClassCounts)
  const instructorRows = buildInstructorRows({
    classSessions,
    studioTeachers,
    previousClassCountByTeacherId,
  })

  const { clients, retention } = await buildRetentionAndClientSummary({
    studioClients,
    activeClientVisitRows,
    cancelledBookingsInPeriod,
    reportEndDate,
    totalClients,
    newClients,
    activeClients,
    churnedClients,
  })

  const series = buildStudioReportSeries({
    bookings,
    storeOrders,
    standalonePayments,
    classSessions,
    studioClients,
    cancelledBookingsInPeriod,
    startDate,
    reportEndDate,
    refundMode,
    displayCurrency: reportDisplayCurrency,
  })

  return NextResponse.json(
    buildStudioReportPayload({
      days,
      startDate,
      reportEndDate,
      locationId,
      locations,
      revenue: {
        ...revenue,
        grossTotal: grossRevenue.total,
        grossPreviousTotal: grossRevenue.previousTotal,
      },
      clients,
      instructors: instructorRows,
      retention,
      classes: classesSummary,
      bookings: {
        ...bookingSummary,
        lateCancellationCount: lateCancellationMetrics.count,
        lateCancellationRevenueKept: lateCancellationMetrics.revenueKept,
        cancellationFillRate: lateCancellationMetrics.cancellationFillRate,
      },
      marketing,
      social,
      series,
      paymentCurrencies,
    })
  )
}
