import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { isInboxFollowUpEnabled } from "@/lib/inbox-follow-up"
import { getSession } from "@/lib/session"

// Shared checks for the inbox follow-up routes under /api/studio/inbox/conversations.

export async function authorizeInboxFollowUp(clientId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  const studioId = session.user.studioId
  const disabledResponse = await requireStudioFeatureGate(studioId, "inboxEnabled", "Inbox")
  if (disabledResponse) return { error: disabledResponse }
  if (!(await isInboxFollowUpEnabled(studioId))) {
    return { error: NextResponse.json({ error: "Inbox follow-up tools are switched off for this studio." }, { status: 403 }) }
  }
  const client = await db.client.findFirst({ where: { id: clientId, studioId }, select: { id: true } })
  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) }
  }
  const displayName = `${session.user.firstName ?? ""} ${session.user.lastName ?? ""}`.trim()
  return {
    studioId,
    clientId: client.id,
    actorUserId: session.user.id ?? null,
    actorName: session.user.supportAccess ? "CURRENT support" : displayName || "Studio team",
  }
}
