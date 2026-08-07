import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getBaseSession } from "@/lib/session"
import {
  STUDIO_SUPPORT_ACCESS_COOKIE,
  STUDIO_SUPPORT_EVENT,
  extractStudioSupportRequestMeta,
  getExpiredStudioSupportAccessCookieOptions,
  hashStudioSupportAccessToken,
  isSameOriginRequest,
} from "@/lib/studio-support-access"

export const dynamic = "force-dynamic"

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 })
  }

  const baseSession = await getBaseSession()
  if (!baseSession?.user?.id || baseSession.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const token = request.cookies.get(STUDIO_SUPPORT_ACCESS_COOKIE)?.value || ""
  const response = NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } }
  )
  response.cookies.set(getExpiredStudioSupportAccessCookieOptions())
  if (!token) return response

  const tokenHash = hashStudioSupportAccessToken(token)
  const access = await db.studioSupportAccessSession.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      actorUserId: true,
      studioId: true,
      expiresAt: true,
      endedAt: true,
    },
  })
  if (!access || access.actorUserId !== baseSession.user.id || access.endedAt) {
    return response
  }

  const now = new Date()
  const eventType = access.expiresAt <= now ? STUDIO_SUPPORT_EVENT.expired : STUDIO_SUPPORT_EVENT.ended
  const meta = extractStudioSupportRequestMeta(request)

  await db.$transaction(async (tx) => {
    const ended = await tx.studioSupportAccessSession.updateMany({
      where: {
        id: access.id,
        actorUserId: baseSession.user.id,
        endedAt: null,
      },
      data: {
        endedAt: now,
        endedReason: eventType === STUDIO_SUPPORT_EVENT.expired ? "expired" : "user_exit",
      },
    })
    if (ended.count > 0) {
      await tx.studioSupportAccessEvent.create({
        data: {
          type: eventType,
          requestMethod: meta.requestMethod,
          requestPath: meta.requestPath,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          sessionId: access.id,
          actorUserId: access.actorUserId,
          studioId: access.studioId,
        },
      })
    }
  })

  return response
}
