import { NextRequest, NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import {
  addStoryBackgroundPhoto,
  loadStoryBackgroundSetup,
  removeStoryBackgroundPhoto,
  saveStoryBackgroundSettings,
} from "@/lib/instagram-stories/background-store"
import { STORY_BACKGROUND_LIMITS, parseStoryBackgroundSettingsInput } from "@/lib/instagram-stories/backgrounds"
import { StoryInputError } from "@/lib/instagram-stories/logic"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

// Marketing > Social > Auto stories > Background: the studio's story photos (up to six), which one
// the rules use, whether they take turns, and a dark or light wash over the photo.

export const runtime = "nodejs"
export const maxDuration = 30

const noStore = { "Cache-Control": "private, no-store" }

async function ownerStudio() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  const studioId = session.user.studioId
  const gated = (await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")) || (await requireSocialFeatureGate(studioId))
  if (gated) return { error: gated }
  return { studioId, userId: session.user.id }
}

function crossSite(request: NextRequest) {
  const origin = request.headers.get("origin")
  return (origin && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site"
}

async function respond(studioId: string) {
  const setup = await loadStoryBackgroundSetup(studioId)
  return NextResponse.json({ ...setup, rotationCursor: undefined, limits: STORY_BACKGROUND_LIMITS }, { headers: noStore })
}

function failure(error: unknown, action: string) {
  if (error instanceof StoryInputError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error(`Failed to ${action} story background:`, error)
  return NextResponse.json({ error: `Could not ${action} the story background.` }, { status: 500 })
}

export async function GET() {
  const owner = await ownerStudio()
  if ("error" in owner) return owner.error
  return respond(owner.studioId)
}

/** Adds one photo (multipart, field "file"). The browser shrinks it first. */
export async function POST(request: NextRequest) {
  if (crossSite(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  const owner = await ownerStudio()
  if ("error" in owner) return owner.error
  const declared = Number(request.headers.get("content-length") || 0)
  if (declared > STORY_BACKGROUND_LIMITS.maxUploadBytes + 64 * 1024) {
    return NextResponse.json({ error: "That photo is too big. Try a smaller one (under 4 MB)." }, { status: 413 })
  }
  try {
    const form = await request.formData().catch(() => null)
    const file = form?.get("file")
    if (!file || typeof file === "string") throw new StoryInputError("Choose a photo to add.")
    await addStoryBackgroundPhoto({ studioId: owner.studioId, userId: owner.userId, file })
  } catch (error) {
    return failure(error, "add")
  }
  return respond(owner.studioId)
}

/** Saves the background settings: { mode, defaultPhotoId, rotate, overlay }. */
export async function PUT(request: NextRequest) {
  if (crossSite(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  const owner = await ownerStudio()
  if ("error" in owner) return owner.error
  const body = (await request.json().catch(() => null)) as { settings?: unknown } | null
  try {
    const setup = await loadStoryBackgroundSetup(owner.studioId)
    if (!setup.ready) throw new StoryInputError("The database update for story photos has not been applied yet, so this can't be saved.", 409)
    const settings = parseStoryBackgroundSettingsInput(body?.settings, setup.photos.map((photo) => photo.id))
    await saveStoryBackgroundSettings(owner.studioId, owner.userId, settings)
  } catch (error) {
    return failure(error, "save")
  }
  return respond(owner.studioId)
}

/** Removes one photo: ?photoId=... */
export async function DELETE(request: NextRequest) {
  if (crossSite(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  const owner = await ownerStudio()
  if ("error" in owner) return owner.error
  const photoId = request.nextUrl.searchParams.get("photoId") || ""
  try {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(photoId)) throw new StoryInputError("Choose a photo to remove.")
    await removeStoryBackgroundPhoto(owner.studioId, photoId)
  } catch (error) {
    return failure(error, "remove")
  }
  return respond(owner.studioId)
}
