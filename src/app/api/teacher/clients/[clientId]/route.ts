import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params
    const teacherId = session.user.teacherId

    // Verify this client has booked the teacher's classes
    const hasBooking = await db.booking.findFirst({
      where: {
        clientId,
        classSession: {
          teacherId
        }
      }
    })

    if (!hasBooking) {
      return NextResponse.json({ 
        error: "You can only view clients who have booked your classes" 
      }, { status: 403 })
    }

    // Get client details
    const client = await db.client.findUnique({
      where: { id: clientId }
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const moduleAccess = await getStudioModuleAccess(client.studioId)

    // Get booking stats for this teacher
    const bookings = await db.booking.findMany({
      where: {
        clientId,
        classSession: {
          teacherId
        }
      },
      include: {
        classSession: {
          include: {
            classType: true
          }
        }
      },
      orderBy: {
        classSession: {
          startTime: "desc"
        }
      }
    })

    const bookingsCount = bookings.length
    const lastBooking = bookings[0]?.classSession.startTime || null

    // Get upcoming bookings with this teacher
    const upcomingBookings = await db.booking.findMany({
      where: {
        clientId,
        classSession: {
          teacherId,
          startTime: { gte: new Date() }
        },
        status: { in: ["PENDING", "CONFIRMED"] }
      },
      include: {
        classSession: {
          include: {
            classType: true
          }
        }
      },
      orderBy: {
        classSession: {
          startTime: "asc"
        }
      },
      take: 5
    })

    const [messages, notes, bookingPlans] = await Promise.all([
      // Get ALL messages for this client (shared inbox)
      // This includes messages from HQ, other teachers, studio admins, etc.
      db.message.findMany({
        where: {
          clientId,
          studioId: client.studioId
        },
        orderBy: {
          createdAt: "asc"
        },
        take: 100
      }),
      db.clientNote.findMany({
        where: {
          clientId,
          studioId: client.studioId,
        },
        orderBy: {
          createdAt: "desc",
        },
      }),
      db.clientBookingPlan.findMany({
        where: {
          clientId,
          studioId: client.studioId,
        },
        select: {
          id: true,
          kind: true,
          status: true,
          title: true,
          autoRenew: true,
          pricePerCycle: true,
          currency: true,
          nextChargeAt: true,
          cancelledAt: true,
          locationName: true,
        },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      }),
    ])

    // Format messages with sender info
    // We'll add sender info based on fromName field which we set when sending
    const formattedMessages = messages.map(msg => ({
      id: msg.id,
      channel: msg.channel,
      direction: msg.direction,
      subject: msg.subject,
      body: msg.body,
      fromName: msg.fromName,
      createdAt: msg.createdAt.toISOString(),
      // sentBy is derived from fromName if it was an outbound message
      sentBy: msg.direction === "OUTBOUND" && msg.fromName ? {
        firstName: msg.fromName.split(" ")[0] || "Staff",
        lastName: msg.fromName.split(" ").slice(1).join(" ") || "",
        role: "STAFF" // We could store this in the message for more detail
      } : null
    }))

    return NextResponse.json({
      client: {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: moduleAccess.teacherInboxEnabled ? client.email : null,
        phone: moduleAccess.teacherInboxEnabled ? client.phone : null,
        healthIssues: client.healthIssues,
        classNotes: client.classNotes,
        staffNotes: client.staffNotes,
        credits: client.credits,
        createdAt: client.createdAt.toISOString(),
        bookingsCount,
        lastBooking: lastBooking?.toISOString() || null,
        upcomingBookings: upcomingBookings.map(b => ({
          id: b.id,
          date: b.classSession.startTime.toISOString(),
          className: b.classSession.classType.name
        })),
        bookingPlans: bookingPlans.map((plan) => ({
          ...plan,
          nextChargeAt: plan.nextChargeAt?.toISOString() || null,
          cancelledAt: plan.cancelledAt?.toISOString() || null,
        })),
      },
      messages: moduleAccess.teacherInboxEnabled ? formattedMessages : [],
      teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
      notes: notes.map((note) => ({
        ...note,
        canEdit: note.authorUserId === session.user.id,
      })),
      legacyStaffNotes: client.staffNotes,
    })
  } catch (error) {
    console.error("Failed to fetch client:", error)
    return NextResponse.json({ error: "Failed to fetch client" }, { status: 500 })
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params
    const teacherId = session.user.teacherId
    const body = await request.json()
    const rawCreditDelta = body?.creditDelta
    const hasCreditDelta = rawCreditDelta !== undefined && rawCreditDelta !== null && rawCreditDelta !== ""
    const creditDeltaRaw = Number(rawCreditDelta)
    const hasValidCreditDelta =
      hasCreditDelta && Number.isFinite(creditDeltaRaw) && Number.isInteger(creditDeltaRaw) && creditDeltaRaw !== 0
    const hasStaffNotesField = typeof body?.staffNotes === "string"
    const hasHealthIssuesField = typeof body?.healthIssues === "string"
    const hasClassNotesField = typeof body?.classNotes === "string"

    if (!hasValidCreditDelta && !hasStaffNotesField && !hasHealthIssuesField && !hasClassNotesField) {
      return NextResponse.json(
        { error: "Provide a non-zero integer creditDelta or editable note fields" },
        { status: 400 }
      )
    }

    const hasBooking = await db.booking.findFirst({
      where: {
        clientId,
        classSession: {
          teacherId,
        },
      },
      select: { id: true },
    })

    if (!hasBooking) {
      return NextResponse.json({
        error: "You can only edit credits for clients who have booked your classes",
      }, { status: 403 })
    }

    const existingClient = await db.client.findUnique({
      where: { id: clientId },
      select: { id: true, credits: true, staffNotes: true, healthIssues: true, classNotes: true },
    })

    if (!existingClient) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const nextCredits = hasValidCreditDelta
      ? Math.max(0, existingClient.credits + creditDeltaRaw)
      : existingClient.credits

    const updatedClient = await db.client.update({
      where: { id: clientId },
      data: {
        credits: nextCredits,
        ...(hasStaffNotesField
          ? {
              staffNotes: typeof body.staffNotes === "string" ? body.staffNotes.trim() || null : null,
            }
          : {}),
        ...(hasHealthIssuesField
          ? {
              healthIssues: typeof body.healthIssues === "string" ? body.healthIssues.trim() || null : null,
            }
          : {}),
        ...(hasClassNotesField
          ? {
              classNotes: typeof body.classNotes === "string" ? body.classNotes.trim() || null : null,
            }
          : {}),
      },
      select: {
        id: true,
        credits: true,
        staffNotes: true,
        healthIssues: true,
        classNotes: true,
      },
    })

    return NextResponse.json(updatedClient)
  } catch (error) {
    console.error("Failed to update client credits:", error)
    return NextResponse.json({ error: "Failed to update credits" }, { status: 500 })
  }
}



