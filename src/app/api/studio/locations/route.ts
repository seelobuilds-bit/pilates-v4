import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { fetchStudioLocations } from "@/lib/studio-directory-query"
import { normalizeTimeZone } from "@/lib/timezone"

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const locations = await fetchStudioLocations(auth.studioId)
  const locationClientCounts = await Promise.all(
    locations.map(async (location) => {
      const clientCount = await db.client.count({
        where: {
          studioId: auth.studioId,
          isActive: true,
          bookings: {
            some: {
              classSession: {
                locationId: location.id,
              },
            },
          },
        },
      })

      return [location.id, clientCount] as const
    })
  )
  const clientCountByLocation = new Map(locationClientCounts)

  return NextResponse.json(
    locations.map((location) => ({
      ...location,
      clientCount: clientCountByLocation.get(location.id) ?? 0,
    }))
  )
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  try {
    const body = await request.json()
    const { name, address, city, state, zipCode, phone, timezone } = body
    const normalizedTimeZone = normalizeTimeZone(typeof timezone === "string" ? timezone : null)

    if (timezone !== undefined && !normalizedTimeZone) {
      return NextResponse.json({ error: "Invalid timezone" }, { status: 400 })
    }

    const location = await db.location.create({
      data: {
        name,
        address,
        city,
        state,
        zipCode,
        phone,
        timezone: normalizedTimeZone,
        studioId: auth.studioId
      }
    })

    return NextResponse.json(location)
  } catch (error) {
    console.error("Failed to create location:", error)
    return NextResponse.json({ error: "Failed to create location" }, { status: 500 })
  }
}
