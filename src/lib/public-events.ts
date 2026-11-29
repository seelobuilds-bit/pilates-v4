import { resolveEventSinglePrice, type StudioNormalBookingFlow } from "@/lib/booking-flow-config"
import { presentTeacher } from "@/lib/booking-flow-presentation"
import { placesLeft } from "@/lib/class-capacity"
import { inferLocationCurrency, locationPaymentAccountCurrency } from "@/lib/location-currency"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { publicClassTypeDescription } from "@/lib/class-event-settings"

// One upcoming event as the events box and "Upcoming events" show it (no customer details).
// Kept free of database calls so the price, places and time zone rules can be tested directly.

export type PublicEventInput = {
  studio: {
    timezone: string | null
    country: string | null
    stripeCurrency: string | null
    bookingFlowConfig: unknown
    stripeAccounts: readonly { locationId: string | null; currency: string; disabledAt: Date | null; status: string }[]
  }
  classType: { id: string; name: string; description: string | null; duration: number; price: number; bookingFlowConfig: unknown; imageUrl?: string | null }
  session: {
    id: string
    startTime: Date
    endTime: Date
    timezone: string | null
    capacity: number
    placesTaken: number
    waitlistCount: number
    location: {
      id: string
      name: string
      address: string | null
      city: string | null
      state?: string | null
      zipCode?: string | null
      timezone: string | null
    }
    teacher: { id: string; user: { firstName: string; lastName: string } }
  }
  presentation: Pick<StudioNormalBookingFlow, "hideTeacherNames" | "hiddenTeacherIds">
}

export function buildPublicEvent({ studio, classType, session, presentation }: PublicEventInput) {
  // The event's own price at this location, exactly as the event checkout charges it.
  const price = resolveEventSinglePrice({
    basePrice: classType.price,
    studioConfig: studio.bookingFlowConfig,
    classOverride: classType.bookingFlowConfig,
    locationId: session.location.id,
    locationName: session.location.name,
  })
  const spotsLeft = placesLeft(session.capacity, session.placesTaken)
  return {
    id: session.id,
    startTime: session.startTime,
    endTime: session.endTime,
    // Resolved like the rest of the app (class, then location, then studio, then country); never UTC
    // just because the studio's own time zone is empty.
    timezone: resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: studio.timezone,
      country: studio.country,
    }),
    classType: {
      id: classType.id,
      name: classType.name,
      // Null when the studio unticked "Show the description on the booking page".
      description: publicClassTypeDescription(classType),
      duration: classType.duration,
      // The event's photo; only filled in while the studio's full look is switched on.
      imageUrl: classType.imageUrl ?? null,
    },
    location: {
      id: session.location.id,
      name: session.location.name,
      address: session.location.address,
      city: session.location.city,
    },
    teacher: presentTeacher(session.teacher, presentation).user,
    price,
    // The currency checkout charges in: the location's payment account, as checkout picks it.
    currency: (
      locationPaymentAccountCurrency(studio.stripeAccounts, session.location.id) ||
      inferLocationCurrency(session.location, (studio.stripeCurrency || "usd").toLowerCase())
    ).toLowerCase(),
    capacity: session.capacity,
    spotsLeft,
    isFull: spotsLeft <= 0,
    canJoinWaitlist: spotsLeft <= 0,
    waitlistCount: session.waitlistCount,
  }
}
