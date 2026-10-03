import { NextRequest, NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveStoryTransportMode, subscribeAccountToMessages } from "@/lib/instagram-stories/graph"
import { StoryInputError, parseStoryRulesInput, parseStorySettingsInput } from "@/lib/instagram-stories/logic"
import { loadStoryOverview } from "@/lib/instagram-stories/overview"
import { loadStudioInstagramAccount, markStoryRepliesReady, saveStorySetup } from "@/lib/instagram-stories/store"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

// Marketing > Social > Auto stories: the owner's rules and settings, and the log of posted stories.

const noStore = { "Cache-Control": "private, no-store" }

async function ownerStudio() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  const studioId = session.user.studioId
  const gated = (await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")) || (await requireSocialFeatureGate(studioId))
  if (gated) return { error: gated }
  return { studioId, userId: session.user.id }
}

export async function GET() {
  const owner = await ownerStudio()
  if ("error" in owner) return owner.error
  return NextResponse.json(await loadStoryOverview(owner.studioId), { headers: noStore })
}

export async function PUT(request: NextRequest) {
  const origin = request.headers.get("origin")
  if ((origin && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  }
  const owner = await ownerStudio()
  if ("error" in owner) return owner.error

  const body = (await request.json().catch(() => null)) as { settings?: unknown; rules?: unknown } | null
  try {
    const settings = parseStorySettingsInput(body?.settings)
    const rules = parseStoryRulesInput(body?.rules)
    await saveStorySetup({ studioId: owner.studioId, userId: owner.userId, settings, rules })

    // "Reply to book" needs Instagram to send the studio's replies to CURRENT; turn that on now.
    if (settings.isActive && settings.callToAction === "REPLY" && resolveStoryTransportMode() === "live") {
      const { account } = await loadStudioInstagramAccount(owner.studioId)
      if (account) {
        const subscribed = await subscribeAccountToMessages(account.accessToken)
        if (subscribed.ok) await markStoryRepliesReady(owner.studioId, new Date())
      }
    }
  } catch (error) {
    if (error instanceof StoryInputError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("Failed to save auto stories:", error)
    return NextResponse.json({ error: "Could not save auto stories." }, { status: 500 })
  }
  return NextResponse.json(await loadStoryOverview(owner.studioId), { headers: noStore })
}
