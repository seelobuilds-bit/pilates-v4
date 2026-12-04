import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { buildClientNoteAuthor } from "@/lib/client-notes"
import type { MembershipActionActor } from "@/lib/membership-audit-notes"
import { loadMembershipPriceOverview, moveMembersToCurrentPrice } from "@/lib/membership-price-moves"
import { validMembershipMovePrice } from "@/lib/membership-price-move-rules"

export const dynamic = "force-dynamic"

// Products page: who is already on a membership and still pays more than today's price,
// and the owner's button that moves them down to it (from their next renewal).

async function requireOwner() {
  const session = await getSession()
  const studioId = session?.user?.studioId
  if (!session || !studioId || !session.user.id || session.user.role !== "OWNER") return null
  return { session, studioId }
}

function cleanId(value: unknown) {
  return typeof value === "string" && value.trim() && value.length <= 200 ? value.trim() : null
}

export async function GET(request: NextRequest) {
  const owner = await requireOwner()
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const offerId = cleanId(request.nextUrl.searchParams.get("offerId"))
  if (!offerId) return NextResponse.json({ error: "Membership is required" }, { status: 400 })
  const overview = await loadMembershipPriceOverview({ studioId: owner.studioId, offerId })
  if (!overview) return NextResponse.json({ error: "Membership not found" }, { status: 404 })
  return NextResponse.json(overview, { headers: { "Cache-Control": "no-store" } })
}

export async function POST(request: NextRequest) {
  const owner = await requireOwner()
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const offerId = cleanId(body?.offerId)
  const locationId = cleanId(body?.locationId)
  const expectedPrice = body?.expectedPrice
  if (!offerId || !locationId || !validMembershipMovePrice(expectedPrice)) {
    return NextResponse.json({ error: "Membership, location and price are required" }, { status: 400 })
  }
  const author = buildClientNoteAuthor(owner.session)
  const actor: MembershipActionActor = { kind: "staff", userId: author.userId, name: author.name, role: author.role }
  const outcome = await moveMembersToCurrentPrice({
    studioId: owner.studioId,
    offerId,
    locationId,
    expectedPrice,
    actor,
  })
  if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json(outcome.result, { headers: { "Cache-Control": "no-store" } })
}
