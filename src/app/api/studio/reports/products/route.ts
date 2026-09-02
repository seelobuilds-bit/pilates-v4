import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { buildProductReport } from "@/lib/reporting/products"

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studioId = session.user.studioId
  const locationId = request.nextUrl.searchParams.get("locationId")?.trim() || null
  if (locationId) {
    const location = await db.location.findFirst({ where: { id: locationId, studioId }, select: { id: true } })
    if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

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
