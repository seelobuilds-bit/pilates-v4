import { NextRequest, NextResponse } from "next/server"
import { TimeOffRequestStatus } from "@prisma/client"
import { z } from "zod"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { recalculateBalancesForRequestRange } from "@/modules/employees/time-off/balance"

const ownerUpdateSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  adminNotes: z.string().optional(),
})

function authError(reason: "missing_token" | "invalid_token" | "studio_not_found") {
  switch (reason) {
    case "missing_token":
      return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
    case "invalid_token":
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    default:
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return authError(auth.reason)
    }

    const decoded = auth.decoded
    const studio = auth.studio
    const modules = await getStudioModuleAccess(studio.id)
    if (!modules.timeOffEnabled) {
      return NextResponse.json({ error: "Time Off module is disabled for this studio" }, { status: 403 })
    }

    const { id } = await params
    const existing = await db.timeOffRequest.findFirst({
      where: {
        id,
        studioId: studio.id,
      },
    })

    if (!existing) {
      return NextResponse.json({ error: "Time-off request not found" }, { status: 404 })
    }

    const body = await request.json()

    if (decoded.role === "OWNER") {
      const parsed = ownerUpdateSchema.safeParse({
        action: typeof body.action === "string" ? body.action.toUpperCase() : "",
        adminNotes: typeof body.adminNotes === "string" ? body.adminNotes.trim() : undefined,
      })
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid request payload", details: parsed.error.flatten() },
          { status: 400 }
        )
      }

      if (existing.status !== TimeOffRequestStatus.PENDING) {
        return NextResponse.json({ error: "Only pending requests can be updated" }, { status: 409 })
      }

      const nextStatus =
        parsed.data.action === "APPROVE" ? TimeOffRequestStatus.APPROVED : TimeOffRequestStatus.REJECTED

      const updated = await db.timeOffRequest.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          adminNotes: parsed.data.adminNotes,
          approvedByUserId: parsed.data.action === "APPROVE" ? decoded.sub : null,
          approvedAt: parsed.data.action === "APPROVE" ? new Date() : null,
        },
      })

      const teacher = await db.teacher.findUnique({
        where: { id: updated.teacherId },
        select: { engagementType: true },
      })

      if (teacher?.engagementType === "EMPLOYEE") {
        await recalculateBalancesForRequestRange({
          studioId: updated.studioId,
          teacherId: updated.teacherId,
          startDate: updated.startDate,
          endDate: updated.endDate,
        })
      }

      return NextResponse.json({ status: updated.status })
    }

    if (decoded.role !== "TEACHER" || !decoded.teacherId || existing.teacherId !== decoded.teacherId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const action = typeof body.action === "string" ? body.action.toUpperCase() : ""
    if (action != "CANCEL") {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 })
    }
    if (existing.status !== TimeOffRequestStatus.PENDING) {
      return NextResponse.json({ error: "Only pending requests can be cancelled" }, { status: 409 })
    }

    const updated = await db.timeOffRequest.update({
      where: { id: existing.id },
      data: { status: TimeOffRequestStatus.CANCELLED },
    })

    return NextResponse.json({ status: updated.status })
  } catch (error) {
    console.error("Mobile time-off update error:", error)
    return NextResponse.json({ error: "Failed to update time off request" }, { status: 500 })
  }
}
