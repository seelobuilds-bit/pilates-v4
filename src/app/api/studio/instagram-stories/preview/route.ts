import { NextRequest, NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { STORY_CALLS_TO_ACTION, STORY_DESIGNS, STORY_LIMITS } from "@/lib/instagram-stories/logic"
import { renderStoryJpeg } from "@/lib/instagram-stories/render"
import { buildStoryDesignForClass, loadStoryClasses, loadStoryStudio, type StoryClassRow } from "@/lib/instagram-stories/runner"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

// The live preview on the Auto stories tab: the chosen design drawn for a real upcoming class
// (or a made-up one when the timetable is empty). Nothing is saved or posted.

export const runtime = "nodejs"
export const maxDuration = 30

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const studioId = session.user.studioId
  const gated = (await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")) || (await requireSocialFeatureGate(studioId))
  if (gated) return gated

  const search = request.nextUrl.searchParams
  const design = STORY_DESIGNS.find((value) => value === search.get("design")) || "BRAND"
  const callToAction = STORY_CALLS_TO_ACTION.find((value) => value === search.get("cta")) || "REPLY"
  const headline = (search.get("headline") || "").replace(/\s+/g, " ").trim().slice(0, STORY_LIMITS.headlineLength) || "Spaces available"

  const studio = await loadStoryStudio(studioId)
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  const now = new Date()
  const classes = await loadStoryClasses(studio, now, STORY_LIMITS.hoursBefore.max)
  const wanted = search.get("classSessionId")
  const open = classes.filter((row) => row.booked < row.capacity)
  const classRow: StoryClassRow =
    open.find((row) => row.id === wanted) ||
    open[0] || {
      id: "preview",
      name: "Reformer Flow",
      // A made-up class tomorrow, on the hour.
      startTime: new Date(Math.ceil((now.getTime() + 26 * 3600000) / 3600000) * 3600000),
      capacity: 12,
      booked: 4,
      classTypeId: "preview",
      locationId: "preview",
      timeZone: studio.timeZone,
      teacherFirstName: "Alex",
      locationName: null,
    }

  const jpeg = await renderStoryJpeg(buildStoryDesignForClass({ studio, settings: { design, callToAction, headline }, classRow, shortCode: "abc234" }))
  return new NextResponse(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store" } })
}
