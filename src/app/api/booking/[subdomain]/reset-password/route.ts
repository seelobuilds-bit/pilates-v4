import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { createClientToken, isJWTConfigured } from "@/lib/client-auth"
import { markLaunchSetupCompleted } from "@/lib/reformed-launch-emails"
import { buildPublicRateLimitKey, checkPublicRateLimit } from "@/lib/public-request-security"
import { normalizeGiftClaimReturnTo } from "@/lib/gift-claim-return"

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
    const { token, password, mode } = body
    const returnTo = normalizeGiftClaimReturnTo(body?.returnTo, subdomain)

    if (!token || !password) {
      return NextResponse.json({ error: "Token and password are required" }, { status: 400 })
    }

    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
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
      return NextResponse.json({ error: "Invalid or expired reset link" }, { status: 400 })
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12)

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

    if (mode === "setup" || returnTo) {
      if (!isJWTConfigured()) {
        return NextResponse.json({ error: "Password saved, but client auto-login is not configured" }, { status: 500 })
      }

      const sessionToken = createClientToken({
        clientId: client.id,
        studioId: studio.id,
        email: client.email,
      })
      if (!sessionToken) {
        return NextResponse.json({ error: "Password saved, but failed to create session" }, { status: 500 })
      }

      const cookieStore = await cookies()
      cookieStore.set(`client_token_${studio.subdomain}`, sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 7,
      })

      return NextResponse.json({
        message: mode === "setup" ? "Password set successfully" : "Password reset successfully",
        redirectTo: returnTo || `/${studio.subdomain}/account`,
        token: sessionToken,
      })
    }

    return NextResponse.json({ message: "Password reset successfully", redirectTo: `/${studio.subdomain}/account` })
  } catch (error) {
    console.error("Reset password error:", error)
    return NextResponse.json({ error: "Failed to reset password" }, { status: 500 })
  }
}
