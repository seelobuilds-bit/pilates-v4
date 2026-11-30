import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { buildPublicEvent } from "@/lib/public-events"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { classEventSettingsFromConfig, EVENTS_LOOKAHEAD_DAYS } from "@/lib/class-event-settings"
import { getBookingPhotoDisplay } from "@/lib/booking-flow-config"

export const dynamic = "force-dynamic"

// About 12 months of events. A studio with more than this many upcoming event dates sees the
// soonest ones and "truncated: true".
const EVENTS_LIST_LIMIT = 500

// Upcoming events (class types ticked "This is an event") for the studio's events booking box
// and the "Upcoming events" section of the booking page. Public: no customer details.
//   ?scope=booking-page   only events also shown on the booking page
//   ?classSessionId=...   one event
//   ?classTypeId=...      every date of one event
export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  try {
    const { subdomain } = await params
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        timezone: true,
        country: true,
        stripeCurrency: true,
        appConfig: { select: { bookingFlowConfig: true } },
        // Same order as checkout, so the list shows the currency checkout charges in.
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: { currency: true, locationId: true, disabledAt: true, status: true },
        },
      },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const searchParams = request.nextUrl.searchParams
    const scope = searchParams.get("scope") === "booking-page" ? "booking-page" : "all"
    const classSessionId = searchParams.get("classSessionId")?.trim() || null
    const classTypeId = searchParams.get("classTypeId")?.trim() || null
    const now = new Date()
    const until = new Date(now.getTime() + EVENTS_LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000)
    const presentation = resolveBookingFlowPresentationConfig(studio.appConfig?.bookingFlowConfig)
    const hiddenClassTypeIds = new Set(presentation.hiddenClassTypeIds)

    const classTypes = await db.classType.findMany({
      where: { studioId: studio.id, isActive: true, ...(classTypeId ? { id: classTypeId } : {}) },
      select: { id: true, name: true, description: true, duration: true, price: true, bookingFlowConfig: true, imageUrl: true },
    })
    // Event photos show only with the studio's full look switched on, and not when the studio
    // chose "no event photos" in Booking page settings. `studioBranding` in the reply stays the
    // full-look switch (the list uses it for readable button colours).
    const showPhotos = await isStudioFeatureOn(studio.id, "booking.studioBranding")
    const showEventPhotos = showPhotos && getBookingPhotoDisplay(studio.appConfig?.bookingFlowConfig).events
    const eventTypes = classTypes.filter((classType) => {
      if (hiddenClassTypeIds.has(classType.id)) return false
      const event = classEventSettingsFromConfig(classType.bookingFlowConfig)
      return event.isEvent && (scope === "all" || event.showOnBookingPage)
    })
    if (eventTypes.length === 0) {
      return NextResponse.json({ events: [], studioBranding: showPhotos }, { headers: { "Cache-Control": "no-store, max-age=0" } })
    }

    const sessions = await db.classSession.findMany({
      where: {
        studioId: studio.id,
        classTypeId: { in: eventTypes.map((classType) => classType.id) },
        startTime: { gte: now, lte: until },
        capacity: { gt: 0 },
        ...NOT_CANCELLED_BY_STUDIO,
        ...(classSessionId ? { id: classSessionId } : {}),
      },
      include: {
        teacher: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
        location: true,
        _count: {
          select: {
            bookings: { where: { status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } } },
            waitlists: { where: { status: "WAITING" } },
          },
        },
      },
      orderBy: { startTime: "asc" },
      take: EVENTS_LIST_LIMIT + 1,
    })
    const truncated = sessions.length > EVENTS_LIST_LIMIT
    if (truncated) sessions.length = EVENTS_LIST_LIMIT

    const typeById = new Map(eventTypes.map((classType) => [classType.id, classType]))
    const events = sessions.map((session) =>
      buildPublicEvent({
        studio: {
          timezone: studio.timezone,
          country: studio.country,
          stripeCurrency: studio.stripeCurrency,
          bookingFlowConfig: studio.appConfig?.bookingFlowConfig,
          stripeAccounts: studio.stripeAccounts,
        },
        classType: { ...typeById.get(session.classTypeId)!, imageUrl: showEventPhotos ? typeById.get(session.classTypeId)!.imageUrl : null },
        session: {
          ...session,
          placesTaken: session._count.bookings,
          waitlistCount: session._count.waitlists,
        },
        presentation,
      })
    )

    return NextResponse.json({ events, truncated, studioBranding: showPhotos }, { headers: { "Cache-Control": "no-store, max-age=0" } })
  } catch (error) {
    console.error("Failed to load events:", error)
    return NextResponse.json({ error: "Events could not be loaded" }, { status: 500 })
  }
}
