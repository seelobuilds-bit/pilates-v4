import { NextRequest, NextResponse } from "next/server"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  applyManualCreditAdjustment,
  ManualCreditAdjustmentError,
  parseManualCreditDelta,
  parseManualCreditOperationId,
  parseManualCreditType,
  runSerializableManualCreditTransaction,
} from "@/lib/manual-credit-adjustment"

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
    const delta = parseManualCreditDelta(body.delta)
    const creditType = parseManualCreditType(body.creditType)
    const membershipPlanId =
      typeof body.membershipPlanId === "string"
        ? body.membershipPlanId.trim() || null
        : null

    if (delta === null) {
      return NextResponse.json({ error: "Enter a valid credit amount" }, { status: 400 })
    }
    if (!creditType) {
      return NextResponse.json({ error: "Invalid credit type" }, { status: 400 })
    }
    if (
      body.membershipPlanId !== undefined &&
      body.membershipPlanId !== null &&
      typeof body.membershipPlanId !== "string"
    ) {
      return NextResponse.json({ error: "Invalid membership" }, { status: 400 })
    }
    if (creditType === "MEMBERSHIP" && delta < 0) {
      return NextResponse.json({ error: "Membership credits can only be added" }, { status: 400 })
    }
    if (creditType === "MEMBERSHIP" && !membershipPlanId) {
      return NextResponse.json({ error: "Choose a membership" }, { status: 400 })
    }
    if (creditType === "GENERAL" && membershipPlanId) {
      return NextResponse.json(
        { error: "A membership can only be selected for membership credits" },
        { status: 400 }
      )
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

    const suppliedOperationId = body.operationId
    const parsedOperationId = parseManualCreditOperationId(suppliedOperationId)
    if (suppliedOperationId !== undefined && !parsedOperationId) {
      return NextResponse.json({ error: "Invalid manual credit operation id" }, { status: 400 })
    }

    const creditSummary = await runSerializableManualCreditTransaction((tx) =>
      applyManualCreditAdjustment(tx, {
        studio,
        clientId: client.id,
        delta,
        operationId: parsedOperationId || randomUUID(),
        source: "studio_manual_credit_adjustment",
        actor: {
          userId: session.user.id,
          role: session.user.role,
        },
        location,
        creditType,
        membershipPlanId,
      })
    )
    const result = {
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

    return NextResponse.json(result)
  } catch (error) {
    console.error("Error adjusting client credits:", error)
    if (error instanceof ManualCreditAdjustmentError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    return NextResponse.json(
      { error: friendlyErrorMessage(error, "The credits couldn't be changed. Nothing was saved. Please try again.") },
      { status: 500 }
    )
  }
}
