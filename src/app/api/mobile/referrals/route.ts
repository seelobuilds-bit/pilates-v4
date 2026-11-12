import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { isMobileViewAsSession } from "@/lib/mobile-view-as"
import { MOBILE_REFERRALS_NOT_LIVE, toMobileReferralResponse } from "@/lib/mobile-referrals"
import { privateJson } from "@/lib/private-api-response"
import { getOrCreateReferralLink, isMissingReferralTable, loadLiveReferralProgram, loadMemberReferralSummary } from "@/lib/referrals"
import { recordReferralVersionUse } from "@/lib/referral-split-test"

// Refer a friend in the members' apps: the member's own link, what they earn, friends who joined
// and their reward codes, as ready-to-show text. The studio always comes from the app login.
// Only a member's own login gets a link; teachers, owners and "View as" sessions get { live: false },
// like the website, which only shows the box to signed-in members.

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") return privateJson({ error: "Missing bearer token" }, { status: 401 })
      if (auth.reason === "invalid_token") return privateJson({ error: "Invalid token" }, { status: 401 })
      return privateJson({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.actorType !== "CLIENT" || decoded.role !== "CLIENT" || isMobileViewAsSession(decoded)) {
      return privateJson(MOBILE_REFERRALS_NOT_LIVE)
    }

    const studio = auth.studio
    const client = await db.client.findFirst({
      where: { id: decoded.clientId || decoded.sub, studioId: studio.id, isActive: true },
      select: { id: true, firstName: true },
    })
    if (!client) return privateJson({ error: "Client not found" }, { status: 401 })

    // Not live: nothing is made.
    if (!(await loadLiveReferralProgram(studio.id))) return privateJson(MOBILE_REFERRALS_NOT_LIVE)

    // Same as the website's "Get my link": made the first time, then the same link every time.
    const link = await getOrCreateReferralLink(studio.id, client)
    // While a split test runs, the member's version is written on their link (never throws).
    await recordReferralVersionUse({ studioId: studio.id, link })

    const summary = await loadMemberReferralSummary({ id: studio.id, timezone: studio.timezone ?? null }, client.id)
    return privateJson(toMobileReferralResponse(summary, studio.name))
  } catch (error) {
    if (isMissingReferralTable(error)) return privateJson(MOBILE_REFERRALS_NOT_LIVE)
    console.error("Failed to load app refer a friend:", error)
    return privateJson({ error: "Refer a friend could not be loaded." }, { status: 500 })
  }
}
