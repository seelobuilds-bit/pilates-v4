import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { db } from "@/lib/db"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import {
  isGrowthAcademySupportCategory,
  normalizeSupportCategory,
  normalizeSupportPriority,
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

    const { role, id: userId, teacherId, studioId } = session.user

    let conversations
    
    if (role === "HQ_ADMIN") {
      // HQ can see all conversations
      conversations = await db.supportConversation.findMany({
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
        where: { teacherId },
        orderBy: { lastMessageAt: "desc" },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1
          }
        }
      })
    } else if (role === "OWNER" && studioId) {
      // Studio owners share one studio-wide issue list, including issues opened by HQ.
      conversations = await db.supportConversation.findMany({
        where: { studioId },
        orderBy: { lastMessageAt: "desc" },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1
          }
        }
      })
    } else {
      conversations = await db.supportConversation.findMany({
        where: { userId },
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
      if (!shouldGateGrowthAcademySupportConversation(conversation.category)) {
        visibleConversations.push(conversation)
        continue
      }

      const disabledResponse = await requireSocialFeatureGate(conversation.studioId)
      if (!disabledResponse) {
        visibleConversations.push(conversation)
      }
    }

    const studioIds = [...new Set(visibleConversations.map((conversation) => conversation.studioId).filter(Boolean))] as string[]
    const studios = studioIds.length
      ? await db.studio.findMany({
          where: { id: { in: studioIds } },
          select: { id: true, name: true, subdomain: true },
        })
      : []
    const studiosById = new Map(studios.map((studio) => [studio.id, studio]))

    return NextResponse.json({
      conversations: visibleConversations.map((conversation) => ({
        ...conversation,
        studio: conversation.studioId ? studiosById.get(conversation.studioId) ?? null : null,
      })),
    })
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
    const priority = normalizeSupportPriority(body?.priority) || "MEDIUM"

    if (!subject || !message) {
      return NextResponse.json({ error: "Subject and message are required" }, { status: 400 })
    }

    if (role === "TEACHER" && !teacherId) {
      return NextResponse.json({ error: "Teacher support requires an active teacher profile" }, { status: 403 })
    }

    const requestedStudioId = role === "HQ_ADMIN"
      ? normalizeSupportText(body?.studioId, 120) || null
      : studioId || null

    let targetStudio = null
    if (requestedStudioId) {
      targetStudio = await db.studio.findUnique({
        where: { id: requestedStudioId },
        select: { id: true, name: true, subdomain: true },
      })
      if (!targetStudio) {
        return NextResponse.json({ error: "Studio not found" }, { status: 404 })
      }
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
    const senderType = role === "HQ_ADMIN" ? "hq" : role === "TEACHER" ? "teacher" : "user"
    const senderName = `${session.user.firstName || ""} ${session.user.lastName || ""}`.trim() || "Current user"

    // Create conversation with initial message
    const conversation = await db.supportConversation.create({
      data: {
        subject,
        category: category || undefined,
        priority,
        userId: role !== "TEACHER" ? userId : undefined,
        teacherId: role === "TEACHER" ? teacherId : undefined,
        studioId: requestedStudioId || undefined,
        unreadByHQ: role !== "HQ_ADMIN",
        unreadByUser: role === "HQ_ADMIN" && Boolean(requestedStudioId),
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

    return NextResponse.json({ conversation: { ...conversation, studio: targetStudio } })
  } catch (error) {
    console.error("Failed to create conversation:", error)
    return NextResponse.json({ error: "Failed to create conversation" }, { status: 500 })
  }
}









