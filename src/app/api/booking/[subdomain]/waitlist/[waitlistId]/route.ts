import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { lockClassSession } from "@/lib/db-locks"
import { getValidWaitlistClaim, processWaitlistQueue } from "@/lib/waitlist"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; waitlistId: string }> }
) {
  try {
    const { subdomain, waitlistId } = await params

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in to manage this waitlist spot" }, { status: 401 })
    }

    const waitlistEntry = await db.waitlist.findFirst({
      where: {
        id: waitlistId,
        clientId: decoded.clientId,
        studioId: studio.id,
      },
      include: {
        classSession: {
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true,
          },
        },
      },
    })

    if (!waitlistEntry) {
      return NextResponse.json({ error: "Waitlist entry not found" }, { status: 404 })
    }

    await db.$transaction(async (tx) => {
      await lockClassSession(tx, waitlistEntry.classSessionId)
      await processWaitlistQueue(tx, {
        classSessionId: waitlistEntry.classSessionId,
        studioId: studio.id,
      })
    })

    const refreshedEntry = await db.waitlist.findUnique({
      where: { id: waitlistId },
      include: {
        classSession: {
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true,
          },
        },
      },
    })

    if (!refreshedEntry) {
      return NextResponse.json({ error: "Waitlist entry not found" }, { status: 404 })
    }

    const validClaim = await getValidWaitlistClaim(db, {
      waitlistId,
      clientId: decoded.clientId,
      studioId: studio.id,
      classSessionId: refreshedEntry.classSessionId,
    })

    return NextResponse.json({
      id: refreshedEntry.id,
      status: refreshedEntry.status,
      position: refreshedEntry.position,
      notifiedAt: refreshedEntry.notifiedAt,
      expiresAt: refreshedEntry.expiresAt,
      canClaim: Boolean(validClaim),
      classSession: {
        id: refreshedEntry.classSession.id,
        startTime: refreshedEntry.classSession.startTime,
        endTime: refreshedEntry.classSession.endTime,
        classType: refreshedEntry.classSession.classType,
        teacher: refreshedEntry.classSession.teacher,
        location: refreshedEntry.classSession.location,
      },
    })
  } catch (error) {
    console.error("Failed to fetch waitlist claim:", error)
    return NextResponse.json({ error: "Failed to fetch waitlist entry" }, { status: 500 })
  }
}
