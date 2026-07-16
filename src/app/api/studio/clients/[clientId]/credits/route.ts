import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  decrementClientCredit,
  getClientCreditBalance,
  getClientCreditSummary,
  incrementClientCredit,
} from "@/lib/location-scoped-credits"

function parseCreditDelta(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return null
  const delta = Math.trunc(parsed)
  if (delta === 0 || Math.abs(delta) > 500) return null
  return delta
}

async function runSerializableCreditAdjustment<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>
) {
  const maxAttempts = 3

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await db.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      })
    } catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034"
      if (!retryable || attempt === maxAttempts) throw error
    }
  }

  throw new Error("Failed to serialize credit adjustment")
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
    const requestedLocationId = typeof body.locationId === "string" ? body.locationId.trim() || null : null
    const delta = parseCreditDelta(body.delta)

    if (delta === null) {
      return NextResponse.json({ error: "Enter a valid credit amount" }, { status: 400 })
    }

    const [studio, client] = await Promise.all([
      db.studio.findUnique({
        where: { id: session.user.studioId },
        select: { id: true, locationScopedCreditsEnabled: true },
      }),
      db.client.findFirst({
        where: { id: clientId, studioId: session.user.studioId },
        select: { id: true, firstName: true, lastName: true },
      }),
    ])

    if (!studio || !client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    let location: { id: string; name: string } | null = null
    if (studio.locationScopedCreditsEnabled) {
      if (!requestedLocationId) {
        return NextResponse.json({ error: "Location is required" }, { status: 400 })
      }

      location = await db.location.findFirst({
        where: { id: requestedLocationId, studioId: session.user.studioId },
        select: { id: true, name: true },
      })
      if (!location) {
        return NextResponse.json({ error: "Location not found" }, { status: 404 })
      }
    } else if (requestedLocationId) {
      return NextResponse.json({ error: "Location credits are not enabled for this studio" }, { status: 400 })
    }

    const adjustCredits = async (tx: Prisma.TransactionClient) => {
      const metadata = {
        adjustedByUserId: session.user.id,
        adjustedByRole: session.user.role,
        ...(location ? { locationName: location.name } : {}),
      }

      // A serializable transaction protects the one-time transition from the legacy
      // raw balance to grant-backed credits. Existing grant history is never rebuilt
      // from the raw cache because that could revive expired credits.
      if (!studio.locationScopedCreditsEnabled) {
        const grantHistory = await tx.clientCreditGrant.count({
          where: { studioId: studio.id, clientId: client.id },
        })

        if (grantHistory === 0) {
          const legacyClient = await tx.client.findUniqueOrThrow({
            where: { id: client.id },
            select: { credits: true },
          })
          const legacyCredits = Math.max(0, legacyClient.credits)

          if (legacyCredits > 0) {
            await tx.client.update({
              where: { id: client.id },
              data: { credits: 0 },
            })
            await incrementClientCredit(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              amount: legacyCredits,
              reconcileFastBalanceWithGrants: true,
              ledger: {
                reason: `Legacy credit balance converted: +${legacyCredits}`,
                source: "studio_manual_credit_migration",
                metadata: {
                  ...metadata,
                  migratedLegacyCredits: legacyCredits,
                },
              },
              grant: {
                kind: ClientCreditGrantKind.LEGACY,
                title: "Legacy credit balance",
                metadata: {
                  ...metadata,
                  migratedLegacyCredits: legacyCredits,
                },
              },
            })
          }
        }
      } else if (location) {
        const grantHistory = await tx.clientCreditGrant.count({
          where: {
            studioId: studio.id,
            clientId: client.id,
            locationId: location.id,
          },
        })

        if (grantHistory === 0) {
          const legacyBalance = await tx.clientLocationCreditBalance.findUnique({
            where: {
              clientId_locationId: {
                clientId: client.id,
                locationId: location.id,
              },
            },
            select: { credits: true },
          })
          const legacyCredits = Math.max(0, legacyBalance?.credits || 0)

          if (legacyCredits > 0) {
            await incrementClientCredit(tx, {
              studio,
              studioId: studio.id,
              clientId: client.id,
              locationId: location.id,
              amount: legacyCredits,
              reconcileFastBalanceWithGrants: true,
              ledger: {
                reason: `Legacy ${location.name} credit balance converted: +${legacyCredits}`,
                source: "studio_manual_credit_migration",
                metadata: {
                  ...metadata,
                  migratedLegacyCredits: legacyCredits,
                },
              },
              grant: {
                kind: ClientCreditGrantKind.LEGACY,
                title: `Legacy ${location.name} credit balance`,
                metadata: {
                  ...metadata,
                  migratedLegacyCredits: legacyCredits,
                },
              },
            })
          }
        }
      }

      const locationSuffix = location ? ` ${location.name}` : ""
      if (delta > 0) {
        await incrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
          locationId: location?.id,
          amount: delta,
          reconcileFastBalanceWithGrants: true,
          ledger: {
            reason: `Manual credit adjustment: +${delta}${locationSuffix}`,
            source: "studio_manual_credit_adjustment",
            metadata,
          },
          grant: {
            kind: ClientCreditGrantKind.MANUAL,
            title: location ? `Manual ${location.name} credit adjustment` : "Manual credit adjustment",
            metadata,
          },
        })
      } else {
        const amountToRemove = Math.abs(delta)
        for (let index = 0; index < amountToRemove; index += 1) {
          const debit = await decrementClientCredit(tx, {
            studio,
            studioId: studio.id,
            clientId: client.id,
            locationId: location?.id,
            reconcileFastBalanceWithGrants: true,
            ledger: {
              reason: `Manual credit adjustment: -1${locationSuffix}`,
              source: "studio_manual_credit_adjustment",
              metadata: {
                ...metadata,
                adjustmentBatchSize: amountToRemove,
              },
            },
          })

          if (!debit.ok) {
            throw new Error(
              location
                ? `Not enough ${location.name} credits to remove ${amountToRemove}`
                : `Not enough credits to remove ${amountToRemove}`
            )
          }
        }
      }

      if (!studio.locationScopedCreditsEnabled) {
        const totalCredits = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: client.id,
        })
        // Keep legacy readers aligned with the same active-grant total used by
        // booking. Because this transaction is serializable and the credit helper
        // has already updated the row, a concurrent purchase cannot be overwritten.
        await tx.client.update({
          where: { id: client.id },
          data: { credits: totalCredits },
        })
        return { balances: [], totalCredits }
      }

      const creditSummary = await getClientCreditSummary(tx, {
        studio,
        studioId: studio.id,
        clientId: client.id,
      })

      return {
        balances: creditSummary.balances.map((balance) => ({
          id: `credit-balance-${balance.locationId}`,
          credits: balance.credits,
          location: {
            id: balance.locationId,
            name: balance.locationName,
          },
        })),
        totalCredits: creditSummary.total,
      }
    }

    // The first adjustment can convert a legacy raw balance into grant-backed
    // authority. Serializable retry prevents two simultaneous adjustments from
    // materializing that same legacy balance twice.
    const result = await runSerializableCreditAdjustment(adjustCredits)

    return NextResponse.json(result)
  } catch (error) {
    console.error("Error adjusting client credits:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to adjust credits" },
      { status: 500 }
    )
  }
}
