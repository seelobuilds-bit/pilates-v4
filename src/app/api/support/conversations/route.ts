import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { db } from "@/lib/db"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import {
  isGrowthAcademySupportCategory,
  normalizeSupportCategory,
  normalizeSupportText,
  resolveGrowthAcademySupportAccess,
} from "@/lib/support-conversation-logic"

// GET - List conversations for the current user
export async function GET() {
  try {
    const session = await getSession()
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { role, id: userId, teacherId } = session.user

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
    } else {
      // Studio owner sees their conversations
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

    return NextResponse.json({ conversations })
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












