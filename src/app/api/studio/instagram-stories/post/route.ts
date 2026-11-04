import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { parseStoryBackgroundChoice } from "@/lib/instagram-stories/backgrounds"
import { StoryInputError, parseStoryPickInput } from "@/lib/instagram-stories/logic"
import { loadStoryOverview } from "@/lib/instagram-stories/overview"
import { AUTO_STORIES_SWITCH, postOwnerStory } from "@/lib/instagram-stories/runner"
import { isMissingStorySchema } from "@/lib/instagram-stories/store"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import { getStudioFeatures } from "@/lib/studio-features/store"

// "Post story" on Marketing > Social > Auto stories: the classes the owner ticked go into one story
// on the studio's Instagram now (a test copy is logged instead anywhere but the live site).

export const runtime = "nodejs"
export const maxDuration = 60

const noStore = { "Cache-Control": "private, no-store" }

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin")
  if ((origin && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  }
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const studioId = session.user.studioId
  const gated = (await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")) || (await requireSocialFeatureGate(studioId))
  if (gated) return gated
  if ((await getStudioFeatures(studioId))[AUTO_STORIES_SWITCH] !== true) {
    return NextResponse.json({ error: "Auto stories aren't switched on for your studio yet. Ask CURRENT to switch the feature on." }, { status: 409 })
  }

  const body = await request.json().catch(() => null)
  try {
    const { classSessionIds } = parseStoryPickInput(body)
    // "DEFAULT" (the studio's usual background), "PLAIN", or one of the studio's photo ids.
    const background = parseStoryBackgroundChoice(body && typeof body === "object" ? (body as Record<string, unknown>).background : undefined)
    const owner = await db.user.findUnique({ where: { id: session.user.id }, select: { firstName: true } })
    const result = await postOwnerStory({
      studioId,
      userId: session.user.id,
      ownerName: owner?.firstName ?? null,
      classSessionIds,
      background,
      // Leave room in the minute for the reply; the every-ten-minutes job finishes anything slower.
      deadline: Date.now() + 40_000,
    })
    return NextResponse.json({ result, overview: await loadStoryOverview(studioId) }, { headers: noStore })
  } catch (error) {
    if (error instanceof StoryInputError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (isMissingStorySchema(error)) {
      return NextResponse.json({ error: "The database update for stories with several classes has not been applied yet." }, { status: 409 })
    }
    console.error("Failed to post an owner story:", error)
    return NextResponse.json({ error: "Could not post the story." }, { status: 500 })
  }
}
