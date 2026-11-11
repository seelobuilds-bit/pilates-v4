import { NextRequest, NextResponse } from "next/server"
import { emailCandidatesFilter, normalizeTypedEmail, pickExactEmailMatch } from "@/lib/exact-email-match"
import { db } from "@/lib/db"
import { randomBytes } from "crypto"
import { sendClientPasswordResetEmail } from "@/lib/email"
import {
  buildHashedPublicRateLimitKey,
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  normalizePublicEmail,
  shouldSendPasswordResetEmail,
} from "@/lib/public-request-security"
import { normalizeClientAuthReturnTo } from "@/lib/gift-claim-return"
import { buildStudioUrl } from "@/lib/studio-links"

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

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const email = normalizePublicEmail(body?.email)
    const returnTo = normalizeClientAuthReturnTo(body?.returnTo, subdomain)

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 })
    }

    const ipLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey(`booking-forgot-password:${subdomain}:ip`, request),
      limit: 6,
      windowMs: 15 * 60_000,
    })
    if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSeconds)

    const emailLimit = checkPublicRateLimit({
      key: buildHashedPublicRateLimitKey(`booking-forgot-password:${subdomain}:email`, email),
      limit: 3,
      windowMs: 60 * 60_000,
    })
    if (!emailLimit.allowed) return rateLimitResponse(emailLimit.retryAfterSeconds)

    // Find studio
    const studio = await db.studio.findUnique({
      where: { subdomain }
    })

    if (!studio) {
      // Don't reveal if studio exists
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    // Find client
    // Exact address only: `%` and `_` are not wildcards here (exact-email-match.ts).
    const exactEmail = normalizeTypedEmail(email)
    const client = exactEmail
      ? pickExactEmailMatch(
          await db.client.findMany({
            where: { studioId: studio.id, email: emailCandidatesFilter(exactEmail) },
            take: 20,
          }),
          exactEmail
        )
      : null

    if (!client) {
      // Don't reveal if client exists
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    if (!shouldSendPasswordResetEmail(client.resetTokenExpiry)) {
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    // Generate reset token
    const resetToken = randomBytes(32).toString("hex")
    const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000) // 1 hour

    // Save token
    await db.client.update({
      where: { id: client.id },
      data: { resetToken, resetTokenExpiry }
    })

    // Build reset URL
    const resetUrl = buildStudioUrl({
      subdomain,
      path: "/reset-password",
      requestOrigin: request.nextUrl.origin,
      searchParams: {
        token: resetToken,
        returnTo,
      },
    })

    // Send email
    await sendClientPasswordResetEmail(
      studio.id,
      client.email,
      resetUrl,
      client.firstName,
      studio.name
    )

    return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
  } catch (error) {
    console.error("Forgot password error:", error)
    return NextResponse.json({ error: "Failed to process request" }, { status: 500 })
  }
}
