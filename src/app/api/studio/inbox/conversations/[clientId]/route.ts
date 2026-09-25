import { NextResponse } from "next/server"
import { InboxFollowUpSchemaPendingError, loadInboxTeam, saveInboxConversationState } from "@/lib/inbox-follow-up"
import { type InboxFollowUpStatus, parseInboxFollowUpStatus } from "@/lib/inbox-follow-up-logic"
import { authorizeInboxFollowUp } from "@/lib/inbox-follow-up-route"

// PATCH { status?: "open" | "waiting" | "done", assignedToUserId?: string | null }
export async function PATCH(request: Request, { params }: { params: Promise<{ clientId: string }> }) {
  try {
    const { clientId } = await params
    const auth = await authorizeInboxFollowUp(clientId)
    if ("error" in auth) return auth.error

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Send the change to make." }, { status: 400 })
    }

    let status: InboxFollowUpStatus | undefined
    if ("status" in body) {
      const parsed = parseInboxFollowUpStatus(body.status)
      if (!parsed) return NextResponse.json({ error: "Choose Open, Waiting on customer or Done." }, { status: 400 })
      status = parsed
    }

    let assignedToUserId: string | null | undefined
    if ("assignedToUserId" in body) {
      if (body.assignedToUserId === null || body.assignedToUserId === "") {
        assignedToUserId = null
      } else if (typeof body.assignedToUserId === "string") {
        const team = await loadInboxTeam(auth.studioId)
        if (!team.some((member) => member.id === body.assignedToUserId)) {
          return NextResponse.json({ error: "Choose someone from the studio team." }, { status: 400 })
        }
        assignedToUserId = body.assignedToUserId
      } else {
        return NextResponse.json({ error: "Choose someone from the studio team." }, { status: 400 })
      }
    }

    if (status === undefined && assignedToUserId === undefined) {
      return NextResponse.json({ error: "Nothing to change." }, { status: 400 })
    }

    await saveInboxConversationState({
      studioId: auth.studioId,
      clientId: auth.clientId,
      actorUserId: auth.actorUserId,
      status,
      assignedToUserId,
    })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof InboxFollowUpSchemaPendingError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Failed to update inbox conversation:", error)
    return NextResponse.json({ error: "Could not save the change. Please try again." }, { status: 500 })
  }
}
