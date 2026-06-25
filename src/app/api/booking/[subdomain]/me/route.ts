import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { MEMBERSHIP_ADVANCE_RESERVATION_STATUS, getMembershipIntervalEnd } from "@/lib/client-booking-plans"

async function getActiveMemberships(studioId: string, clientId: string) {
  const memberships = await db.clientBookingPlan.findMany({
    where: {
      studioId,
      clientId,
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
      creditsPerInterval: true,
      creditsPerRenewal: true,
      creditsUsedInInterval: true,
      currentIntervalEnd: true,
      nextChargeAt: true,
      autoRenew: true,
      billingInterval: true,
      billingIntervalCount: true,
    },
  })

  return Promise.all(
    memberships.map(async (membership) => {
      const nextIntervalStart = membership.nextChargeAt || membership.currentIntervalEnd
      const nextIntervalEnd =
        nextIntervalStart && membership.billingInterval && membership.billingIntervalCount
          ? getMembershipIntervalEnd({
              start: nextIntervalStart,
              billingInterval: membership.billingInterval,
              billingIntervalCount: membership.billingIntervalCount,
            })
          : null
      const nextIntervalReservedCredits = nextIntervalStart && nextIntervalEnd
        ? await db.booking.count({
            where: {
              studioId,
              clientId,
              membershipCreditPlanId: membership.id,
              membershipCreditStatus: {
                in: [MEMBERSHIP_ADVANCE_RESERVATION_STATUS.RESERVED, MEMBERSHIP_ADVANCE_RESERVATION_STATUS.APPLIED],
              },
              status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] },
              classSession: {
                startTime: {
                  gte: nextIntervalStart,
                  lt: nextIntervalEnd,
                },
              },
            },
          })
        : 0
      const creditsPerInterval = membership.creditsPerInterval ?? membership.creditsPerRenewal ?? 0

      return {
        ...membership,
        nextIntervalStart,
        nextIntervalEnd,
        nextIntervalReservedCredits,
        nextIntervalAvailableCredits: Math.max(0, creditsPerInterval - nextIntervalReservedCredits),
      }
    })
  )
}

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
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId }
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const creditSummary = await getClientCreditSummary(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
    })
    const activeMemberships = await getActiveMemberships(studio.id, client.id)

    return NextResponse.json({
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      email: client.email,
      phone: client.phone,
      marketingEmailOptIn: client.marketingEmailOptIn,
      marketingSmsOptIn: client.marketingSmsOptIn,
      credits: creditSummary.total,
      locationScopedCreditsEnabled: creditSummary.locationScoped,
      creditBalances: creditSummary.balances,
      activeMemberships,
    })
  } catch {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  }
}
