import { NextRequest, NextResponse } from "next/server"
import {
  isMissingAnnouncementTable,
  loadAnnouncementReach,
  loadRecentAnnouncements,
  sendStudioAnnouncement,
} from "@/lib/announcements"
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  ANNOUNCEMENTS_PER_DAY,
  ANNOUNCEMENTS_SCHEMA_PENDING_MESSAGE,
  AnnouncementInputError,
  parseAnnouncementForm,
} from "@/lib/announcements-logic"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

// Marketing > App notifications: the studio owner sends a short announcement to the phones of
// members who have the studio's app. Owners only.

export const dynamic = "force-dynamic"
// A send talks to Apple and Expo for every phone; give it room.
export const maxDuration = 60

const NO_STORE = { "Cache-Control": "private, no-store" }

async function requireOwner() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE }) }
  }
  const disabled = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
  if (disabled) return { response: disabled }
  return { studioId: session.user.studioId as string, userId: (session.user.id as string | undefined) ?? null }
}

function schemaPending() {
  return NextResponse.json({ error: ANNOUNCEMENTS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409, headers: NO_STORE })
}

export async function GET() {
  try {
    const access = await requireOwner()
    if ("response" in access) return access.response
    const [reach, announcements] = await Promise.all([loadAnnouncementReach(access.studioId), loadRecentAnnouncements(access.studioId)])
    return NextResponse.json(
      { reach, announcements, limits: { title: ANNOUNCEMENT_TITLE_MAX, body: ANNOUNCEMENT_BODY_MAX, perDay: ANNOUNCEMENTS_PER_DAY } },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (isMissingAnnouncementTable(error)) return schemaPending()
    console.error("Failed to load app notifications:", error)
    return NextResponse.json({ error: "App notifications could not be loaded. Please try again." }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireOwner()
    if ("response" in access) return access.response
    const form = parseAnnouncementForm(await request.json().catch(() => null))
    const reach = await loadAnnouncementReach(access.studioId)
    if (reach.phones === 0) {
      return NextResponse.json(
        { error: "No member has the app with notifications switched on yet, so there is nobody to send this to." },
        { status: 409, headers: NO_STORE }
      )
    }
    const result = await sendStudioAnnouncement({ studioId: access.studioId, userId: access.userId, ...form })
    if ("blocked" in result) return NextResponse.json({ error: result.blocked }, { status: 429, headers: NO_STORE })
    // It has gone out by now: a problem re-reading the list must not look like a failed send.
    const announcements = await loadRecentAnnouncements(access.studioId).catch(() => null)
    return NextResponse.json({ ...result, announcements }, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof AnnouncementInputError) return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE })
    if (isMissingAnnouncementTable(error)) return schemaPending()
    console.error("Failed to send app notification:", error)
    return NextResponse.json({ error: "The announcement could not be sent. Please try again." }, { status: 500, headers: NO_STORE })
  }
}
