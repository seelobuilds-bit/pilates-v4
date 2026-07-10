import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"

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
    const studioId = await getDemoStudioId()
    if (!studioId) {
      return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
    }

    const { clientId } = await params
    const body = await request.json()
    const delta = parseCreditDelta(body.delta)
    if (delta === null) {
      return NextResponse.json({ error: "Enter a valid credit amount" }, { status: 400 })
    }

    const totalCredits = await db.$transaction(async (tx) => {
      const client = await tx.client.findFirst({
        where: { id: clientId, studioId },
        select: { id: true, credits: true },
      })
      if (!client) return null

      const updated = await tx.client.update({
        where: { id: client.id },
        data: { credits: Math.max(0, client.credits + delta) },
        select: { credits: true },
      })
      return updated.credits
    })

    if (totalCredits === null) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    return NextResponse.json({ balances: [], totalCredits })
  } catch (error) {
    console.error("Error adjusting demo client credits:", error)
    return NextResponse.json({ error: "Failed to adjust credits" }, { status: 500 })
  }
}
