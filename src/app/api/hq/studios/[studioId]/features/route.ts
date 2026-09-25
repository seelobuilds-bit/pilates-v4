import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { STUDIO_FEATURE_AREAS, STUDIO_FEATURES } from "@/lib/studio-features/registry"
import { loadStudioFeatureSettings, saveStudioFeatureSettings } from "@/lib/studio-features/store"
import { StudioFeatureInputError, parseStudioFeatureChanges } from "@/lib/studio-features/values"

const noStore = { "Cache-Control": "private, no-store" }

function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin")
  return (!origin || origin === request.nextUrl.origin) && request.headers.get("sec-fetch-site") !== "cross-site"
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { studioId } = await params
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { id: true, name: true } })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

  const settings = await loadStudioFeatureSettings(studio.id)
  return NextResponse.json({ studio, areas: STUDIO_FEATURE_AREAS, features: STUDIO_FEATURES, ...settings }, { headers: noStore })
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { studioId } = await params
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { id: true } })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

  try {
    const body = await request.json().catch(() => null)
    const changes = parseStudioFeatureChanges(body && typeof body === "object" ? (body as { values?: unknown }).values : undefined)
    await saveStudioFeatureSettings(studio.id, changes, session.user.id)
    return NextResponse.json(await loadStudioFeatureSettings(studio.id), { headers: noStore })
  } catch (error) {
    if (error instanceof StudioFeatureInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Failed to save studio features:", error)
    return NextResponse.json({ error: "Could not save these settings." }, { status: 500 })
  }
}
