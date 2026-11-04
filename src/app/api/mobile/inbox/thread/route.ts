import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { markInboundMessagesOpened } from "@/lib/inbox-conversations"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { teacherCanAccessClient } from "@/lib/teacher-client-access"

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

    const clientIdFromQuery = request.nextUrl.searchParams.get("clientId")

    let resolvedClientId: string | null = null
    if (decoded.role === "CLIENT") {
      resolvedClientId = decoded.clientId || decoded.sub
    } else {
      if (!clientIdFromQuery) {
        return NextResponse.json({ error: "clientId is required" }, { status: 400 })
      }
      resolvedClientId = clientIdFromQuery

      if (decoded.role === "TEACHER") {
        if (!decoded.teacherId) {
          return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
        }
        if (!moduleAccess.teacherInboxEnabled) {
          return NextResponse.json({ error: "Access denied" }, { status: 403 })
        }

        // Any customer of this studio, or only customers who booked this teacher's classes,
        // depending on the studio's "Who instructors can message" choice. Never another studio's.
        const allowed = await teacherCanAccessClient({
          studioId: studio.id,
          teacherId: decoded.teacherId,
          clientId: resolvedClientId,
        })

        if (!allowed) {
          return NextResponse.json({ error: "Access denied" }, { status: 403 })
        }
      }
    }

    const client = await db.client.findFirst({
      where: {
        id: resolvedClientId,
        studioId: studio.id,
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

    if (decoded.role !== "CLIENT") {
      await markInboundMessagesOpened({ studioId: studio.id, clientId: client.id })
    }

    const messages = await db.message.findMany({
      where: {
        studioId: studio.id,
        clientId: client.id,
      },
      // Newest 400, shown oldest first.
      orderBy: { createdAt: "desc" },
      take: 400,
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
      role: decoded.role,
      studio: studioSummary,
      client,
      messages: messages.reverse().map((message) => ({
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
  } catch (error) {
    console.error("Mobile inbox thread error:", error)
    return NextResponse.json({ error: "Failed to load inbox thread" }, { status: 500 })
  }
}
