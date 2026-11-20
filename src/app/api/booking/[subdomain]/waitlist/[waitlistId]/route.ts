import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { lockClassSession } from "@/lib/db-locks"
import { sendWaitlistNotificationEmail } from "@/lib/email"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import { getValidWaitlistClaim, processWaitlistQueue } from "@/lib/waitlist"
import { publicTeacherSelect } from "@/lib/teacher-public-select"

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
            teacher: { select: publicTeacherSelect },
            location: true,
          },
        },
      },
    })

    if (!waitlistEntry) {
      return NextResponse.json({ error: "Waitlist entry not found" }, { status: 404 })
    }

    const queueResult = await db.$transaction(async (tx) => {
      await lockClassSession(tx, waitlistEntry.classSessionId)
      return processWaitlistQueue(tx, {
        classSessionId: waitlistEntry.classSessionId,
        studioId: studio.id,
      })
    })

    if (queueResult.notified.length > 0) {
      void Promise.all(
        queueResult.notified.map((entry) =>
          sendWaitlistNotificationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientId: entry.client.id,
        clientEmail: entry.client.email,
        clientPhone: entry.client.phone,
        clientName: entry.client.firstName,
        className: entry.classSession.classType.name,
        teacherName: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`,
        locationName: entry.classSession.location.name,
        startTime: entry.classSession.startTime,
        timeZone: entry.classSession.timezone || entry.classSession.location.timezone || undefined,
        position: entry.position,
        claimUrl: buildWaitlistClaimUrl({
          subdomain,
          waitlistId: entry.id,
          requestOrigin: request.nextUrl.origin,
        }),
        expiresAt: entry.expiresAt,
        classSessionId: entry.classSession.id,
          })
        )
      ).catch((emailError) => {
        console.error("Failed to send waitlist notification while fetching waitlist claim:", emailError)
      })
    }

    const refreshedEntry = await db.waitlist.findUnique({
      where: { id: waitlistId },
      include: {
        classSession: {
          include: {
            classType: true,
            teacher: { select: publicTeacherSelect },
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
