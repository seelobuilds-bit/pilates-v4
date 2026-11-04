import { NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import { teacherVisibleClientPhone } from "@/lib/teacher-client-contact"
import {
  applyManualCreditAdjustment,
  ManualCreditAdjustmentError,
  parseManualCreditDelta,
  parseManualCreditOperationId,
  runSerializableManualCreditTransaction,
} from "@/lib/manual-credit-adjustment"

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

    const [moduleAccess, studio] = await Promise.all([
      getStudioModuleAccess(client.studioId),
      db.studio.findUnique({
        where: { id: client.studioId },
        select: { id: true, locationScopedCreditsEnabled: true },
      }),
    ])
    if (!studio) {
      return privateJson({ error: "Studio not found" }, { status: 404 })
    }
    const creditSnapshot = createClientCreditSnapshot(
      await getClientCreditSummary(db, {
        studio,
        studioId: studio.id,
        clientId: client.id,
      })
    )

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

    return privateJson({
      client: {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: moduleAccess.teacherInboxEnabled ? client.email : null,
        // Only reached when the client has booked one of this instructor's classes (checked above).
        phone: teacherVisibleClientPhone(client.phone, {
          teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
          bookedWithTeacher: true,
        }),
        healthIssues: client.healthIssues,
        classNotes: client.classNotes,
        staffNotes: client.staffNotes,
        ...clientCreditResponseFields(creditSnapshot),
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
    const creditDelta = hasCreditDelta ? parseManualCreditDelta(rawCreditDelta) : null
    const hasStaffNotesField = typeof body?.staffNotes === "string"
    const hasHealthIssuesField = typeof body?.healthIssues === "string"
    const hasClassNotesField = typeof body?.classNotes === "string"

    if (hasCreditDelta && creditDelta === null) {
      return NextResponse.json({ error: "Enter a valid credit amount" }, { status: 400 })
    }
    if (!hasCreditDelta && !hasStaffNotesField && !hasHealthIssuesField && !hasClassNotesField) {
      return NextResponse.json(
        { error: "Provide a non-zero integer creditDelta or editable note fields" },
        { status: 400 }
      )
    }

    const teacher = await db.teacher.findUnique({
      where: { id: teacherId },
      select: {
        studio: {
          select: { id: true, locationScopedCreditsEnabled: true },
        },
      },
    })
    if (!teacher) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
    }

    const [hasBooking, existingClient] = await Promise.all([
      db.booking.findFirst({
        where: {
          clientId,
          studioId: teacher.studio.id,
          classSession: { teacherId },
        },
        select: { id: true },
      }),
      db.client.findFirst({
        where: { id: clientId, studioId: teacher.studio.id },
        select: { id: true },
      }),
    ])

    if (!hasBooking) {
      return NextResponse.json({
        error: "You can only edit credits for clients who have booked your classes",
      }, { status: 403 })
    }

    if (!existingClient) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const requestedLocationId =
      typeof body?.locationId === "string" ? body.locationId.trim() || null : null
    let location: { id: string; name: string } | null = null
    if (hasCreditDelta && teacher.studio.locationScopedCreditsEnabled) {
      if (!requestedLocationId) {
        return NextResponse.json({ error: "Location is required" }, { status: 400 })
      }
      location = await db.location.findFirst({
        where: { id: requestedLocationId, studioId: teacher.studio.id },
        select: { id: true, name: true },
      })
      if (!location) {
        return NextResponse.json({ error: "Location not found" }, { status: 404 })
      }
    } else if (hasCreditDelta && requestedLocationId) {
      return NextResponse.json(
        { error: "Location credits are not enabled for this studio" },
        { status: 400 }
      )
    }

    const suppliedOperationId = body?.operationId
    const parsedOperationId = parseManualCreditOperationId(suppliedOperationId)
    if (hasCreditDelta && suppliedOperationId !== undefined && !parsedOperationId) {
      return NextResponse.json({ error: "Invalid manual credit operation id" }, { status: 400 })
    }
    const operationId = parsedOperationId || randomUUID()

    const updatedClient = await runSerializableManualCreditTransaction(async (tx) => {
      const creditSummary = hasCreditDelta && creditDelta !== null
        ? await applyManualCreditAdjustment(tx, {
            studio: teacher.studio,
            clientId,
            delta: creditDelta,
            operationId,
            source: "teacher_manual_credit_adjustment",
            actor: {
              userId: session.user.id,
              role: session.user.role,
              teacherId,
            },
            location,
          })
        : await getClientCreditSummary(tx, {
            studio: teacher.studio,
            studioId: teacher.studio.id,
            clientId,
          })

      const updated = await tx.client.update({
        where: { id: clientId },
        data: {
          ...(hasStaffNotesField
            ? { staffNotes: body.staffNotes.trim() || null }
            : {}),
          ...(hasHealthIssuesField
            ? { healthIssues: body.healthIssues.trim() || null }
            : {}),
          ...(hasClassNotesField
            ? { classNotes: body.classNotes.trim() || null }
            : {}),
        },
        select: {
          id: true,
          staffNotes: true,
          healthIssues: true,
          classNotes: true,
        },
      })
      const snapshot = createClientCreditSnapshot(creditSummary)
      return { ...updated, ...clientCreditResponseFields(snapshot) }
    })

    return privateJson(updatedClient)
  } catch (error) {
    console.error("Failed to update client credits:", error)
    if (error instanceof ManualCreditAdjustmentError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    return NextResponse.json({ error: "Failed to update credits" }, { status: 500 })
  }
}

