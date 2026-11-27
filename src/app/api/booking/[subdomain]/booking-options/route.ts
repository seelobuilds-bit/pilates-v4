import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { privateJson } from "@/lib/private-api-response"
import { loadBookingPageFeatures } from "@/lib/booking-page-features"
import { listSpendableClientCreditGrants } from "@/lib/location-scoped-credits"
import { buildCreditChoiceOptions } from "@/lib/booking-credit-choice"
import { arrangeCreditChoicesForClass } from "@/lib/one-class-a-day-credits"
import { loadClientPlacesInClass, MAX_PLACES_PER_CUSTOMER_PER_CLASS } from "@/lib/booking-extra-place"
import { getClassAvailabilityWithWaitlist } from "@/lib/waitlist"
import { loadClientWaiverState, publicWaiverPayload } from "@/lib/studio-waiver"

export const dynamic = "force-dynamic"

// What a signed-in customer's checkout for one class needs to know about this sprint's switches:
// which balances could pay ("Customers choose which credits pay"), whether they can add another
// person, and whether they still have to agree to the studio's waiver. Used by the booking page,
// the embedded booking page and (later) the phone apps.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, locationScopedCreditsEnabled: true },
    })
    if (!studio) return privateJson({ error: "Studio not found" }, { status: 404 })

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      )
    }

    const classSessionId = request.nextUrl.searchParams.get("classSessionId")?.trim() || ""
    const classSession = classSessionId
      ? await db.classSession.findFirst({
          where: { id: classSessionId, studioId: studio.id },
          select: { id: true, startTime: true, locationId: true },
        })
      : null

    const features = await loadBookingPageFeatures(studio.id)

    const [grants, placesInClass, availability, waiverState] = await Promise.all([
      features.chooseCredits && classSession
        ? listSpendableClientCreditGrants(db, {
            studio,
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.locationId,
          })
        : Promise.resolve([]),
      features.addPersonLater && classSession
        ? loadClientPlacesInClass(db, { clientId: decoded.clientId, classSessionId: classSession.id })
        : Promise.resolve([]),
      features.addPersonLater && classSession
        ? getClassAvailabilityWithWaitlist(db, classSession.id)
        : Promise.resolve(null),
      features.waiver !== "off"
        ? loadClientWaiverState({ studioId: studio.id, clientId: decoded.clientId })
        : Promise.resolve(null),
    ])

    const classStarted = classSession ? classSession.startTime.getTime() <= Date.now() : true
    const bookedPlaces = placesInClass.length

    return privateJson({
      creditChoice: features.chooseCredits && classSession
        ? { options: buildCreditChoiceOptions(await arrangeCreditChoicesForClass(db, grants, classSession.id)) }
        : null,
      extraPlace: features.addPersonLater && classSession
        ? {
            bookedPlaces,
            spotsLeft: availability?.spotsLeft ?? 0,
            canAdd:
              bookedPlaces > 0 &&
              bookedPlaces < MAX_PLACES_PER_CUSTOMER_PER_CLASS &&
              !classStarted &&
              (availability?.spotsLeft ?? 0) > 0,
            canJoinWaitlist: bookedPlaces > 0 && !classStarted && (availability?.spotsLeft ?? 0) <= 0,
          }
        : null,
      waiver: waiverState && waiverState.waiver
        ? {
            needsAcceptance: waiverState.needsAcceptance,
            template: waiverState.needsAcceptance ? publicWaiverPayload(waiverState.waiver) : null,
          }
        : null,
    })
  } catch (error) {
    console.error("Failed to load booking options:", error)
    return privateJson({ error: "Booking options could not be loaded" }, { status: 500 })
  }
}
