import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { loadInboxConversationSummaries } from "@/lib/inbox-conversations"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { loadTeacherInboxClientFilter } from "@/lib/teacher-client-access"

const TEACHER_INBOX_LIST_LIMIT = 300

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)
    const moduleAccess = await getStudioModuleAccess(studio.id)

    if (!moduleAccess.inboxEnabled) {
      return NextResponse.json({ error: "Inbox is not available" }, { status: 404 })
    }

    if (decoded.role === "CLIENT") {
      const clientId = decoded.clientId || decoded.sub
      const messages = await db.message.findMany({
        where: {
          studioId: studio.id,
          clientId,
        },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          channel: true,
          direction: true,
          subject: true,
          body: true,
          fromName: true,
          toName: true,
          createdAt: true,
        },
      })

      return NextResponse.json({
        role: "CLIENT",
        studio: studioSummary,
        messages: messages.map((message) => ({
          id: message.id,
          channel: message.channel,
          direction: message.direction,
          subject: message.subject,
          body: message.body,
          fromName: message.fromName,
          toName: message.toName,
          createdAt: message.createdAt.toISOString(),
        })),
      })
    }

    let conversations = [] as Awaited<ReturnType<typeof loadInboxConversationSummaries>>

    if (decoded.role === "OWNER") {
      conversations = await loadInboxConversationSummaries({
        studioId: studio.id,
      })
    }

    if (decoded.role === "TEACHER") {
      if (!decoded.teacherId) {
        return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
      }
      if (!moduleAccess.teacherInboxEnabled) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 })
      }

      // Every conversation at the studio, or only customers who booked this teacher's classes,
      // depending on the studio's "Who instructors can message" choice.
      const { clientIds } = await loadTeacherInboxClientFilter({ studioId: studio.id, teacherId: decoded.teacherId })
      if (clientIds === null) {
        conversations = await loadInboxConversationSummaries({ studioId: studio.id, limit: TEACHER_INBOX_LIST_LIMIT })
      } else {
        conversations = clientIds.length
          ? await loadInboxConversationSummaries({
              studioId: studio.id,
              clientIds,
              limit: TEACHER_INBOX_LIST_LIMIT,
            })
          : []
      }
    }

    return NextResponse.json({
      role: decoded.role,
      studio: studioSummary,
      conversations,
    })
  } catch (error) {
    console.error("Mobile inbox error:", error)
    return NextResponse.json({ error: "Failed to load inbox" }, { status: 500 })
  }
}
