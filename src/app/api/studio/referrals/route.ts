import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parseReferralProgramForm, ReferralInputError } from "@/lib/referral-logic"
import {
  endReferralSplitTest,
  loadReferralRewardOverview,
  ReferralExtrasInputError,
  ReferralExtrasPendingError,
  saveReferralRewardOptions,
  startReferralSplitTest,
} from "@/lib/referral-split-test"
import { personalReferralLinksLive, referralSectionEnabled, requireReferralStudioAccess } from "@/lib/referral-studio"
import { parseRewardSetupForm, parseRewardTiersForm, REFERRAL_MAX_FREE_CLASSES } from "@/lib/referral-tiers"
import {
  isMissingReferralTable,
  loadFriendOfferChoices,
  loadFriendPromotionChoices,
  loadOwnerReferralOverview,
  REFERRALS_SCHEMA_PENDING_MESSAGE,
} from "@/lib/referrals"

const NO_STORE = { "Cache-Control": "private, no-store" }

function schemaPending() {
  return NextResponse.json({ error: REFERRALS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409, headers: NO_STORE })
}

function extrasPending(error: ReferralExtrasPendingError) {
  return NextResponse.json({ error: error.message, code: "EXTRAS_SCHEMA_PENDING" }, { status: 409, headers: NO_STORE })
}

/** The owner's view, with the extra reward, the split test and what members read in each version. */
async function loadOverview(studioId: string) {
  const overview = await loadOwnerReferralOverview(studioId)
  const rewards = await loadReferralRewardOverview(studioId, overview.program)
  return { ...overview, offer: rewards.offerA, rewardOptions: rewards }
}

/** The extra reward and Version B from the form (the older form without them leaves them alone). */
function parseRewardOptions(body: Record<string, unknown>) {
  const raw = body.rewardOptions
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const options = raw as Record<string, unknown>
  const freeClasses = Number(options.baseFreeClasses ?? 1)
  if (!Number.isInteger(freeClasses) || freeClasses < 1 || freeClasses > REFERRAL_MAX_FREE_CLASSES) {
    throw new ReferralInputError(`Free classes must be a whole number from 1 to ${REFERRAL_MAX_FREE_CLASSES}.`)
  }
  return {
    baseFreeClasses: body.rewardType === "FREE_CLASS" ? freeClasses : 1,
    tiers: parseRewardTiersForm(options.tiers),
    versionB: options.versionB ? parseRewardSetupForm(options.versionB) : null,
  }
}

// Marketing > Offers > Refer a friend: the programme, the totals, each member and the latest
// friends. ?probe=1 only says whether the section is switched on for this studio; ?probe=live says
// whether refer a friend is on for members (the editors' "Insert personal link" button).
export async function GET(request: NextRequest) {
  try {
    if (request.nextUrl.searchParams.get("probe") === "1") {
      return NextResponse.json({ enabled: await referralSectionEnabled() }, { headers: NO_STORE })
    }
    if (request.nextUrl.searchParams.get("probe") === "live") {
      return NextResponse.json({ live: await personalReferralLinksLive() }, { headers: NO_STORE })
    }
    const access = await requireReferralStudioAccess()
    if ("response" in access) return access.response
    return NextResponse.json(await loadOverview(access.studioId), { headers: NO_STORE })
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
    const [friendPromotions, friendOffers] = await Promise.all([
      loadFriendPromotionChoices(access.studioId),
      loadFriendOfferChoices(access.studioId),
    ])
    const settings = parseReferralProgramForm(body as Record<string, unknown>, {
      friendPromotionIds: friendPromotions.map((promotion) => promotion.id),
      friendOfferIds: friendOffers.map((offer) => offer.id),
    })
    const rewardOptions = parseRewardOptions(body as Record<string, unknown>)
    // The extra reward and Version B first: if they can't be saved yet, nothing is saved.
    if (rewardOptions) await saveReferralRewardOptions(access.studioId, access.userId || null, rewardOptions)
    await db.studioReferralProgram.upsert({
      where: { studioId: access.studioId },
      create: { studioId: access.studioId, updatedById: access.userId || null, ...settings },
      update: { updatedById: access.userId || null, ...settings },
    })
    return NextResponse.json(await loadOverview(access.studioId), { headers: NO_STORE })
  } catch (error) {
    if (error instanceof ReferralInputError || error instanceof ReferralExtrasInputError) return NextResponse.json({ error: error.message }, { status: 400 })
    if (error instanceof ReferralExtrasPendingError) return extrasPending(error)
    if (isMissingReferralTable(error)) return schemaPending()
    console.error("Failed to save refer a friend:", error)
    return NextResponse.json({ error: "The programme could not be saved. Please try again." }, { status: 500 })
  }
}

// The split test: { action: "startSplitTest" } or { action: "endSplitTest", winner: "A" | "B" }.
export async function POST(request: NextRequest) {
  try {
    const access = await requireReferralStudioAccess()
    if ("response" in access) return access.response
    const body = (await request.json().catch(() => null)) as { action?: unknown; winner?: unknown } | null
    if (body?.action === "startSplitTest") {
      await startReferralSplitTest(access.studioId, access.userId || null)
    } else if (body?.action === "endSplitTest" && (body.winner === "A" || body.winner === "B")) {
      await endReferralSplitTest(access.studioId, access.userId || null, body.winner)
    } else {
      return NextResponse.json({ error: "Choose to start the test, or end it with a winner." }, { status: 400 })
    }
    return NextResponse.json(await loadOverview(access.studioId), { headers: NO_STORE })
  } catch (error) {
    if (error instanceof ReferralExtrasInputError) return NextResponse.json({ error: error.message }, { status: 400 })
    if (error instanceof ReferralExtrasPendingError) return extrasPending(error)
    if (isMissingReferralTable(error)) return schemaPending()
    console.error("Failed to change the refer a friend split test:", error)
    return NextResponse.json({ error: "The split test could not be changed. Please try again." }, { status: 500 })
  }
}
