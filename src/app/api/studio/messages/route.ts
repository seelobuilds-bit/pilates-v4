import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { loadInboxConversationSummaries, markInboundMessagesOpened } from "@/lib/inbox-conversations"
import { getSession } from "@/lib/session"
import { sendEmail, sendSMS } from "@/lib/communications"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { describeAutomaticMessage } from "@/lib/inbox-follow-up-logic"
import {
  isInboxFollowUpEnabled,
  loadInboxConversationNotes,
  loadInboxFollowUpConversations,
  loadInboxPulse,
  recordInboxStaffReplyIfEnabled,
} from "@/lib/inbox-follow-up"

const THREAD_MESSAGE_LIMIT = 100

// GET - Fetch all messages/conversations for the studio
export async function GET(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "inboxEnabled", "Inbox")
    if (disabledResponse) return disabledResponse

    const { searchParams } = new URL(request.url)
    const clientId = searchParams.get("clientId")
    const followUpEnabled = await isInboxFollowUpEnabled(studioId)

    // Cheap check the inbox makes every few seconds; it reloads the list only when this changes.
    if (searchParams.get("pulse") === "1") {
      return NextResponse.json({ pulse: followUpEnabled ? await loadInboxPulse(studioId) : null })
    }

    if (clientId) {
      const client = await db.client.findFirst({
        where: {
          id: clientId,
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

      if (!client) {
        return NextResponse.json({ error: "Client not found" }, { status: 404 })
      }

      const [messages] = await Promise.all([
        db.message.findMany({
          where: {
            studioId,
            clientId,
          },
          orderBy: { createdAt: "desc" },
          take: THREAD_MESSAGE_LIMIT,
          select: {
            id: true,
            channel: true,
            direction: true,
            status: true,
            subject: true,
            body: true,
            fromName: true,
            toName: true,
            createdAt: true,
            sentAt: true,
            fromAddress: followUpEnabled,
            campaignId: followUpEnabled,
            automationId: followUpEnabled,
          },
        }),
        markInboundMessagesOpened({ studioId, clientId }),
      ])

      if (followUpEnabled) {
        const notes = await loadInboxConversationNotes(studioId, clientId)
        return NextResponse.json({
          client,
          messages: messages.reverse().map(({ fromAddress, campaignId, automationId, ...message }) => ({
            ...message,
            automaticLabel: describeAutomaticMessage({ ...message, fromAddress, campaignId, automationId }),
          })),
          notes,
        })
      }

      return NextResponse.json({
        client,
        messages: messages.reverse(),
      })
    }

    // "Short links in the inbox" and "Waiting for a reply board" switches (both off by default).
    // The board also needs the follow-up tools, so it only counts when they are on.
    const [shortLinks, waitingBoard] = await Promise.all([
      isStudioFeatureOn(studioId, "staff.inboxShortLinks"),
      followUpEnabled ? isStudioFeatureOn(studioId, "staff.inboxWaitingBoard") : Promise.resolve(false),
    ])
    const display = { shortLinks, waitingBoard }

    if (followUpEnabled) {
      const { conversations, team, schemaReady } = await loadInboxFollowUpConversations(studioId)
      return NextResponse.json({
        conversations,
        followUp: { enabled: true, schemaReady, team, viewerUserId: session.user.id ?? null },
        display,
      })
    }

    // Get all conversations (grouped by client)
    const conversations = await loadInboxConversationSummaries({
      studioId,
    })

    return NextResponse.json({ conversations, display })
  } catch (error) {
    console.error("Error fetching messages:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Send a new message
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "inboxEnabled", "Inbox")
    if (disabledResponse) return disabledResponse

    const body = await request.json()
    const { clientId, channel, subject, message: messageBody } = body

    if (!clientId || !channel || !messageBody) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    // Get client details
    const client = await db.client.findFirst({
      where: { id: clientId, studioId },
      select: {
        id: true,
        studioId: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const normalizedChannel = String(channel).toUpperCase()

    let result: { success: boolean; messageId?: string; error?: string }

    if (normalizedChannel === "CHAT") {
      const createdMessage = await db.message.create({
        data: {
          channel: "CHAT",
          direction: "OUTBOUND",
          status: "SENT",
          body: messageBody,
          fromAddress: `chat@${client.studioId}.thecurrent.app`,
          toAddress: client.email || client.phone || `client-${client.id}`,
          fromName: session.user.firstName ? `${session.user.firstName} ${session.user.lastName}`.trim() : "Studio Team",
          toName: `${client.firstName} ${client.lastName}`,
          threadId: `s_${studioId}_c_${client.id}`,
          sentAt: new Date(),
          studioId,
          clientId: client.id,
        },
        select: { id: true },
      })

      result = { success: true, messageId: createdMessage.id }

      try {
        await sendMobilePushNotification({
          studioId,
          clientIds: [client.id],
          category: "INBOX",
          title: `New message from ${session.user.firstName || "your studio"}`,
          body: messageBody,
          data: {
            type: "mobile_inbox_message",
            channel: "CHAT",
            studioId,
            clientId: client.id,
          },
        })
      } catch (pushError) {
        console.error("Studio chat push notify failed:", pushError)
      }
    } else if (normalizedChannel === "EMAIL") {
      if (!client.email) {
        return NextResponse.json({ error: "Client has no email address" }, { status: 400 })
      }
      
      result = await sendEmail(studioId, {
        to: client.email,
        toName: `${client.firstName} ${client.lastName}`,
        subject: subject || "Message from your studio",
        body: messageBody,
        clientId: client.id
      })
    } else if (normalizedChannel === "SMS") {
      if (!client.phone) {
        return NextResponse.json({ error: "Client has no phone number" }, { status: 400 })
      }
      
      result = await sendSMS(studioId, {
        to: client.phone,
        toName: `${client.firstName} ${client.lastName}`,
        body: messageBody,
        clientId: client.id
      })
    } else {
      return NextResponse.json({ error: "Invalid channel" }, { status: 400 })
    }

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 500 })
    }

    // One-to-one reply: counts in "Needs a reply". Never fails a message that has gone out.
    await recordInboxStaffReplyIfEnabled({ studioId, clientId: client.id, userId: session.user.id ?? null })

    return NextResponse.json({ 
      success: true, 
      messageId: result.messageId,
    })
  } catch (error) {
    console.error("Error sending message:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
