import { NextResponse } from "next/server"
import { InboxFollowUpSchemaPendingError, addInboxOutsideReplyNote } from "@/lib/inbox-follow-up"
import { INBOX_OUTSIDE_REPLY_NOTE_MAX_LENGTH, parseInboxOutsideReplyMethod } from "@/lib/inbox-follow-up-logic"
import { authorizeInboxFollowUp } from "@/lib/inbox-follow-up-route"

// POST { method: "phone" | "email" | "in_person" | "social" | "other", body?: string }
// Records a reply the studio sent outside CURRENT. It counts as a reply in the inbox.
export async function POST(request: Request, { params }: { params: Promise<{ clientId: string }> }) {
  try {
    const { clientId } = await params
    const auth = await authorizeInboxFollowUp(clientId)
    if ("error" in auth) return auth.error

    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const method = parseInboxOutsideReplyMethod(payload?.method)
    if (!method) {
      return NextResponse.json({ error: "Choose how you replied." }, { status: 400 })
    }
    const text = typeof payload?.body === "string" ? payload.body.trim() : ""
    if (text.length > INBOX_OUTSIDE_REPLY_NOTE_MAX_LENGTH) {
      return NextResponse.json({ error: `Keep the note under ${INBOX_OUTSIDE_REPLY_NOTE_MAX_LENGTH} characters.` }, { status: 400 })
    }

    const note = await addInboxOutsideReplyNote({
      studioId: auth.studioId,
      clientId: auth.clientId,
      method,
      body: text,
      createdById: auth.actorUserId,
      createdByName: auth.actorName,
    })
    return NextResponse.json({ note }, { status: 201 })
  } catch (error) {
    if (error instanceof InboxFollowUpSchemaPendingError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Failed to record outside reply:", error)
    return NextResponse.json({ error: "Could not save the note. Please try again." }, { status: 500 })
  }
}
