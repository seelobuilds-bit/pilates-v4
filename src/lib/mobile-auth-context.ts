import { extractBearerToken, verifyMobileToken, type MobileTokenPayload } from "./mobile-auth"
import { fetchStudioBrandingSummary, type StudioBrandingSummary } from "./studio-read-models"
import { db } from "./db"

export type MobileTokenContext =
  | {
      ok: true
      decoded: MobileTokenPayload
    }
  | {
      ok: false
      reason: "missing_token" | "invalid_token"
    }

export type MobileStudioAuthContext =
  | {
      ok: true
      decoded: MobileTokenPayload
      studio: StudioBrandingSummary
    }
  | {
      ok: false
      reason: "missing_token" | "invalid_token" | "studio_not_found"
    }

export function resolveMobileTokenContext(
  authorizationHeader: string | null
): MobileTokenContext {
  const token = extractBearerToken(authorizationHeader)
  if (!token) {
    return { ok: false, reason: "missing_token" }
  }

  const decoded = verifyMobileToken(token)
  if (!decoded) {
    return { ok: false, reason: "invalid_token" }
  }

  return {
    ok: true,
    decoded,
  }
}

export async function resolveMobileStudioAuthContext(
  authorizationHeader: string | null
): Promise<MobileStudioAuthContext> {
  const auth = resolveMobileTokenContext(authorizationHeader)
  if (!auth.ok) {
    return auth
  }

  const studio = await fetchStudioBrandingSummary(auth.decoded.studioId)
  if (!studio || studio.subdomain !== auth.decoded.studioSubdomain) {
    return { ok: false, reason: "studio_not_found" }
  }

  if (auth.decoded.actorType === "USER" && auth.decoded.role === "TEACHER") {
    // App sessions last 30 days, so a removed or deactivated teacher is cut off here.
    const teacher = auth.decoded.teacherId
      ? await db.teacher.findFirst({
          where: {
            id: auth.decoded.teacherId,
            userId: auth.decoded.sub,
            studioId: studio.id,
            isActive: true,
          },
          select: { id: true },
        })
      : null
    if (!teacher) {
      return { ok: false, reason: "invalid_token" }
    }
  }

  if (auth.decoded.actorType === "CLIENT") {
    const clientId = auth.decoded.clientId || auth.decoded.sub
    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: studio.id,
        isActive: true,
      },
      select: { id: true },
    })
    if (!client) {
      return { ok: false, reason: "invalid_token" }
    }
  }

  return {
    ok: true,
    decoded: auth.decoded,
    studio,
  }
}
