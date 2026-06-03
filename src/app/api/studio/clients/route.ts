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

  const [clients, lastBookingRows] = await Promise.all([
    db.client.findMany({
      where: { studioId: session.user.studioId },
      include: {
        _count: { select: { bookings: true } }
      },
      orderBy: { createdAt: "desc" }
    }),
    db.$queryRaw<Array<{ clientId: string; lastBookingAt: Date | string | null }>>(Prisma.sql`
      SELECT b."clientId", MAX(cs."startTime") AS "lastBookingAt"
      FROM "Booking" b
      INNER JOIN "ClassSession" cs ON cs.id = b."classSessionId"
      WHERE b."studioId" = ${session.user.studioId}
        AND b.status::text <> 'CANCELLED'
      GROUP BY b."clientId"
    `),
  ])

  const lastBookingByClientId = new Map(
    lastBookingRows.map((row) => [
      row.clientId,
      row.lastBookingAt ? new Date(row.lastBookingAt).toISOString() : null,
    ])
  )

  return NextResponse.json(
    clients.map((client) => ({
      ...client,
      lastBookingAt: lastBookingByClientId.get(client.id) || null,
    }))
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
