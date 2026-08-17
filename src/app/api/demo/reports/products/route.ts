import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"
import { buildProductReport } from "@/lib/reporting/products"

export async function GET(request: NextRequest) {
  const studioId = await getDemoStudioId()
  if (!studioId) {
    return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
  }

  const requestedLocationId = request.nextUrl.searchParams.get("locationId")?.trim() || null
  const location = requestedLocationId
    ? await db.location.findFirst({
        where: { id: requestedLocationId, studioId },
        select: { id: true },
      })
    : null
  if (requestedLocationId && !location) {
    return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }
  const locationId = location?.id || null

  const [grants, membershipPlans] = await Promise.all([
    db.clientCreditGrant.findMany({
      where: {
        studioId,
        kind: { in: ["PACK", "MEMBERSHIP"] },
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        kind: true,
        status: true,
        title: true,
        totalCredits: true,
        remainingCredits: true,
        startsAt: true,
        expiresAt: true,
        grantedAt: true,
        amountPaid: true,
        currency: true,
        client: { select: { id: true, firstName: true, lastName: true, email: true } },
        location: { select: { id: true, name: true } },
      },
      orderBy: { grantedAt: "desc" },
    }),
    db.clientBookingPlan.findMany({
      where: {
        studioId,
        kind: "MEMBERSHIP",
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        kind: true,
        status: true,
        title: true,
        startDate: true,
        endDate: true,
        client: { select: { id: true } },
      },
    }),
  ])

  return NextResponse.json({
    ...buildProductReport({ grants, membershipPlans }),
    generatedAt: new Date().toISOString(),
  })
}
