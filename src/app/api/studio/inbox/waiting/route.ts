import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { isInboxFollowUpEnabled } from "@/lib/inbox-follow-up"
import { isInboxWaitingBoardEnabled, loadInboxWaitingBoard } from "@/lib/inbox-waiting-board"
import { parseInboxWaitingCursor, parseInboxWaitingTag } from "@/lib/inbox-waiting-board-logic"
import { getSession } from "@/lib/session"

// GET ?tag=over_a_day&location=<id>&cursor=25
// The "Waiting for a reply" board at the top of the studio inbox. Owner only, like the inbox.
export async function GET(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "inboxEnabled", "Inbox")
    if (disabledResponse) return disabledResponse

    const [followUpOn, boardOn] = await Promise.all([isInboxFollowUpEnabled(studioId), isInboxWaitingBoardEnabled(studioId)])
    if (!followUpOn || !boardOn) {
      return NextResponse.json({ enabled: false })
    }

    const { searchParams } = new URL(request.url)
    const tag = parseInboxWaitingTag(searchParams.get("tag"))
    const requestedLocation = searchParams.get("location")
    let locationId: string | null = null
    if (requestedLocation) {
      const location = await db.location.findFirst({ where: { id: requestedLocation, studioId }, select: { id: true } })
      locationId = location?.id ?? null
    }

    const board = await loadInboxWaitingBoard({
      studioId,
      viewerUserId: session.user.id ?? null,
      tag,
      locationId,
      cursor: parseInboxWaitingCursor(searchParams.get("cursor")),
    })
    return NextResponse.json({ enabled: true, tag, locationId, ...board })
  } catch (error) {
    console.error("Error loading the inbox waiting board:", error)
    return NextResponse.json({ error: "Could not load who is waiting for a reply." }, { status: 500 })
  }
}
