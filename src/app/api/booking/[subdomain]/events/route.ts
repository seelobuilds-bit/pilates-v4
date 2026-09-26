import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES, placesLeft } from "@/lib/class-capacity"
import {
  calculateBookingFlowPrice,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { presentTeacher, resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { inferLocationCurrency } from "@/lib/location-currency"
import { classEventSettingsFromConfig, EVENTS_LOOKAHEAD_DAYS } from "@/lib/class-event-settings"

export const dynamic = "force-dynamic"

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
        stripeCurrency: true,
        appConfig: { select: { bookingFlowConfig: true } },
        stripeAccounts: {
          where: { disabledAt: null, status: { not: "DISABLED" } },
          select: { currency: true, locationId: true },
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
      select: { id: true, name: true, description: true, duration: true, price: true, bookingFlowConfig: true },
    })
    const eventTypes = classTypes.filter((classType) => {
      if (hiddenClassTypeIds.has(classType.id)) return false
      const event = classEventSettingsFromConfig(classType.bookingFlowConfig)
      return event.isEvent && (scope === "all" || event.showOnBookingPage)
    })
    if (eventTypes.length === 0) {
      return NextResponse.json({ events: [] }, { headers: { "Cache-Control": "no-store, max-age=0" } })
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
      take: 100,
    })

    const defaultCurrency = (studio.stripeCurrency || "usd").toLowerCase()
    const accountCurrencyByLocation = new Map(
      studio.stripeAccounts
        .filter((account) => account.locationId && account.currency)
        .map((account) => [account.locationId as string, account.currency.toLowerCase()])
    )
    const typeById = new Map(eventTypes.map((classType) => [classType.id, classType]))

    const events = sessions.map((session) => {
      const classType = typeById.get(session.classTypeId)!
      const flow = resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride: classType.bookingFlowConfig,
        locationId: session.location.id,
        locationName: session.location.name,
      })
      const offer = resolveBookingFlowOffer(flow, "single", flow.defaultSelection.mode === "single" ? flow.defaultSelection.offerId : null)
      const price = calculateBookingFlowPrice({ basePrice: classType.price, bookingType: "single", flow, offerId: offer?.id })
      const spotsLeft = placesLeft(session.capacity, session._count.bookings)
      return {
        id: session.id,
        startTime: session.startTime,
        endTime: session.endTime,
        timezone: session.timezone || session.location.timezone || studio.timezone || null,
        classType: {
          id: classType.id,
          name: classType.name,
          description: classType.description,
          duration: classType.duration,
        },
        location: {
          id: session.location.id,
          name: session.location.name,
          address: session.location.address,
          city: session.location.city,
        },
        teacher: presentTeacher(session.teacher, presentation).user,
        price,
        currency: accountCurrencyByLocation.get(session.location.id) || inferLocationCurrency(session.location, defaultCurrency),
        capacity: session.capacity,
        spotsLeft,
        isFull: spotsLeft <= 0,
        canJoinWaitlist: spotsLeft <= 0,
        waitlistCount: session._count.waitlists,
      }
    })

    return NextResponse.json({ events }, { headers: { "Cache-Control": "no-store, max-age=0" } })
  } catch (error) {
    console.error("Failed to load events:", error)
    return NextResponse.json({ error: "Events could not be loaded" }, { status: 500 })
  }
}
