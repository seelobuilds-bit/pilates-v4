import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import {
  extractFormAuditRequestMeta,
  recordClientFormAuditEvent,
  shouldRecordClientFormOpenedEvent,
} from "@/lib/client-form-audit"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildPublicRateLimitKey, checkPublicRateLimit, isSameOriginPost } from "@/lib/public-request-security"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    if (!isSameOriginPost(request)) {
      return NextResponse.json({ error: "Cross-origin form requests are not allowed" }, { status: 403 })
    }
    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("form-open", request),
      limit: 60,
      windowMs: 60_000,
    })
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many form requests. Try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        }
      )
    }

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
        clientId: true,
        templateId: true,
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

    const { ipAddress, userAgent } = extractFormAuditRequestMeta(request)
    const shouldRecordOpen = shouldRecordClientFormOpenedEvent(formRequest.openedAt)

    const updated = await db.clientFormRequest.update({
      where: { id: formRequest.id },
      data: {
        status: formRequest.status === "COMPLETED" ? "COMPLETED" : "OPENED",
        openedAt: formRequest.openedAt || new Date(),
        openedIpAddress: formRequest.openedAt ? formRequest.openedIpAddress : ipAddress,
        openedUserAgent: formRequest.openedAt ? formRequest.openedUserAgent : userAgent,
      },
    })

    if (shouldRecordOpen) {
      await recordClientFormAuditEvent({
        type: "REQUEST_OPENED",
        studioId: formRequest.studioId,
        clientId: formRequest.clientId,
        templateId: formRequest.templateId,
        requestId: formRequest.id,
        ipAddress,
        userAgent,
        metadata: {
          previousStatus: formRequest.status,
          nextStatus: updated.status,
          openedAt: updated.openedAt?.toISOString() || null,
        },
      })
    }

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
