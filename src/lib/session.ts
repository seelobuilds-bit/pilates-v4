import { getServerSession } from "next-auth"
import { cache } from "react"
import { cookies, headers } from "next/headers"
import { authOptions } from "./auth"
import { db } from "./db"
import { isActiveTeacherSession } from "./teacher-session-access"
import { mobileOwnerSessionOverride } from "./mobile-owner-session"
import {
  STUDIO_SUPPORT_ACCESS_COOKIE,
  isMutatingSupportRequest,
  recordStudioSupportAction,
  resolveActiveStudioSupportAccess,
} from "./studio-support-access"

export const getBaseSession = cache(async function getBaseSession() {
  // A phone-app route that has already checked the owner's app login (mobile-owner-session.ts).
  const appOwner = mobileOwnerSessionOverride()
  if (appOwner) return appOwner
  const session = await getServerSession(authOptions)
  if (session?.user?.role !== "TEACHER") return session

  // Teacher sessions last up to 30 days, so check on every request that the teacher is still
  // active at that studio. A removed or deactivated teacher is treated as signed out.
  const teacher = session.user.teacherId && session.user.id
    ? await db.teacher.findFirst({
        where: { id: session.user.teacherId, userId: session.user.id, isActive: true },
        select: { id: true, studioId: true },
      })
    : null
  return isActiveTeacherSession(session.user, teacher) ? session : null
})

export const getSession = cache(async function getSession() {
  const baseSession = await getBaseSession()
  if (!baseSession?.user?.id || baseSession.user.role !== "HQ_ADMIN") {
    return baseSession
  }

  const cookieStore = await cookies()
  const token = cookieStore.get(STUDIO_SUPPORT_ACCESS_COOKIE)?.value || ""
  if (!token) return baseSession

  const access = await resolveActiveStudioSupportAccess({
    actorUserId: baseSession.user.id,
    token,
  })
  if (!access) return baseSession

  const headerStore = await headers()
  const requestMethod = headerStore.get("x-current-request-method")
  const requestPath = headerStore.get("x-current-request-path")

  if (isMutatingSupportRequest(requestMethod)) {
    const forwardedFor =
      headerStore.get("x-forwarded-for") ||
      headerStore.get("cf-connecting-ip") ||
      headerStore.get("x-real-ip") ||
      ""
    await recordStudioSupportAction(access, {
      ipAddress: forwardedFor.split(",")[0]?.trim() || null,
      userAgent: headerStore.get("user-agent")?.trim().slice(0, 2000) || null,
      requestMethod,
      requestPath,
    })
  }

  return {
    ...baseSession,
    user: {
      ...baseSession.user,
      role: "OWNER",
      studioId: access.studioId,
      studioName: access.studioName,
      teacherId: null,
      isDemoSession: false,
      supportAccess: {
        sessionId: access.id,
        actorUserId: access.actorUserId,
        actorEmail: access.actorEmail,
        studioId: access.studioId,
        studioName: access.studioName,
        reason: access.reason,
        startedAt: access.startedAt.toISOString(),
        expiresAt: access.expiresAt.toISOString(),
        fullAccess: true as const,
      },
    },
  }
})

export async function getCurrentUser() {
  const session = await getSession()
  return session?.user
}
