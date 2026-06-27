import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { decrementClientCredit, incrementClientCredit } from "@/lib/location-scoped-credits"

function parseCreditDelta(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return null
  const delta = Math.trunc(parsed)
  if (delta === 0 || Math.abs(delta) > 500) return null
  return delta
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { clientId } = await params
    const body = await request.json()
    const locationId = typeof body.locationId === "string" ? body.locationId : null
    const delta = parseCreditDelta(body.delta)

    if (!locationId) {
      return NextResponse.json({ error: "Location is required" }, { status: 400 })
    }

    if (delta === null) {
      return NextResponse.json({ error: "Enter a valid credit amount" }, { status: 400 })
    }

    const [studio, client, location] = await Promise.all([
      db.studio.findUnique({
        where: { id: session.user.studioId },
        select: { id: true, locationScopedCreditsEnabled: true },
      }),
      db.client.findFirst({
        where: { id: clientId, studioId: session.user.studioId },
        select: { id: true, firstName: true, lastName: true },
      }),
      db.location.findFirst({
        where: { id: locationId, studioId: session.user.studioId },
        select: { id: true, name: true },
      }),
    ])

    if (!studio || !client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    if (!location) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }

    if (!studio.locationScopedCreditsEnabled) {
      return NextResponse.json({ error: "Location credits are not enabled for this studio" }, { status: 400 })
    }

    const result = await db.$transaction(async (tx) => {
      if (delta > 0) {
        await incrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: location.id,
          amount: delta,
          ledger: {
            reason: `Manual credit adjustment: +${delta} ${location.name}`,
            source: "studio_manual_credit_adjustment",
            metadata: {
              adjustedByUserId: session.user.id,
              adjustedByRole: session.user.role,
              locationName: location.name,
            },
          },
          grant: {
            kind: ClientCreditGrantKind.MANUAL,
            title: `Manual ${location.name} credit adjustment`,
            metadata: {
              adjustedByUserId: session.user.id,
              adjustedByRole: session.user.role,
              locationName: location.name,
            },
          },
        })
      } else {
        const amountToRemove = Math.abs(delta)
        for (let index = 0; index < amountToRemove; index += 1) {
          const debit = await decrementClientCredit(tx, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: location.id,
            ledger: {
              reason: `Manual credit adjustment: -1 ${location.name}`,
              source: "studio_manual_credit_adjustment",
              metadata: {
                adjustedByUserId: session.user.id,
                adjustedByRole: session.user.role,
                locationName: location.name,
                adjustmentBatchSize: amountToRemove,
              },
            },
          })

          if (!debit.ok) {
            throw new Error(`Not enough ${location.name} credits to remove ${amountToRemove}`)
          }
        }
      }

      const balances = await tx.clientLocationCreditBalance.findMany({
        where: { studioId: studio.id, clientId: client.id },
        select: {
          id: true,
          credits: true,
          location: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        orderBy: [{ credits: "desc" }, { updatedAt: "desc" }],
      })

      return {
        balances,
        totalCredits: balances.reduce((sum, balance) => sum + balance.credits, 0),
      }
    })

    return NextResponse.json(result)
  } catch (error) {
    console.error("Error adjusting client location credits:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to adjust credits" },
      { status: 500 }
    )
  }
}
