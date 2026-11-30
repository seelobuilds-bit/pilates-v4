import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildTeacherInboxConversation } from "@/lib/inbox-conversation-format"
import { loadInboxConversationSummaries, markInboundMessagesOpened } from "@/lib/inbox-conversations"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { getSession } from "@/lib/session"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { loadTeacherInboxClientFilter, teacherCanAccessClient } from "@/lib/teacher-client-access"

const TEACHER_INBOX_LIST_LIMIT = 500

export async function GET(request: Request) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const teacherId = session.user.teacherId
    const studioId = session.user.studioId
    if (!studioId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const modules = await getStudioModuleAccess(studioId)
    if (!modules.teacherInboxEnabled) {
      return NextResponse.json({ error: "Teacher inbox disabled" }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const clientId = searchParams.get("clientId")

    // If clientId provided, return messages for that client
    if (clientId) {
      // Any customer of this studio, or only customers who booked this teacher's classes,
      // depending on the studio's "Who instructors can message" choice. Never another studio's.
      if (!(await teacherCanAccessClient({ studioId, teacherId, clientId }))) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 })
      }

      const client = await db.client.findFirst({
        where: { id: clientId, studioId },
        select: {
          id: true,
          studioId: true,
        },
      })

      if (!client?.studioId) {
        return NextResponse.json({ error: "Client not found" }, { status: 404 })
      }

      await markInboundMessagesOpened({ studioId: client.studioId, clientId })

      // Get all messages for this client (shared inbox)
      const messages = await db.message.findMany({
        where: {
          clientId,
          studioId: client.studioId
        },
        // Newest 100, shown oldest first.
        orderBy: {
          createdAt: "desc"
        },
        take: 100,
        select: {
          id: true,
          channel: true,
          direction: true,
          status: true,
          subject: true,
          body: true,
          fromName: true,
          sentAt: true,
          createdAt: true,
        },
      })

      return NextResponse.json({
        messages: messages.reverse().map(msg => ({
          id: msg.id,
          channel: msg.channel,
          direction: msg.direction,
          subject: msg.subject,
          body: msg.body,
          fromName: msg.fromName,
          createdAt: msg.createdAt.toISOString()
        }))
      })
    }

    const { scope, clientIds } = await loadTeacherInboxClientFilter({ studioId, teacherId })
    // "Short links in the inbox" switch (off by default).
    const display = { shortLinks: await isStudioFeatureOn(studioId, "staff.inboxShortLinks") }

    if (clientIds === null) {
      // Full access: the same conversations the studio inbox shows, newest first.
      const summaries = await loadInboxConversationSummaries({ studioId, limit: TEACHER_INBOX_LIST_LIMIT })
      const conversations = summaries
        .filter((summary) => summary.client)
        .map((summary) => buildTeacherInboxConversation(summary.client!, summary))
      return NextResponse.json({ conversations, access: scope, display })
    }

    const [clients, summaries] = await Promise.all([
      clientIds.length
        ? db.client.findMany({
            where: {
              id: { in: clientIds },
              studioId,
            },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
            },
          })
        : Promise.resolve([]),
      clientIds.length
        ? loadInboxConversationSummaries({
            studioId,
            clientIds,
          })
        : Promise.resolve([]),
    ])

    const summaryByClientId = new Map(summaries.map((summary) => [summary.clientId, summary]))

    const conversations = clients.map((client) => {
      const summary = summaryByClientId.get(client.id)
      return buildTeacherInboxConversation(client, summary)
    })

    // Sort by last message date (most recent first), then by those with messages
    conversations.sort((a, b) => {
      if (a.lastMessage && b.lastMessage) {
        return new Date(b.lastMessage.createdAt).getTime() - new Date(a.lastMessage.createdAt).getTime()
      }
      if (a.lastMessage) return -1
      if (b.lastMessage) return 1
      return a.clientName.localeCompare(b.clientName)
    })

    return NextResponse.json({ conversations, access: scope, display })
  } catch (error) {
    console.error("Failed to fetch inbox:", error)
    return NextResponse.json({ error: "Failed to fetch inbox" }, { status: 500 })
  }
}




