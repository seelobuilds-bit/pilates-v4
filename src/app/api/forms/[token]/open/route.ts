import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const formRequest = await db.clientFormRequest.findUnique({
      where: { token },
      select: {
        id: true,
        status: true,
        openedAt: true,
        completedAt: true,
        expiresAt: true,
        studioId: true,
        openedIpAddress: true,
        openedUserAgent: true,
      },
    })

    if (!formRequest) {
      return NextResponse.json({ error: "Form request not found" }, { status: 404 })
    }
    const disabledResponse = await requireStudioFeatureGate(formRequest.studioId, "formsEnabled", "Forms & Waivers")
    if (disabledResponse) return disabledResponse
    if (formRequest.status === "CANCELLED") {
      return NextResponse.json({ error: "This request has been cancelled" }, { status: 400 })
    }
    if (formRequest.status !== "COMPLETED" && formRequest.expiresAt && formRequest.expiresAt.getTime() < Date.now()) {
      return NextResponse.json({ error: "This request has expired" }, { status: 400 })
    }

    const forwardedFor = request.headers.get("x-forwarded-for") || request.headers.get("cf-connecting-ip") || ""
    const ipAddress = forwardedFor.split(",")[0]?.trim() || null
    const userAgent = request.headers.get("user-agent")?.trim() || null

    const updated = await db.clientFormRequest.update({
      where: { id: formRequest.id },
      data: {
        status: formRequest.status === "COMPLETED" ? "COMPLETED" : "OPENED",
        openedAt: formRequest.openedAt || new Date(),
        openedIpAddress: formRequest.openedAt ? formRequest.openedIpAddress : ipAddress,
        openedUserAgent: formRequest.openedAt ? formRequest.openedUserAgent : userAgent,
      },
    })

    return NextResponse.json({
      ok: true,
      request: {
        id: updated.id,
        status: updated.status,
        openedAt: updated.openedAt?.toISOString() || null,
      },
    })
  } catch (error) {
    console.error("Failed to open form request:", error)
    return NextResponse.json({ error: "Failed to open form request" }, { status: 500 })
  }
}
