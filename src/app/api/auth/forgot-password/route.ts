import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendPlatformPasswordResetEmail } from "@/lib/email"
import {
  buildHashedPublicRateLimitKey,
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  normalizePublicEmail,
  shouldSendPasswordResetEmail,
} from "@/lib/public-request-security"
import { getAppBaseUrl } from "@/lib/studio-links"
import { createStaffResetToken } from "@/lib/staff-reset-token"

const GENERIC_RESET_MESSAGE = "If an account exists, you will receive a reset link."
const RATE_LIMIT_MESSAGE = "Too many reset requests. Please try again later."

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
    const body = await request.json()
    const email = normalizePublicEmail(body?.email)

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 })
    }

    const ipLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("platform-forgot-password:ip", request),
      limit: 6,
      windowMs: 15 * 60_000,
    })
    if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSeconds)

    const emailLimit = checkPublicRateLimit({
      key: buildHashedPublicRateLimitKey("platform-forgot-password:email", email),
      limit: 3,
      windowMs: 60 * 60_000,
    })
    if (!emailLimit.allowed) return rateLimitResponse(emailLimit.retryAfterSeconds)

    // Find user
    const user = await db.user.findUnique({
      where: { email }
    })

    if (!user) {
      // Don't reveal if user exists - always return success message
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    if (!shouldSendPasswordResetEmail(user.resetTokenExpiry)) {
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    // Generate reset token
    const { token: resetToken, storedToken } = createStaffResetToken()
    const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000) // 1 hour

    // Save only the hashed token; the raw one goes in the email
    await db.user.update({
      where: { id: user.id },
      data: { resetToken: storedToken, resetTokenExpiry }
    })

    // Build reset URL
    const baseUrl = getAppBaseUrl(request.nextUrl.origin)
    const resetUrl = `${baseUrl}/reset-password?token=${resetToken}`

    // Send email
    await sendPlatformPasswordResetEmail(
      user.email,
      resetUrl,
      user.firstName
    )

    return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
  } catch (error) {
    console.error("Forgot password error:", error)
    return NextResponse.json({ error: "Failed to process request" }, { status: 500 })
  }
}

