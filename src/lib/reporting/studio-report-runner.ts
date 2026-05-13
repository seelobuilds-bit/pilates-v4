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
import { isNonRefundableCancellation } from "@/lib/cancellation-policy"
import { roundTo } from "./metrics"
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
  refundMode?: RevenueRefundMode
  data: StudioReportLoadedData
}) {
  const { studioId, days, startDate, reportEndDate, locationId, data, refundMode = "net" } = args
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
  } = data

  const revenue = buildRevenueSummary({
    bookings,
    previousBookings,
    monthlyBookings,
    storeOrders,
    previousStoreOrders,
    monthlyStoreOrders,
    refundMode,
  })

  const classesSummary = buildClassesSummary(classSessions)

  const clientCreatedAtById = new Map(studioClients.map((client) => [client.id, client.createdAt]))
  const bookingSummary = buildBookingSummary({
    bookings,
    clientCreatedAtById,
    startDate,
    reportEndDate,
  })

  const lateCancellationRows = cancelledBookingsInPeriod.filter(
    (booking) =>
      isNonRefundableCancellation(booking.cancellationReason) &&
      ((booking.payment?.refundedAmount ?? 0) <= 0)
  )
  const lateCancellationRevenueKept = lateCancellationRows.reduce(
    (sum, booking) => sum + (booking.paidAmount || 0),
    0
  )
  const totalCapacity = classSessions.reduce((sum, session) => sum + session.capacity, 0)
  const cancellationFillRate =
    totalCapacity > 0 ? roundTo((lateCancellationRows.length / totalCapacity) * 100, 1) : 0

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
    classSessions,
    studioClients,
    cancelledBookingsInPeriod,
    startDate,
    reportEndDate,
    refundMode,
  })

  return NextResponse.json(
    buildStudioReportPayload({
      days,
      startDate,
      reportEndDate,
      locationId,
      locations,
      revenue,
      clients,
      instructors: instructorRows,
      retention,
      classes: classesSummary,
      bookings: {
        ...bookingSummary,
        lateCancellationCount: lateCancellationRows.length,
        lateCancellationRevenueKept: roundTo(lateCancellationRevenueKept, 2),
        cancellationFillRate,
      },
      marketing,
      social,
      series,
    })
  )
}
