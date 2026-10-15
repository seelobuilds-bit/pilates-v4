import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import { listAvailableFutureMembershipCreditPlans } from "@/lib/client-booking-plans"
import { isClientIntroEligible, loadIntroOfferEligibility } from "@/lib/intro-offer-eligibility"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain }
    })

    if (!studio) {
      return privateJson({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      )
    }

    if (decoded.studioId !== studio.id) {
      return privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      )
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId, studioId: studio.id, isActive: true }
    })

    if (!client) {
      return privateJson({ error: "Client not found" }, { status: 404 })
    }

    const creditSummary = await getClientCreditSummary(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
    })
    const creditSnapshot = createClientCreditSnapshot(creditSummary)
    const [activeMemberships, futureMembershipCreditPlans, previousBooking, introEligible] =
      await Promise.all([
        db.clientBookingPlan.findMany({
          where: {
            studioId: studio.id,
            clientId: client.id,
            kind: "MEMBERSHIP",
            status: { in: ["active", "ending"] },
          },
          orderBy: [{ locationName: "asc" }, { title: "asc" }],
          select: {
            id: true,
            title: true,
            status: true,
            locationId: true,
            locationName: true,
          },
        }),
        listAvailableFutureMembershipCreditPlans(db, {
          studio,
          studioId: studio.id,
          clientId: client.id,
        }),
        db.booking.findFirst({
          where: {
            studioId: studio.id,
            clientId: client.id,
            status: { not: "CANCELLED" },
          },
          select: { id: true },
        }),
        loadIntroOfferEligibility(db, studio.id).then((rule) =>
          isClientIntroEligible(db, { studioId: studio.id, clientId: client.id, rule })
        ),
      ])

    return privateJson({
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      email: client.email,
      phone: client.phone,
      healthIssues: client.healthIssues,
      classNotes: client.classNotes,
      marketingEmailOptIn: client.marketingEmailOptIn,
      marketingSmsOptIn: client.marketingSmsOptIn,
      hasPreviousBooking: Boolean(previousBooking),
      // Whether the intro offer is on offer to them (the studio's Welcome offer rule).
      introEligible,
      ...clientCreditResponseFields(creditSnapshot),
      activeMemberships,
      futureMembershipCreditPlans: futureMembershipCreditPlans.map((plan) => ({
        id: plan.planId,
        title: plan.planTitle,
        locationId: plan.locationId,
        locationName: plan.locationName,
        creditsPerInterval: plan.creditsPerInterval,
        currentIntervalEnd: plan.currentIntervalEnd?.toISOString() || null,
        nextChargeAt: plan.intervalStart.toISOString(),
        nextIntervalEnd: plan.intervalEnd.toISOString(),
        reservedCredits: plan.reservedCredits,
        remainingFutureCredits: plan.remainingFutureCredits,
      })),
    })
  } catch (error) {
    console.error("Failed to load client session profile:", error)
    return privateJson(
      { error: "Your account could not be loaded. Please try again." },
      { status: 500 }
    )
  }
}
