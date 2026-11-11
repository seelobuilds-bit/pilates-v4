import { NextRequest } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  isTemporaryClientPasswordHash,
  unwrapTemporaryClientPasswordHash,
} from "@/lib/client-one-time-password"
import { privateJson } from "@/lib/private-api-response"
import {
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  isSameOriginPost,
} from "@/lib/public-request-security"
import { isRetiredDefaultClientPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params

  try {
    if (!isSameOriginPost(request)) {
      return privateJson({ error: "Invalid request origin" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) {
      return privateJson({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      )
    }

    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey(`booking-change-password:${subdomain}:${decoded.clientId}`, request),
      limit: 10,
      windowMs: 15 * 60_000,
    })
    if (!rateLimit.allowed) {
      return privateJson(
        { error: "Too many password attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        }
      )
    }

    const body = await request.json().catch(() => null)
    const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : ""
    const newPassword = typeof body?.newPassword === "string" ? body.newPassword : ""

    if (!currentPassword || !newPassword) {
      return privateJson({ error: "Current and new passwords are required" }, { status: 400 })
    }
    if (newPassword.length < 8) {
      return privateJson({ error: "New password must be at least 8 characters" }, { status: 400 })
    }
    // The retired shared starting password is never accepted, as the current or the new password.
    if (isRetiredDefaultClientPassword(currentPassword)) {
      return privateJson({ error: "Current password is incorrect" }, { status: 400 })
    }
    if (isRetiredDefaultClientPassword(newPassword)) {
      return privateJson({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
    }
    if (currentPassword.length > 128 || newPassword.length > 128) {
      return privateJson({ error: "Passwords must be 128 characters or fewer" }, { status: 400 })
    }

    const client = await db.client.findFirst({
      where: {
        id: decoded.clientId,
        studioId: studio.id,
        isActive: true,
      },
      select: { id: true, password: true },
    })
    if (!client?.password) {
      return privateJson({ error: "Please use Forgot password to create a password first." }, { status: 400 })
    }

    const currentHash = isTemporaryClientPasswordHash(client.password)
      ? unwrapTemporaryClientPasswordHash(client.password)
      : client.password
    if (!(await bcrypt.compare(currentPassword, currentHash))) {
      return privateJson({ error: "Current password is incorrect" }, { status: 400 })
    }
    if (await bcrypt.compare(newPassword, currentHash)) {
      return privateJson({ error: "Choose a new password that is different from your current password" }, { status: 400 })
    }

    const password = await bcrypt.hash(newPassword, 12)
    await db.client.update({
      where: { id: client.id },
      data: {
        password,
        resetToken: null,
        resetTokenExpiry: null,
      },
    })

    return privateJson({ message: "Password changed successfully" })
  } catch (error) {
    console.error("Change client password error:", error)
    return privateJson({ error: "We couldn't change your password. Please try again." }, { status: 500 })
  }
}
