import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parseReferralProgramForm, ReferralInputError } from "@/lib/referral-logic"
import { referralSectionEnabled, requireReferralStudioAccess } from "@/lib/referral-studio"
import { isMissingReferralTable, loadFriendPromotionChoices, loadOwnerReferralOverview, REFERRALS_SCHEMA_PENDING_MESSAGE } from "@/lib/referrals"

const NO_STORE = { "Cache-Control": "private, no-store" }

function schemaPending() {
  return NextResponse.json({ error: REFERRALS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409, headers: NO_STORE })
}

// Marketing > Offers > Refer a friend: the programme, the totals, each member and the latest
// friends. ?probe=1 only says whether the section is switched on for this studio.
export async function GET(request: NextRequest) {
  try {
    if (request.nextUrl.searchParams.get("probe") === "1") {
      return NextResponse.json({ enabled: await referralSectionEnabled() }, { headers: NO_STORE })
    }
    const access = await requireReferralStudioAccess()
    if ("response" in access) return access.response
    return NextResponse.json(await loadOwnerReferralOverview(access.studioId), { headers: NO_STORE })
  } catch (error) {
    if (isMissingReferralTable(error)) return schemaPending()
    console.error("Failed to load refer a friend:", error)
    return NextResponse.json({ error: "Refer a friend could not be loaded. Please try again." }, { status: 500 })
  }
}

// Save the studio's programme. Changes apply to rewards given from now on.
export async function PUT(request: NextRequest) {
  try {
    const access = await requireReferralStudioAccess()
    if ("response" in access) return access.response
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Send the programme settings." }, { status: 400 })
    }
    const friendPromotions = await loadFriendPromotionChoices(access.studioId)
    const settings = parseReferralProgramForm(body as Record<string, unknown>, {
      friendPromotionIds: friendPromotions.map((promotion) => promotion.id),
    })
    await db.studioReferralProgram.upsert({
      where: { studioId: access.studioId },
      create: { studioId: access.studioId, updatedById: access.userId || null, ...settings },
      update: { updatedById: access.userId || null, ...settings },
    })
    return NextResponse.json(await loadOwnerReferralOverview(access.studioId), { headers: NO_STORE })
  } catch (error) {
    if (error instanceof ReferralInputError) return NextResponse.json({ error: error.message }, { status: 400 })
    if (isMissingReferralTable(error)) return schemaPending()
    console.error("Failed to save refer a friend:", error)
    return NextResponse.json({ error: "The programme could not be saved. Please try again." }, { status: 500 })
  }
}
