import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import bcrypt from "bcryptjs"
import { marketingConsentCreateData } from "@/lib/marketing/consent"

export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const [studio, clients, lastBookingRows, clientLocationRows] = await Promise.all([
    db.studio.findUnique({
      where: { id: session.user.studioId },
      select: { locationScopedCreditsEnabled: true },
    }),
    db.client.findMany({
      where: { studioId: session.user.studioId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        credits: true,
        isActive: true,
        createdAt: true,
        _count: { select: { bookings: true } },
        locationCreditBalances: {
          select: {
            id: true,
            locationId: true,
            credits: true,
            location: {
              select: {
                id: true,
                name: true,
              },
            },
          },
          orderBy: [{ credits: "desc" }, { updatedAt: "desc" }],
        },
        bookingPlans: {
          select: {
            id: true,
            kind: true,
            status: true,
            title: true,
            autoRenew: true,
            locationId: true,
            locationName: true,
            location: {
              select: {
                id: true,
                name: true,
              },
            },
          },
          orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.$queryRaw<Array<{ clientId: string; lastBookingAt: Date | string | null }>>(Prisma.sql`
      SELECT b."clientId", MAX(cs."startTime") AS "lastBookingAt"
      FROM "Booking" b
      INNER JOIN "ClassSession" cs ON cs.id = b."classSessionId"
      WHERE b."studioId" = ${session.user.studioId}
        AND b.status::text <> 'CANCELLED'
      GROUP BY b."clientId"
    `),
    db.$queryRaw<Array<{ clientId: string; locationId: string; locationName: string }>>(Prisma.sql`
      SELECT DISTINCT b."clientId", l.id AS "locationId", l.name AS "locationName"
      FROM "Booking" b
      INNER JOIN "ClassSession" cs ON cs.id = b."classSessionId"
      INNER JOIN "Location" l ON l.id = cs."locationId"
      WHERE b."studioId" = ${session.user.studioId}
        AND b.status::text <> 'CANCELLED'
      ORDER BY l.name ASC
    `),
  ])

  const lastBookingByClientId = new Map(
    lastBookingRows.map((row) => [
      row.clientId,
      row.lastBookingAt ? new Date(row.lastBookingAt).toISOString() : null,
    ])
  )

  const locationScopedCreditsEnabled = studio?.locationScopedCreditsEnabled === true
  const locationsByClientId = new Map<string, Array<{ id: string; name: string }>>()

  for (const row of clientLocationRows) {
    const locations = locationsByClientId.get(row.clientId) || []
    if (!locations.some((location) => location.id === row.locationId)) {
      locations.push({ id: row.locationId, name: row.locationName })
      locationsByClientId.set(row.clientId, locations)
    }
  }

  return NextResponse.json(
    clients.map((client) => {
      const creditBalances = client.locationCreditBalances.map((balance) => ({
        id: balance.id,
        locationId: balance.locationId,
        locationName: balance.location.name,
        credits: balance.credits,
      }))
      const totalLocationCredits = creditBalances.reduce((sum, balance) => sum + balance.credits, 0)
      const { locationCreditBalances: _locationCreditBalances, bookingPlans: _bookingPlans, ...clientFields } = client
      const locationMap = new Map((locationsByClientId.get(client.id) || []).map((location) => [location.id, location]))
      for (const balance of creditBalances) {
        locationMap.set(balance.locationId, { id: balance.locationId, name: balance.locationName })
      }
      for (const plan of client.bookingPlans) {
        if (!plan.locationId) continue
        const locationName = plan.location?.name || plan.locationName
        if (!locationName) continue
        locationMap.set(plan.locationId, { id: plan.locationId, name: locationName })
      }

      return {
        ...clientFields,
        credits: locationScopedCreditsEnabled ? totalLocationCredits : client.credits,
        locationScopedCreditsEnabled,
        creditBalances,
        locations: Array.from(locationMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
        bookingPlans: client.bookingPlans.map((plan) => ({
          id: plan.id,
          kind: plan.kind,
          status: plan.status,
          title: plan.title,
          autoRenew: plan.autoRenew,
          locationId: plan.locationId,
          locationName: plan.location?.name || plan.locationName,
        })),
        lastBookingAt: lastBookingByClientId.get(client.id) || null,
      }
    })
  )
}

export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { email, firstName, lastName, phone, credits } = body
    const parsedPhone = typeof phone === "string" ? phone.trim() : null

    // Check if client already exists at this studio
    const existingClient = await db.client.findFirst({
      where: {
        email,
        studioId: session.user.studioId
      }
    })

    if (existingClient) {
      return NextResponse.json({ error: "Client with this email already exists" }, { status: 400 })
    }

    // Create a temporary password
    const tempPassword = await bcrypt.hash("client123", 10)

    const client = await db.client.create({
      data: {
        email,
        firstName,
        lastName,
        phone: parsedPhone || null,
        credits: credits || 0,
        password: tempPassword,
        ...marketingConsentCreateData({
          emailOptIn: body.marketingEmailOptIn,
          smsOptIn: body.marketingSmsOptIn,
          phone: parsedPhone,
          source: "OWNER",
        }),
        studioId: session.user.studioId
      }
    })

    return NextResponse.json(client)
  } catch (error) {
    console.error("Failed to create client:", error)
    return NextResponse.json({ error: "Failed to create client" }, { status: 500 })
  }
}
