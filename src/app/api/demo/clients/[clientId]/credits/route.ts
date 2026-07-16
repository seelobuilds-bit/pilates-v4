import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"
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
    const studioId = await getDemoStudioId()
    if (!studioId) {
      return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
    }

    const { clientId } = await params
    const body = await request.json()
    const delta = parseManualCreditDelta(body.delta)
    const creditType = parseManualCreditType(body.creditType)
    const membershipPlanId =
      typeof body.membershipPlanId === "string"
        ? body.membershipPlanId.trim() || null
        : null
    const requestedLocationId =
      typeof body.locationId === "string" ? body.locationId.trim() || null : null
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

    const [studio, client] = await Promise.all([
      db.studio.findUnique({
        where: { id: studioId },
        select: { id: true, locationScopedCreditsEnabled: true },
      }),
      db.client.findFirst({
        where: { id: clientId, studioId },
        select: { id: true },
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
        where: { id: requestedLocationId, studioId },
        select: { id: true, name: true },
      })
      if (!location) {
        return NextResponse.json({ error: "Location not found" }, { status: 404 })
      }
    } else if (requestedLocationId) {
      return NextResponse.json(
        { error: "Location credits are not enabled for this studio" },
        { status: 400 }
      )
    }

    const suppliedOperationId = body.operationId
    const operationId = parseManualCreditOperationId(suppliedOperationId)
    if (suppliedOperationId !== undefined && !operationId) {
      return NextResponse.json({ error: "Invalid manual credit operation id" }, { status: 400 })
    }

    const creditSummary = await runSerializableManualCreditTransaction((tx) =>
      applyManualCreditAdjustment(tx, {
        studio,
        clientId: client.id,
        delta,
        operationId: operationId || randomUUID(),
        source: "studio_manual_credit_adjustment",
        actor: { userId: "demo-owner", role: "OWNER" },
        location,
        creditType,
        membershipPlanId,
      })
    )

    return NextResponse.json({
      balances: creditSummary.balances.map((balance) => ({
        id: `credit-balance-${balance.locationId}`,
        credits: balance.credits,
        location: { id: balance.locationId, name: balance.locationName },
      })),
      totalCredits: creditSummary.total,
    })
  } catch (error) {
    console.error("Error adjusting demo client credits:", error)
    if (error instanceof ManualCreditAdjustmentError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to adjust credits" },
      { status: 500 }
    )
  }
}
