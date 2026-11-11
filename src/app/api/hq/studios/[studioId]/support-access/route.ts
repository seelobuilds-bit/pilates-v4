import bcrypt from "bcryptjs"
import { isRetiredPassword } from "@/lib/retired-default-passwords"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getBaseSession } from "@/lib/session"
import {
  STUDIO_SUPPORT_ACCESS_MAX_FAILED_ATTEMPTS,
  STUDIO_SUPPORT_EVENT,
  countRecentStudioSupportDenials,
  createStudioSupportAccessToken,
  extractStudioSupportRequestMeta,
  getStudioSupportAccessCookieOptions,
  getStudioSupportAccessTtlMinutes,
  hashStudioSupportAccessToken,
  isSameOriginRequest,
} from "@/lib/studio-support-access"

export const dynamic = "force-dynamic"

function normalizeReason(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 500) : ""
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 })
  }

  const baseSession = await getBaseSession()
  if (!baseSession?.user?.id || baseSession.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { studioId } = await params
  const [actor, studio] = await Promise.all([
    db.user.findUnique({
      where: { id: baseSession.user.id },
      select: {
        id: true,
        email: true,
        password: true,
        role: true,
        canImpersonateStudios: true,
      },
    }),
    db.studio.findUnique({
      where: { id: studioId },
      select: { id: true, name: true },
    }),
  ])

  if (!actor || actor.role !== "HQ_ADMIN" || !actor.canImpersonateStudios) {
    return NextResponse.json({ error: "Studio support access is not enabled for this account" }, { status: 403 })
  }
  if (!studio) {
    return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  }

  const recentDenials = await countRecentStudioSupportDenials(actor.id)
  if (recentDenials >= STUDIO_SUPPORT_ACCESS_MAX_FAILED_ATTEMPTS) {
    return NextResponse.json(
      { error: "Too many failed confirmations. Wait 15 minutes and try again." },
      { status: 429 }
    )
  }

  const body = await request.json().catch(() => null)
  const password = body && typeof body.password === "string" ? body.password : ""
  const reason = normalizeReason(body?.reason)

  if (reason.length < 10) {
    return NextResponse.json(
      { error: "Enter a support reason of at least 10 characters" },
      { status: 400 }
    )
  }
  if (!password || !actor.password || isRetiredPassword(password) || !(await bcrypt.compare(password, actor.password))) {
    const meta = extractStudioSupportRequestMeta(request)
    await db.studioSupportAccessEvent.create({
      data: {
        type: STUDIO_SUPPORT_EVENT.denied,
        requestMethod: meta.requestMethod,
        requestPath: meta.requestPath,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadataJson: { reason: "password_verification_failed" },
        actorUserId: actor.id,
        studioId: studio.id,
      },
    })
    return NextResponse.json({ error: "Password confirmation failed" }, { status: 403 })
  }

  const now = new Date()
  const ttlMinutes = getStudioSupportAccessTtlMinutes()
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000)
  const token = createStudioSupportAccessToken()
  const tokenHash = hashStudioSupportAccessToken(token)
  const meta = extractStudioSupportRequestMeta(request)

  const access = await db.$transaction(async (tx) => {
    const previous = await tx.studioSupportAccessSession.findMany({
      where: {
        actorUserId: actor.id,
        endedAt: null,
      },
      select: { id: true, studioId: true },
    })

    if (previous.length > 0) {
      await tx.studioSupportAccessSession.updateMany({
        where: {
          id: { in: previous.map((entry) => entry.id) },
          endedAt: null,
        },
        data: {
          endedAt: now,
          endedReason: "superseded",
        },
      })
      for (const entry of previous) {
        await tx.studioSupportAccessEvent.create({
          data: {
            type: STUDIO_SUPPORT_EVENT.revoked,
            requestMethod: meta.requestMethod,
            requestPath: meta.requestPath,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            metadataJson: { reason: "superseded" },
            sessionId: entry.id,
            actorUserId: actor.id,
            studioId: entry.studioId,
          },
        })
      }
    }

    const created = await tx.studioSupportAccessSession.create({
      data: {
        tokenHash,
        reason,
        startedAt: now,
        expiresAt,
        actorUserId: actor.id,
        studioId: studio.id,
      },
    })
    await tx.studioSupportAccessEvent.create({
      data: {
        type: STUDIO_SUPPORT_EVENT.started,
        requestMethod: meta.requestMethod,
        requestPath: meta.requestPath,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadataJson: {
          fullAccess: true,
          expiresAt: expiresAt.toISOString(),
        },
        sessionId: created.id,
        actorUserId: actor.id,
        studioId: studio.id,
      },
    })
    return created
  })

  const response = NextResponse.json(
    {
      ok: true,
      supportAccess: {
        id: access.id,
        studioId: studio.id,
        studioName: studio.name,
        expiresAt: access.expiresAt.toISOString(),
        fullAccess: true,
      },
      redirectTo: "/studio",
    },
    {
      headers: { "Cache-Control": "no-store" },
    }
  )
  response.cookies.set({
    ...getStudioSupportAccessCookieOptions(expiresAt),
    value: token,
  })
  return response
}
