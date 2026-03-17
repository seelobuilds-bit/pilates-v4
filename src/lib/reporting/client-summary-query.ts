import { db } from "@/lib/db"
import { runDbQueries } from "@/lib/db-query-mode"
import { mapClientSummaryCountResults } from "./client-summary-counts"

type ClientSummaryCountQueries = [
  () => Promise<number>,
  () => Promise<number>,
  () => Promise<number>,
  () => Promise<number>,
]

export function buildClientSummaryCountQueries(params: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
}): ClientSummaryCountQueries {
  const { studioId, startDate, endDate, locationId } = params
  const locationClientFilter = locationId
    ? {
        bookings: {
          some: {
            classSession: {
              locationId,
            },
          },
        },
      }
    : {}

  return [
    () => db.client.count({ where: { studioId, ...locationClientFilter } }),
    () => db.client.count({ where: { studioId, isActive: true, ...locationClientFilter } }),
    () => db.client.count({ where: { studioId, isActive: false, ...locationClientFilter } }),
    () =>
      db.client.count({
        where: {
          studioId,
          ...locationClientFilter,
          createdAt: {
            gte: startDate,
            lt: endDate,
          },
        },
      }),
  ]
}

export async function fetchClientSummaryCounts(params: {
  studioId: string
  startDate: Date
  endDate: Date
  locationId?: string
}) {
  const [totalClients, activeClients, churnedClients, newClients] = await runDbQueries(
    buildClientSummaryCountQueries(params)
  )
  return mapClientSummaryCountResults({
    totalClients,
    activeClients,
    churnedClients,
    newClients,
  })
}
