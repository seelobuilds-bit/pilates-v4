import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { createClientToken, isJWTConfigured } from "@/lib/client-auth"
import { markLaunchSetupCompleted } from "@/lib/reformed-launch-emails"
import { buildPublicRateLimitKey, checkPublicRateLimit } from "@/lib/public-request-security"
import { normalizeClientAuthReturnTo } from "@/lib/gift-claim-return"
import { isRetiredDefaultClientPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"

const RATE_LIMIT_MESSAGE = "Too many reset attempts. Please try again later."

function rateLimitResponse(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: RATE_LIMIT_MESSAGE },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }
  )
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey(`booking-reset-password:${subdomain}:ip`, request),
      limit: 20,
      windowMs: 15 * 60_000,
    })
    if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds)

    const body = await request.json()
    const token = typeof body?.token === "string" ? body.token.trim() : ""
    const password = typeof body?.password === "string" ? body.password : ""
    const mode = body?.mode === "setup" ? "setup" : "reset"
    const returnTo = normalizeClientAuthReturnTo(body?.returnTo, subdomain)

    if (!token || !password) {
      return NextResponse.json({ error: "Token and password are required" }, { status: 400 })
    }

    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
    }
    if (password.length > 128) {
      return NextResponse.json({ error: "Password must be 128 characters or fewer" }, { status: 400 })
    }
    if (isRetiredDefaultClientPassword(password)) {
      return NextResponse.json({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
    }

    // Find studio
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, subdomain: true }
    })

    if (!studio) {
      return NextResponse.json({ error: "Invalid reset link" }, { status: 400 })
    }

    // Find client by reset token
    const client = await db.client.findFirst({
      where: {
        studioId: studio.id,
        resetToken: token,
        resetTokenExpiry: { gt: new Date() }
      }
    })

    if (!client) {
      return NextResponse.json(
        {
          error: "This reset link is invalid, expired, or has already been used. Try signing in with your new password, or request a new link.",
          code: "RESET_TOKEN_INVALID",
        },
        { status: 400 }
      )
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12)
    const sessionToken = isJWTConfigured()
      ? createClientToken({
          clientId: client.id,
          studioId: studio.id,
          email: client.email,
        })
      : null

    // Update password and clear token
    await db.client.update({
      where: { id: client.id },
      data: {
        password: hashedPassword,
        resetToken: null,
        resetTokenExpiry: null
      }
    })

    if (mode === "setup") {
      await markLaunchSetupCompleted({ audience: "CLIENT", targetId: client.id }).catch((trackingError) => {
        console.error("[BOOKING] Password setup saved but launch audit update failed:", trackingError)
      })
    }

    if (sessionToken) {
      try {
        const cookieStore = await cookies()
        cookieStore.set(`client_token_${studio.subdomain}`, sessionToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: 60 * 60 * 24 * 7,
        })
      } catch (sessionError) {
        console.error("[BOOKING] Password saved but the client session cookie could not be set:", sessionError)
      }
    }

    return NextResponse.json({
      message: mode === "setup" ? "Password set successfully" : "Password reset successfully",
      redirectTo: returnTo || `/${studio.subdomain}/account`,
      requiresSignIn: !sessionToken,
      ...(sessionToken ? { token: sessionToken } : {}),
    })
  } catch (error) {
    console.error("Reset password error:", error)
    return NextResponse.json({ error: "Failed to reset password" }, { status: 500 })
  }
}
