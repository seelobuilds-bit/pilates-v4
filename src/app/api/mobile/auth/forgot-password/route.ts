import { randomBytes } from "crypto"
import { NextRequest, NextResponse } from "next/server"

import { db } from "@/lib/db"
import { sendClientPasswordResetEmail, sendPlatformPasswordResetEmail } from "@/lib/email"
import {
  buildHashedPublicRateLimitKey,
  buildPublicRateLimitKey,
  checkPublicRateLimit,
  normalizePublicEmail,
  shouldSendPasswordResetEmail,
} from "@/lib/public-request-security"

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
    const studioSubdomain = String(body?.studioSubdomain || "")
      .trim()
      .toLowerCase()

    if (!email || !studioSubdomain) {
      return NextResponse.json({ error: "email and studioSubdomain are required" }, { status: 400 })
    }

    const ipLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey(`mobile-forgot-password:${studioSubdomain}:ip`, request),
      limit: 6,
      windowMs: 15 * 60_000,
    })
    if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSeconds)

    const emailLimit = checkPublicRateLimit({
      key: buildHashedPublicRateLimitKey(`mobile-forgot-password:${studioSubdomain}:email`, email),
      limit: 3,
      windowMs: 60 * 60_000,
    })
    if (!emailLimit.allowed) return rateLimitResponse(emailLimit.retryAfterSeconds)

    const studio = await db.studio.findUnique({
      where: { subdomain: studioSubdomain },
      select: { id: true, name: true, subdomain: true },
    })

    if (!studio) {
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    const baseUrl = process.env.NEXTAUTH_URL || "http://localhost:3000"
    const resetToken = randomBytes(32).toString("hex")
    const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000)

    const user = await db.user.findUnique({
      where: { email },
      include: {
        ownedStudio: { select: { id: true } },
        teacher: { select: { studioId: true } },
      },
    })
    const isOwnerForStudio = user?.role === "OWNER" && user.ownedStudio?.id === studio.id
    const isTeacherForStudio = user?.role === "TEACHER" && user.teacher?.studioId === studio.id

    if (user && (isOwnerForStudio || isTeacherForStudio)) {
      if (!shouldSendPasswordResetEmail(user.resetTokenExpiry)) {
        return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
      }

      await db.user.update({
        where: { id: user.id },
        data: { resetToken, resetTokenExpiry },
      })

      await sendPlatformPasswordResetEmail(
        user.email,
        `${baseUrl}/reset-password?token=${resetToken}`,
        user.firstName
      )

      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    const client = await db.client.findFirst({
      where: {
        studioId: studio.id,
        email: {
          equals: email,
          mode: "insensitive",
        },
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        resetTokenExpiry: true,
      },
    })

    if (!client) {
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    if (!shouldSendPasswordResetEmail(client.resetTokenExpiry)) {
      return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
    }

    await db.client.update({
      where: { id: client.id },
      data: { resetToken, resetTokenExpiry },
    })

    await sendClientPasswordResetEmail(
      studio.id,
      client.email,
      `${baseUrl}/${studio.subdomain}/reset-password?token=${resetToken}`,
      client.firstName,
      studio.name
    )

    return NextResponse.json({ message: GENERIC_RESET_MESSAGE })
  } catch (error) {
    console.error("Mobile forgot password error:", error)
    return NextResponse.json({ error: "Failed to process request" }, { status: 500 })
  }
}
