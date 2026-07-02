import { db } from "@/lib/db"
import { resolveLocationTimeZone, resolveStudioTimeZone } from "@/lib/timezone"

export function addReportTimeZoneToSearchParams(searchParams: URLSearchParams, timeZone: string) {
  const params = new URLSearchParams(searchParams.toString())
  params.set("reportTimeZone", timeZone)
  return params
}

export async function resolveStudioReportTimeZone(studioId: string, searchParams: URLSearchParams) {
  const rawLocationId = searchParams.get("locationId")?.trim()
  const locationId = rawLocationId && rawLocationId !== "all" ? rawLocationId : null

  const [studio, location] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true },
    }),
    locationId
      ? db.location.findFirst({
          where: { id: locationId, studioId },
          select: { timezone: true },
        })
      : Promise.resolve(null),
  ])

  if (locationId) {
    return resolveLocationTimeZone({
      locationTimeZone: location?.timezone,
      studioTimeZone: studio?.timezone,
      country: studio?.country,
    })
  }

  return resolveStudioTimeZone({
    studioTimeZone: studio?.timezone,
    country: studio?.country,
  })
}
