import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import { isRetiredPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"
import { buildPublicRateLimitKey, checkPublicRateLimit } from "@/lib/public-request-security"
import { markLaunchSetupCompleted } from "@/lib/reformed-launch-emails"
import { parseStaffResetToken, staffResetTokenLookupValues } from "@/lib/staff-reset-token"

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

export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("platform-reset-password:ip", request),
      limit: 20,
      windowMs: 15 * 60_000,
    })
    if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds)

    const body = await request.json()
    const rawToken = body?.token
    const password = typeof body?.password === "string" ? body.password : ""
    const mode = body?.mode === "setup" ? "setup" : "reset"

    if (!rawToken || !password) {
      return NextResponse.json({ error: "Token and password are required" }, { status: 400 })
    }

    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
    }
    if (password.length > 128) {
      return NextResponse.json({ error: "Password must be 128 characters or fewer" }, { status: 400 })
    }
    if (isRetiredPassword(password)) {
      return NextResponse.json({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
    }

    // Only a plain token string is looked up, so a crafted value can never match someone else's link.
    const token = parseStaffResetToken(rawToken)
    if (!token) {
      return NextResponse.json({ error: "Invalid or expired reset link" }, { status: 400 })
    }

    // Find user by reset token
    const user = await db.user.findFirst({
      where: {
        resetToken: { in: staffResetTokenLookupValues(token) },
        resetTokenExpiry: { gt: new Date() }
      },
      include: {
        teacher: {
          select: {
            id: true,
            studio: { select: { subdomain: true } },
          },
        },
      },
    })

    if (!user) {
      return NextResponse.json({ error: "Invalid or expired reset link" }, { status: 400 })
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12)

    // Update password and clear token
    await db.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        resetToken: null,
        resetTokenExpiry: null
      }
    })

    if (mode === "setup" && user.role === "TEACHER" && user.teacher?.studio.subdomain === "reformed") {
      await markLaunchSetupCompleted({ audience: "TEACHER", targetId: user.id })
      return NextResponse.json({
        message: "Password set successfully",
        email: user.email,
        redirectTo: "/teacher",
      })
    }

    // The email is only needed to sign a new teacher straight in after setup.
    return NextResponse.json({
      message: "Password reset successfully",
      ...(mode === "setup" ? { email: user.email } : {}),
      redirectTo: "/login",
    })
  } catch (error) {
    console.error("Reset password error:", error)
    return NextResponse.json({ error: "Failed to reset password" }, { status: 500 })
  }
}
