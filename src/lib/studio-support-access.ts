import { createHash, randomBytes } from "node:crypto"
import type { NextRequest } from "next/server"
import { db } from "@/lib/db"

export const STUDIO_SUPPORT_ACCESS_COOKIE = "current-studio-support-access"
export const STUDIO_SUPPORT_ACCESS_DEFAULT_TTL_MINUTES = 30
export const STUDIO_SUPPORT_ACCESS_MAX_FAILED_ATTEMPTS = 5
export const STUDIO_SUPPORT_ACCESS_FAILED_ATTEMPT_WINDOW_MINUTES = 15

export const STUDIO_SUPPORT_EVENT = {
  started: "STARTED",
  action: "ACTION",
  ended: "ENDED",
  expired: "EXPIRED",
  revoked: "REVOKED",
  denied: "DENIED",
} as const

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export type StudioSupportRequestMeta = {
  ipAddress: string | null
  userAgent: string | null
  requestMethod: string | null
  requestPath: string | null
}

export type ActiveStudioSupportAccess = {
  id: string
  reason: string
  startedAt: Date
  expiresAt: Date
  actorUserId: string
  actorEmail: string
  studioId: string
  studioName: string
}

function clampTtlMinutes(raw: string | undefined) {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return STUDIO_SUPPORT_ACCESS_DEFAULT_TTL_MINUTES
  return Math.min(60, Math.max(5, Math.floor(parsed)))
}

export function getStudioSupportAccessTtlMinutes() {
  return clampTtlMinutes(process.env.STUDIO_SUPPORT_ACCESS_TTL_MINUTES)
}

export function createStudioSupportAccessToken() {
  return randomBytes(32).toString("base64url")
}

export function hashStudioSupportAccessToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

export function getStudioSupportAccessCookieOptions(expiresAt: Date) {
  return {
    name: STUDIO_SUPPORT_ACCESS_COOKIE,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  }
}

export function getExpiredStudioSupportAccessCookieOptions() {
  return {
    name: STUDIO_SUPPORT_ACCESS_COOKIE,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  }
}

export function extractStudioSupportRequestMeta(request: NextRequest): StudioSupportRequestMeta {
  const forwardedFor =
    request.headers.get("x-forwarded-for") ||
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    ""

  return {
    ipAddress: forwardedFor.split(",")[0]?.trim() || null,
    userAgent: request.headers.get("user-agent")?.trim().slice(0, 2000) || null,
    requestMethod: request.method || null,
    requestPath: request.nextUrl.pathname || null,
  }
}

export function isSameOriginRequest(request: NextRequest) {
  const origin = request.headers.get("origin")
  if (!origin) return true

  try {
    return new URL(origin).origin === request.nextUrl.origin
  } catch {
    return false
  }
}

export function isMutatingSupportRequest(method: string | null | undefined) {
  return Boolean(method && !SAFE_METHODS.has(method.toUpperCase()))
}

export async function resolveActiveStudioSupportAccess(input: {
  actorUserId: string
  token: string
  now?: Date
}): Promise<ActiveStudioSupportAccess | null> {
  if (!input.token) return null

  const now = input.now ?? new Date()
  const tokenHash = hashStudioSupportAccessToken(input.token)
  const access = await db.studioSupportAccessSession.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      reason: true,
      startedAt: true,
      expiresAt: true,
      endedAt: true,
      actorUserId: true,
      studioId: true,
      actor: {
        select: {
          email: true,
          role: true,
          canImpersonateStudios: true,
        },
      },
      studio: {
        select: {
          name: true,
        },
      },
    },
  })

  if (!access || access.actorUserId !== input.actorUserId || access.endedAt) return null
  if (access.actor.role !== "HQ_ADMIN" || !access.actor.canImpersonateStudios) return null

  if (access.expiresAt <= now) {
    try {
      await db.$transaction(async (tx) => {
        const ended = await tx.studioSupportAccessSession.updateMany({
          where: { id: access.id, endedAt: null },
          data: { endedAt: now, endedReason: "expired" },
        })
        if (ended.count > 0) {
          await tx.studioSupportAccessEvent.create({
            data: {
              type: STUDIO_SUPPORT_EVENT.expired,
              sessionId: access.id,
              actorUserId: access.actorUserId,
              studioId: access.studioId,
            },
          })
        }
      })
    } catch (error) {
      console.warn("Failed to record expired studio support access:", error)
    }
    return null
  }

  return {
    id: access.id,
    reason: access.reason,
    startedAt: access.startedAt,
    expiresAt: access.expiresAt,
    actorUserId: access.actorUserId,
    actorEmail: access.actor.email,
    studioId: access.studioId,
    studioName: access.studio.name,
  }
}

export async function recordStudioSupportAction(
  access: ActiveStudioSupportAccess,
  meta: StudioSupportRequestMeta
) {
  if (!isMutatingSupportRequest(meta.requestMethod)) return

  await db.studioSupportAccessEvent.create({
    data: {
      type: STUDIO_SUPPORT_EVENT.action,
      requestMethod: meta.requestMethod?.toUpperCase() || null,
      requestPath: meta.requestPath,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadataJson: { fullAccess: true },
      sessionId: access.id,
      actorUserId: access.actorUserId,
      studioId: access.studioId,
    },
  })
}

export async function countRecentStudioSupportDenials(actorUserId: string, now = new Date()) {
  const windowStart = new Date(
    now.getTime() - STUDIO_SUPPORT_ACCESS_FAILED_ATTEMPT_WINDOW_MINUTES * 60_000
  )
  return db.studioSupportAccessEvent.count({
    where: {
      actorUserId,
      type: STUDIO_SUPPORT_EVENT.denied,
      createdAt: { gte: windowStart },
    },
  })
}
