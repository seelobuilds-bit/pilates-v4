import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { marketingConsentCreateData } from "@/lib/marketing/consent"
import {
  getClientCreditSummary,
  getClientCreditSummaries,
  incrementClientCredit,
  type ClientCreditSummary,
} from "@/lib/location-scoped-credits"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import { withoutLoginSecrets } from "@/lib/teacher-public-select"
import {
  parseManualCreditOperationId,
  runSerializableManualCreditTransaction,
} from "@/lib/manual-credit-adjustment"
import { buildClientVisibleLocations } from "@/lib/client-visible-locations"

function parseStartingCredits(value: unknown) {
  const parsed = Number(value ?? 0)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 500) {
    return null
  }
  return parsed
}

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
        locationCreditBalances: {
          select: {
            locationId: true,
            location: {
              select: {
                id: true,
                name: true,
              },
            },
          },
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
  const creditSummaries = studio
    ? await getClientCreditSummaries(db, {
        studio,
        studioId: session.user.studioId,
        clientIds: clients.map((client) => client.id),
      })
    : new Map<string, ClientCreditSummary>()
  const locationsByClientId = new Map<string, Array<{ id: string; name: string }>>()

  for (const row of clientLocationRows) {
    const locations = locationsByClientId.get(row.clientId) || []
    if (!locations.some((location) => location.id === row.locationId)) {
      locations.push({ id: row.locationId, name: row.locationName })
      locationsByClientId.set(row.clientId, locations)
    }
  }

  return privateJson(
    clients.map((client) => {
      const creditSummary = creditSummaries.get(client.id) || {
        locationScoped: locationScopedCreditsEnabled,
        total: Math.max(0, client.credits),
        balances: [],
      }
      const creditBalances = creditSummary.balances.map((balance) => ({
        id: `credit-balance-${client.id}-${balance.locationId}`,
        locationId: balance.locationId,
        locationName: balance.locationName,
        credits: balance.credits,
      }))
      const { bookingPlans, locationCreditBalances, ...clientFields } = client
      const visibleLocations = buildClientVisibleLocations({
        bookingLocations: locationsByClientId.get(client.id) || [],
        creditBalances,
        bookingPlans: bookingPlans.map((plan) => ({
          status: plan.status,
          locationId: plan.locationId,
          locationName: plan.location?.name || plan.locationName,
        })),
        sourceLocations: locationCreditBalances.map((balance) => ({
          id: balance.locationId,
          name: balance.location.name,
        })),
      })

      return {
        ...clientFields,
        creditSnapshot: createClientCreditSnapshot(creditSummary),
        credits: creditSummary.total,
        locationScopedCreditsEnabled,
        creditBalances,
        locations: visibleLocations,
        bookingPlans: bookingPlans.map((plan) => ({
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
    const { phone, credits } = body
    // Only plain text is accepted for the name and email, and the email is stored lower-case
    // (members sign in with it, and sign-in matches it without regard to case).
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : ""
    const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : ""
    const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : ""
    if (!email || !firstName || !lastName) {
      return NextResponse.json({ error: "First name, last name and email are required" }, { status: 400 })
    }
    const parsedPhone = typeof phone === "string" ? phone.trim() : null
    const startingCredits = parseStartingCredits(credits)
    if (startingCredits === null) {
      return NextResponse.json({ error: "Enter a valid starting credit amount" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: session.user.studioId },
      select: { id: true, locationScopedCreditsEnabled: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const requestedLocationId =
      typeof body.locationId === "string" ? body.locationId.trim() || null : null
    let location: { id: string; name: string } | null = null
    if (startingCredits > 0 && studio.locationScopedCreditsEnabled) {
      if (!requestedLocationId) {
        return NextResponse.json({ error: "Location is required for starting credits" }, { status: 400 })
      }
      location = await db.location.findFirst({
        where: { id: requestedLocationId, studioId: studio.id, isActive: true },
        select: { id: true, name: true },
      })
      if (!location) {
        return NextResponse.json({ error: "Location not found" }, { status: 404 })
      }
    } else if (startingCredits > 0 && requestedLocationId) {
      return NextResponse.json(
        { error: "Location credits are not enabled for this studio" },
        { status: 400 }
      )
    }

    const suppliedOperationId = body.operationId
    const parsedOperationId = parseManualCreditOperationId(suppliedOperationId)
    if (suppliedOperationId !== undefined && !parsedOperationId) {
      return NextResponse.json({ error: "Invalid manual credit operation id" }, { status: 400 })
    }
    const operationId = parsedOperationId || randomUUID()

    // Check if client already exists at this studio
    const existingClient = await db.client.findFirst({
      where: {
        email: { equals: email, mode: "insensitive" },
        studioId: session.user.studioId
      },
      select: { id: true },
    })

    if (existingClient) {
      return NextResponse.json({ error: "Client with this email already exists" }, { status: 400 })
    }

    // The member is created with NO password. They choose their own with the studio's set-up
    // link or "Forgot password"; a shared starting password would let anyone who knows their
    // email sign in as them (src/lib/retired-default-passwords.ts).
    const result = await runSerializableManualCreditTransaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          email,
          firstName,
          lastName,
          phone: parsedPhone || null,
          credits: 0,
          ...marketingConsentCreateData({
            emailOptIn: body.marketingEmailOptIn,
            smsOptIn: body.marketingSmsOptIn,
            phone: parsedPhone,
            source: "OWNER",
          }),
          studioId: studio.id,
        },
      })

      if (startingCredits > 0) {
        const metadata: Prisma.InputJsonObject = {
          manualCreditOperationId: operationId,
          requestedDelta: startingCredits,
          adjustedByUserId: session.user.id,
          adjustedByRole: session.user.role,
          initialClientCredit: true,
          ...(location ? { locationName: location.name } : {}),
        }
        await incrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: location?.id,
          amount: startingCredits,
          reconcileFastBalanceWithGrants: true,
          ledger: {
            reason: `Initial manual credit allocation: +${startingCredits}${location ? ` ${location.name}` : ""}`,
            source: "studio_initial_manual_credit",
            metadata,
          },
          grant: {
            kind: ClientCreditGrantKind.MANUAL,
            title: location
              ? `Initial ${location.name} credit allocation`
              : "Initial credit allocation",
            metadata,
          },
        })
      }

      const snapshot = createClientCreditSnapshot(
        await getClientCreditSummary(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
        })
      )
      return { ...withoutLoginSecrets(client), ...clientCreditResponseFields(snapshot) }
    })

    return privateJson(result)
  } catch (error) {
    console.error("Failed to create client:", error)
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "Client with this email already exists" }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create client" }, { status: 500 })
  }
}
