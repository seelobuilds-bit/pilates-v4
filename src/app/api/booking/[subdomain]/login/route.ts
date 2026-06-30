import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { createClientToken, isJWTConfigured } from "@/lib/client-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { getMembershipIntervalEnd } from "@/lib/client-booking-plans"
import {
  isTemporaryClientPasswordHash,
  unwrapTemporaryClientPasswordHash,
} from "@/lib/client-one-time-password"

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
        ? await db.clientCreditLedger.count({
            where: {
              studioId,
              clientId,
              clientBookingPlanId: membership.id,
              reason: "membership_future_booking",
              booking: {
                status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] },
                classSession: {
                  startTime: {
                    gte: nextIntervalStart,
                    lt: nextIntervalEnd,
                  },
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

    const hasTemporaryPassword = isTemporaryClientPasswordHash(client.password)
    const passwordHash = hasTemporaryPassword ? unwrapTemporaryClientPasswordHash(client.password) : client.password
    const isValid = await bcrypt.compare(password, passwordHash)

    if (!isValid) {
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 })
    }

    if (hasTemporaryPassword) {
      if (!client.resetToken || !client.resetTokenExpiry || client.resetTokenExpiry <= new Date()) {
        return NextResponse.json(
          { error: "This one-time password has expired. Please ask the studio for a new one." },
          { status: 401 }
        )
      }

      await db.client.update({
        where: { id: client.id },
        data: { password: null },
      })

      return NextResponse.json({
        requiresPasswordReset: true,
        message: "Please create a new password to finish signing in.",
        redirectTo: `/${subdomain}/reset-password?token=${encodeURIComponent(client.resetToken)}&mode=setup`,
      })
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

    let creditSummary: Awaited<ReturnType<typeof getClientCreditSummary>> = {
      locationScoped: false,
      total: client.credits || 0,
      balances: [],
    }
    let activeMemberships: Awaited<ReturnType<typeof getActiveMemberships>> = []

    try {
      ;[creditSummary, activeMemberships] = await Promise.all([
        getClientCreditSummary(db, {
          studio,
          studioId: studio.id,
          clientId: client.id,
        }),
        getActiveMemberships(studio.id, client.id),
      ])
    } catch (profileError) {
      console.error("[BOOKING] Login succeeded but client profile enrichment failed:", profileError)
    }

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
