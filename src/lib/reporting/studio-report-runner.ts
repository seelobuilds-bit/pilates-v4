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
import { buildClientSummary } from "@/lib/reporting/retention"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import { buildStudioReportPayload } from "./studio-report-payload"
import { buildNonRefundableCancellationReportMetrics } from "./non-refundable-cancellations"
import { buildStudioReportSeries } from "./studio-report-series"
import { buildFillRateByDayReport } from "./fill-rate-by-day"
import { countAttendedBookings } from "./attendance"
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
  fastMode?: boolean
  timeZone?: string
  data: StudioReportLoadedData
}) {
  const { studioId, days, startDate, reportEndDate, locationId, data, displayCurrency, refundMode = "net", fastMode = false, timeZone = "UTC" } = args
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
    previousClassFillRows,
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
    locationId,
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
      locationId,
    })

  const classesSummary = buildClassesSummary(classSessions)
  const fillRateByDay = buildFillRateByDayReport({
    sessions: classSessions.map((session) => ({
      startTime: session.startTime,
      capacity: session.capacity,
      attended: countAttendedBookings(session.bookings),
      timezone: session.timezone,
      locationTimezone: session.location.timezone,
    })),
    previousSessions: previousClassFillRows,
    reportTimeZone: timeZone,
    periodDays: days,
  })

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

  const marketing = fastMode
    ? {
        emailsSent: 0,
        emailOpenRate: 0,
        emailClickRate: 0,
        previousEmailOpenRate: 0,
        previousEmailClickRate: 0,
        bookingsFromEmail: 0,
        remindersSent: 0,
        noShowRate: 0,
        previousNoShowRate: 0,
        winbackSuccess: 0,
        campaigns: [],
        insights: [{ type: "info" as const, message: "Marketing insights are loaded on standard report ranges." }],
      }
    : await buildMarketingSummary({
        studioId,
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

  const { clients, retention } = fastMode
    ? {
        clients: buildClientSummary(totalClients, newClients, activeClients, churnedClients),
        retention: {
          atRiskClients: 0,
          atRiskList: [],
          membershipBreakdown: [],
          churnReasons: [],
          cohortRetention: [],
          churnRate: totalClients > 0 ? Math.round((churnedClients / totalClients) * 1000) / 10 : 0,
          churnDefinition: "inactive clients / total clients",
        },
      }
    : await buildRetentionAndClientSummary({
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
    locationId,
    timeZone,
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
      classes: {
        ...classesSummary,
        byDay: fillRateByDay.byDay,
        byDayPrevious: fillRateByDay.byDayPrevious,
        byDayOverTime: fillRateByDay.byDayOverTime,
        previousAverageFill: fillRateByDay.previousAverageFill,
      },
      bookings: {
        ...bookingSummary,
        cancelled: cancelledBookingsInPeriod.length,
        lateCancellationCount: lateCancellationMetrics.count,
        lateCancellationRevenueKept: lateCancellationMetrics.revenueKept,
        cancellationFillRate: lateCancellationMetrics.cancellationFillRate,
      },
      marketing,
      social,
      series,
      paymentCurrencies,
      fastMode,
    })
  )
}
