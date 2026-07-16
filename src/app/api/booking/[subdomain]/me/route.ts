import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"

function resolveNextIntervalEnd(start: Date | null, interval: string | null, count: number | null) {
  if (!start) return null
  const next = new Date(start)
  const intervalCount = Number.isFinite(Number(count)) && Number(count) > 0 ? Math.round(Number(count)) : 1
  if (interval === "month") {
    next.setMonth(next.getMonth() + intervalCount)
  } else {
    next.setDate(next.getDate() + intervalCount * 7)
  }
  return next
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
      where: { id: decoded.clientId }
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
    const now = new Date()
    const activeMemberships = await db.clientBookingPlan.findMany({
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
    })
    const futureMembershipCreditPlans = await db.clientBookingPlan.findMany({
      where: {
        studioId: studio.id,
        clientId: client.id,
        kind: "MEMBERSHIP",
        status: "active",
        autoRenew: true,
        creditsPerInterval: { gt: 0 },
        nextChargeAt: { gt: now },
      },
      orderBy: { nextChargeAt: "asc" },
      select: {
        id: true,
        title: true,
        locationId: true,
        locationName: true,
        creditsPerInterval: true,
        currentIntervalEnd: true,
        nextChargeAt: true,
        billingInterval: true,
        billingIntervalCount: true,
      },
    })

    return privateJson({
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      email: client.email,
      phone: client.phone,
      marketingEmailOptIn: client.marketingEmailOptIn,
      marketingSmsOptIn: client.marketingSmsOptIn,
      ...clientCreditResponseFields(creditSnapshot),
      activeMemberships,
      futureMembershipCreditPlans: futureMembershipCreditPlans.map((plan) => ({
        id: plan.id,
        title: plan.title,
        locationId: plan.locationId,
        locationName: plan.locationName,
        creditsPerInterval: plan.creditsPerInterval,
        currentIntervalEnd: plan.currentIntervalEnd?.toISOString() || null,
        nextChargeAt: plan.nextChargeAt?.toISOString() || null,
        nextIntervalEnd: resolveNextIntervalEnd(plan.nextChargeAt, plan.billingInterval, plan.billingIntervalCount)?.toISOString() || null,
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
