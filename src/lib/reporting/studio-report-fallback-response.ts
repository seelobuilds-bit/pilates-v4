import { db } from "@/lib/db"
import { NextResponse } from "next/server"
import { buildPartialReportsPayload } from "./fallback"
import { fetchClientSummaryCounts } from "./client-summary-query"

export async function buildStudioReportFallbackResponse(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  locationId?: string
}) {
  const { studioId, days, startDate, reportEndDate, locationId } = args

  try {
    const [clientCounts, locations] = await Promise.all([
      fetchClientSummaryCounts({
        studioId,
        startDate,
        endDate: reportEndDate,
        locationId,
      }),
      db.location.findMany({
        where: {
          studioId,
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          isActive: true,
        },
        orderBy: [{ name: "asc" }],
      }),
    ])
    const { totalClients, activeClients, churnedClients, newClients } = clientCounts

    return NextResponse.json(
      {
        ...buildPartialReportsPayload({
          totalClients,
          newClients,
          activeClients,
          churnedClients,
          days,
          startDate,
          endDate: reportEndDate,
          warningMessage: "Partial reports payload returned due to data timeout. Retry shortly.",
        }),
        selectedLocationId: locationId ?? null,
        locations,
      }
    )
  } catch (fallbackError) {
    console.error("Failed to build fallback reports payload:", fallbackError)
    return NextResponse.json(
      {
        ...buildPartialReportsPayload({
          totalClients: 0,
          newClients: 0,
          activeClients: 0,
          churnedClients: 0,
          days,
          startDate,
          endDate: reportEndDate,
          warningMessage: "Reports are temporarily degraded. Retry in a moment.",
          includeChurnMeta: true,
        }),
        selectedLocationId: locationId ?? null,
        locations: [],
      }
    )
  }
}
