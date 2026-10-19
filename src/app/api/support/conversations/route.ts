import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { db } from "@/lib/db"
import { TASK_TRACKER_TAG } from "@/lib/task-tracker"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import {
  isGrowthAcademySupportCategory,
  normalizeSupportCategory,
  normalizeSupportText,
  resolveGrowthAcademySupportAccess,
  shouldGateGrowthAcademySupportConversation,
} from "@/lib/support-conversation-logic"

// GET - List conversations for the current user
export async function GET() {
  try {
    const session = await getSession()
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { role, id: userId, teacherId } = session.user

    // An empty id would match every conversation without one, so it never gets a list.
    if ((role === "TEACHER" && !teacherId) || !userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    let conversations
    
    if (role === "HQ_ADMIN") {
      // HQ can see all support conversations, excluding the separate tracker.
      conversations = await db.supportConversation.findMany({
        where: { NOT: { tags: { has: TASK_TRACKER_TAG } } },
        orderBy: { lastMessageAt: "desc" },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1
          }
        }
      })
    } else if (role === "TEACHER") {
      // Teacher sees their own conversations
      conversations = await db.supportConversation.findMany({
        where: { teacherId, NOT: { tags: { has: TASK_TRACKER_TAG } } },
        orderBy: { lastMessageAt: "desc" },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1
          }
        }
      })
    } else {
      // Studio owner sees their conversations
      conversations = await db.supportConversation.findMany({
        where: { userId, NOT: { tags: { has: TASK_TRACKER_TAG } } },
        orderBy: { lastMessageAt: "desc" },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1
          }
        }
      })
    }

    const visibleConversations = []
    for (const conversation of conversations) {
      // Task Tracker has its own board; do not duplicate its records in support chat.
      if (conversation.tags.includes(TASK_TRACKER_TAG)) continue
      if (!shouldGateGrowthAcademySupportConversation(conversation.category)) {
        visibleConversations.push(conversation)
        continue
      }

      const disabledResponse = await requireSocialFeatureGate(conversation.studioId)
      if (!disabledResponse) {
        visibleConversations.push(conversation)
      }
    }

    return NextResponse.json({ conversations: visibleConversations })
  } catch (error) {
    console.error("Failed to fetch conversations:", error)
    return NextResponse.json({ error: "Failed to fetch conversations" }, { status: 500 })
  }
}

// POST - Create a new conversation
export async function POST(request: Request) {
  try {
    const session = await getSession()
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { role, id: userId, teacherId, studioId } = session.user
    const body = await request.json().catch(() => null)
    const subject = normalizeSupportText(body?.subject, 160)
    const message = normalizeSupportText(body?.message, 5000)
    const category = normalizeSupportCategory(body?.category)

    if (!subject || !message) {
      return NextResponse.json({ error: "Subject and message are required" }, { status: 400 })
    }

    if (role === "TEACHER" && !teacherId) {
      return NextResponse.json({ error: "Teacher support requires an active teacher profile" }, { status: 403 })
    }

    if (isGrowthAcademySupportCategory(category)) {
      const access = resolveGrowthAcademySupportAccess({ role, studioId, teacherId })
      if (!access.allowed) {
        return NextResponse.json({ error: access.message }, { status: 403 })
      }

      const disabledResponse = await requireSocialFeatureGate(studioId!)
      if (disabledResponse) {
        return disabledResponse
      }
    }

    // Determine sender info
    const senderType = role === "TEACHER" ? "teacher" : "user"
    const senderName = `${session.user.firstName || ""} ${session.user.lastName || ""}`.trim() || "Current user"

    // Create conversation with initial message
    const conversation = await db.supportConversation.create({
      data: {
        subject,
        category: category || undefined,
        userId: role !== "TEACHER" ? userId : undefined,
        teacherId: role === "TEACHER" ? teacherId : undefined,
        studioId: studioId || undefined,
        unreadByHQ: true,
        unreadByUser: false,
        messages: {
          create: {
            content: message,
            senderType,
            senderId: role === "TEACHER" ? teacherId! : userId,
            senderName,
            isRead: false
          }
        }
      },
      include: {
        messages: {
          orderBy: { createdAt: "asc" }
        }
      }
    })

    return NextResponse.json({ conversation })
  } catch (error) {
    console.error("Failed to create conversation:", error)
    return NextResponse.json({ error: "Failed to create conversation" }, { status: 500 })
  }
}










