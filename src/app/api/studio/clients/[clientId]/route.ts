import { NextResponse, NextRequest } from "next/server"
import { db } from "@/lib/db"
import { resolveOwnerEntityReportContext } from "@/lib/reporting/entity-route-context"
import { buildClientEntityResponse } from "@/lib/reporting/entity-response"
import { loadClientEntityReport } from "@/lib/reporting/entity-loaders"
import { getSession } from "@/lib/session"
import { resyncClientBirthdayAutomationJobs } from "@/lib/automation-jobs"
import { marketingConsentUpdateData } from "@/lib/marketing/consent"
import { buildClientContactUpdate } from "@/lib/client-contact-update"
import { withoutLoginSecrets } from "@/lib/teacher-public-select"
import { loadStaffClientWaiverStatus } from "@/lib/studio-waiver"

function parseOptionalBirthday(value: unknown, fallback: Date | null) {
  if (value === undefined) return fallback
  if (value === null || value === "") return null
  const parsed = new Date(String(value))
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const context = await resolveOwnerEntityReportContext(request)
    if (!context.ok) return context.response

    const { clientId } = await params

    const clientReport = await loadClientEntityReport({
      studioId: context.studioId,
      clientId,
      startDate: context.startDate,
      endDate: context.endDate,
    })

    if (!clientReport) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    // The profile header's "Last class" and "Next class": the latest class they came to (or are
    // booked on that has started) and the next one they are booked on.
    const now = new Date()
    const [waiverStatus, lastBooking, nextBooking] = await Promise.all([
      loadStaffClientWaiverStatus({ studioId: context.studioId, clientId }),
      db.booking.findFirst({
        where: {
          studioId: context.studioId,
          clientId,
          status: { in: ["CONFIRMED", "COMPLETED"] },
          classSession: { startTime: { lt: now } },
        },
        orderBy: { classSession: { startTime: "desc" } },
        select: { classSession: { select: { startTime: true } } },
      }),
      db.booking.findFirst({
        where: {
          studioId: context.studioId,
          clientId,
          status: "CONFIRMED",
          classSession: { startTime: { gte: now } },
        },
        orderBy: { classSession: { startTime: "asc" } },
        select: { classSession: { select: { startTime: true } } },
      }),
    ])

    return NextResponse.json({
      ...buildClientEntityResponse({
        client: clientReport.client,
        bookings: clientReport.bookings,
        stats: clientReport.stats,
        communications: clientReport.communications,
        notes: clientReport.notes,
        legacyStaffNotes: clientReport.legacyStaffNotes,
        commerce: clientReport.commerce,
      }),
      // Terms and waiver: accepted / not yet, when the studio has a required waiver.
      waiverStatus,
      classDates: {
        lastClassAt: lastBooking?.classSession.startTime.toISOString() ?? null,
        nextClassAt: nextBooking?.classSession.startTime.toISOString() ?? null,
      },
    })
  } catch (error) {
    console.error("Error fetching client:", error)
    return NextResponse.json({ error: "Failed to fetch client" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { clientId } = await params
    const body = await request.json()

    // Verify client belongs to studio
    const existingClient = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: session.user.studioId
      }
    })

    if (!existingClient) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const contact = buildClientContactUpdate({ body, current: existingClient })
    if (!contact.ok) {
      return NextResponse.json({ error: contact.error }, { status: 400 })
    }

    // Clients sign in with their email, and the unique index on [email, studioId]
    // is case-sensitive while login matching is not. Check case-insensitively so
    // an edit cannot create a second account the login lookup would pick between.
    if (contact.emailChanged) {
      const emailInUse = await db.client.findFirst({
        where: {
          studioId: session.user.studioId,
          id: { not: clientId },
          email: { equals: contact.nextEmail, mode: "insensitive" },
        },
        select: { id: true },
      })

      if (emailInUse) {
        return NextResponse.json(
          { error: "Another client at this studio already uses that email" },
          { status: 409 }
        )
      }
    }

    const updatedClient = await db.client.update({
      where: { id: clientId },
      data: {
        ...contact.changes,
        birthday: parseOptionalBirthday(body.birthday, existingClient.birthday),
        isActive: body.isActive,
        healthIssues:
          typeof body.healthIssues === "string"
            ? body.healthIssues.trim() || null
            : existingClient.healthIssues,
        classNotes:
          typeof body.classNotes === "string"
            ? body.classNotes.trim() || null
            : existingClient.classNotes,
        staffNotes:
          typeof body.staffNotes === "string"
            ? body.staffNotes.trim() || null
            : existingClient.staffNotes,
        ...marketingConsentUpdateData({
          body,
          current: existingClient,
          phone: contact.nextPhone,
          source: "OWNER",
        }),
      }
    })

    if (body.birthday !== undefined) {
      void resyncClientBirthdayAutomationJobs(session.user.studioId, clientId).catch((automationError) => {
        console.error("Failed to resync birthday automations:", automationError)
      })
    }

    return NextResponse.json(withoutLoginSecrets(updatedClient))
  } catch (error) {
    // The pre-check above can still lose a race against a concurrent write, so
    // surface the unique-index violation as a conflict instead of a 500.
    if (
      error &&
      typeof error === "object" &&
      (error as { code?: string }).code === "P2002"
    ) {
      return NextResponse.json(
        { error: "Another client at this studio already uses that email" },
        { status: 409 }
      )
    }
    console.error("Error updating client:", error)
    return NextResponse.json({ error: "Failed to update client" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { clientId } = await params

    // Verify client belongs to studio
    const existingClient = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: session.user.studioId
      },
      include: {
        _count: {
          select: {
            bookings: {
              where: {
                status: "CONFIRMED",
                classSession: {
                  startTime: { gte: new Date() }
                }
              }
            }
          }
        }
      }
    })

    if (!existingClient) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    // Check for upcoming bookings
    if (existingClient._count.bookings > 0) {
      return NextResponse.json({ 
        error: "Cannot delete client with upcoming bookings. Please cancel their bookings first." 
      }, { status: 400 })
    }

    // Delete all related records in a transaction
    await db.$transaction(async (tx) => {
      // Delete waitlist entries
      await tx.waitlist.deleteMany({
        where: { clientId }
      })
      
      // Delete bookings
      await tx.booking.deleteMany({
        where: { clientId }
      })
      
      // Delete messages
      await tx.message.deleteMany({
        where: { clientId }
      })
      
      // Delete payments
      await tx.payment.deleteMany({
        where: { clientId }
      })
      
      // Delete vault enrollments if they exist
      await tx.vaultEnrollment.deleteMany({
        where: { clientId }
      }).catch(() => {})
      
      // Delete vault bundle subscriptions if they exist
      await tx.vaultBundleSubscription.deleteMany({
        where: { clientId }
      }).catch(() => {})
      
      // Delete vault reviews if they exist
      await tx.vaultReview.deleteMany({
        where: { clientId }
      }).catch(() => {})
      
      // Delete vault subscriptions if they exist
      await tx.vaultSubscriber.deleteMany({
        where: { clientId }
      }).catch(() => {})
      
      // Finally delete the client
      await tx.client.delete({
        where: { id: clientId }
      })
    })

    return NextResponse.json({ success: true, message: "Client deleted successfully" })
  } catch (error) {
    console.error("Error deleting client:", error)
    return NextResponse.json({ error: "Failed to delete client" }, { status: 500 })
  }
}
