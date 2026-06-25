import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { createClientToken, isJWTConfigured } from "@/lib/client-auth"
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

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    // Security check
    if (!isJWTConfigured()) {
      console.error("JWT_SECRET not configured")
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 })
    }

    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, locationScopedCreditsEnabled: true }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const body = await request.json()
    const { email, password } = body

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password required" }, { status: 400 })
    }

    const parsedEmail = String(email).trim().toLowerCase()

    const client = await db.client.findFirst({
      where: {
        studioId: studio.id,
        email: {
          equals: parsedEmail,
          mode: "insensitive"
        }
      }
    })

    if (!client || !client.password) {
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 })
    }

    const isValid = await bcrypt.compare(password, client.password)

    if (!isValid) {
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 })
    }

    const token = createClientToken({
      clientId: client.id,
      studioId: studio.id,
      email: client.email
    })

    if (!token) {
      return NextResponse.json({ error: "Failed to create session" }, { status: 500 })
    }

    const cookieStore = await cookies()
    cookieStore.set(`client_token_${subdomain}`, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 7
    })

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
      token,
    })
  } catch (error) {
    console.error("Login error:", error)
    return NextResponse.json({ error: "Failed to login" }, { status: 500 })
  }
}
