import { NextRequest, NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveStoryBackground } from "@/lib/instagram-stories/background-store"
import { parseStoryBackgroundChoice, type StoryBackgroundChoice } from "@/lib/instagram-stories/backgrounds"
import { STORY_CALLS_TO_ACTION, STORY_DESIGNS, STORY_LIMITS } from "@/lib/instagram-stories/logic"
import { renderStoryJpeg } from "@/lib/instagram-stories/render"
import { buildStoryDesignForClasses, loadStoryClasses, loadStoryStudio, type StoryClassRow } from "@/lib/instagram-stories/runner"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

// The live preview on the Auto stories tab: the chosen design drawn for real upcoming classes (or
// made-up ones when the timetable is empty). With classes ticked in the picker it draws exactly
// those; otherwise the picked or next class, plus the classes after it when stories hold several.
// Nothing is saved or posted.

export const runtime = "nodejs"
export const maxDuration = 30

function madeUpClass(now: Date, timeZone: string, index: number): StoryClassRow {
  return {
    id: `preview-${index}`,
    name: ["Reformer Flow", "Mat Pilates", "Reformer Sculpt", "Stretch & Restore"][index % 4],
    // Made-up classes from tomorrow, on the hour.
    startTime: new Date(Math.ceil((now.getTime() + (26 + index * 13) * 3600000) / 3600000) * 3600000),
    capacity: 12,
    booked: 4 + index,
    classTypeId: "preview",
    locationId: "preview",
    timeZone,
    teacherFirstName: ["Alex", "Sam", "Jo", "Chris"][index % 4],
    locationName: null,
  }
}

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
  const perStory = Math.min(STORY_LIMITS.classesPerStory.max, Math.max(1, Math.trunc(Number(search.get("classesPerStory")) || 1)))
  const picked = (search.get("classSessionIds") || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, STORY_LIMITS.classesPerStory.max)

  const studio = await loadStoryStudio(studioId)
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  const now = new Date()
  const classes = await loadStoryClasses(studio, now, picked.length ? STORY_LIMITS.pickHorizonHours : STORY_LIMITS.hoursBefore.max)
  const open = classes.filter((row) => row.booked < row.capacity)

  let rows: StoryClassRow[]
  if (picked.length) {
    rows = open.filter((row) => picked.includes(row.id))
  } else {
    const wanted = search.get("classSessionId")
    const startIndex = Math.max(0, open.findIndex((row) => row.id === wanted))
    rows = open.slice(startIndex, startIndex + perStory)
  }
  if (rows.length === 0) rows = Array.from({ length: picked.length || perStory }, (_, index) => madeUpClass(now, studio.timeZone, index))

  // The background the next story would get ("DEFAULT"), plain, or one photo. The rotation is not moved on.
  let choice: StoryBackgroundChoice = "DEFAULT"
  try {
    choice = parseStoryBackgroundChoice(search.get("background") || undefined)
  } catch {
    choice = "DEFAULT"
  }
  const { background } = await resolveStoryBackground(studioId, choice)
  const jpeg = await renderStoryJpeg(buildStoryDesignForClasses({ studio, settings: { design, callToAction, headline }, classRows: rows, shortCode: "abc234", background }))
  return new NextResponse(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store" } })
}
