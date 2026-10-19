import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { getMobileTokenTtlSeconds, isMobileAuthConfigured, signMobileToken } from "@/lib/mobile-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import {
  isTemporaryClientPasswordHash,
  unwrapTemporaryClientPasswordHash,
} from "@/lib/client-one-time-password"
import { clearLoginFailures, isLoginAttemptBlocked, recordLoginFailure } from "@/lib/login-attempt-guard"
import { loginAttemptKeys, loginRequestIp } from "@/lib/login-attempt-limits"
import { LOGIN_RATE_LIMITED_ERROR, LOGIN_RATE_LIMITED_MESSAGE } from "@/lib/login-attempt-messages"

function unauthorized() {
  return NextResponse.json({ error: "Invalid email or password" }, { status: 401 })
}

export async function POST(request: NextRequest) {
  try {
    if (!isMobileAuthConfigured()) {
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 })
    }

    const body = await request.json()
    const email = String(body?.email || "")
      .trim()
      .toLowerCase()
    const password = String(body?.password || "")
    const studioSubdomain = String(body?.studioSubdomain || "")
      .trim()
      .toLowerCase()

    if (!email || !password || !studioSubdomain) {
      return NextResponse.json(
        { error: "email, password, and studioSubdomain are required" },
        { status: 400 }
      )
    }

    const attemptKeys = loginAttemptKeys({ email, ip: loginRequestIp(request.headers) })
    if (await isLoginAttemptBlocked(attemptKeys)) {
      return NextResponse.json(
        { error: LOGIN_RATE_LIMITED_MESSAGE, code: LOGIN_RATE_LIMITED_ERROR },
        { status: 429, headers: { "Retry-After": "900" } }
      )
    }

    const studio = await db.studio.findUnique({
      where: { subdomain: studioSubdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        stripeCurrency: true,
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const user = await db.user.findUnique({
      where: { email },
      include: {
        ownedStudio: true,
        teacher: true,
      },
    })

    const staffPasswordValid = Boolean(user?.password && (await bcrypt.compare(password, user.password)))
    if (user && staffPasswordValid) {
      const isOwnerForStudio = user.role === "OWNER" && user.ownedStudio?.id === studio.id
      const isTeacherForStudio =
        user.role === "TEACHER" && user.teacher?.studioId === studio.id && user.teacher.isActive

      if (isOwnerForStudio || isTeacherForStudio) {
        const role = isOwnerForStudio ? "OWNER" : "TEACHER"
        const token = signMobileToken({
          sub: user.id,
          actorType: "USER",
          role,
          studioId: studio.id,
          studioSubdomain: studio.subdomain,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          teacherId: user.teacher?.id || null,
          clientId: null,
        })

        if (!token) {
          return NextResponse.json({ error: "Failed to create session" }, { status: 500 })
        }

        await clearLoginFailures(email)
        return privateJson({
          token,
          expiresIn: getMobileTokenTtlSeconds(),
          user: {
            id: user.id,
            role,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            studio: {
              id: studio.id,
              name: studio.name,
              subdomain: studio.subdomain,
              primaryColor: studio.primaryColor,
              currency: studio.stripeCurrency,
            },
          },
        })
      }
    }

    const client = await db.client.findFirst({
      where: {
        email,
        studioId: studio.id,
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        password: true,
        firstName: true,
        lastName: true,
        credits: true,
        resetToken: true,
        resetTokenExpiry: true,
      },
    })

    // A right staff password for a studio they don't work at isn't a guess, so it isn't counted.
    if (!client?.password) {
      if (!staffPasswordValid) await recordLoginFailure(attemptKeys)
      return unauthorized()
    }

    const hasTemporaryPassword = isTemporaryClientPasswordHash(client.password)
    const clientPasswordHash = hasTemporaryPassword ? unwrapTemporaryClientPasswordHash(client.password) : client.password
    const isClientPasswordValid = await bcrypt.compare(password, clientPasswordHash)
    if (!isClientPasswordValid) {
      if (!staffPasswordValid) await recordLoginFailure(attemptKeys)
      return unauthorized()
    }
    await clearLoginFailures(email)

    if (hasTemporaryPassword) {
      if (!client.resetToken || !client.resetTokenExpiry || client.resetTokenExpiry <= new Date()) {
        return unauthorized()
      }

      return NextResponse.json(
        {
          error: "Please create a new password before signing in. Your temporary password remains valid until setup succeeds.",
          requiresPasswordReset: true,
          redirectTo: `/${studio.subdomain}/reset-password?token=${encodeURIComponent(client.resetToken)}&mode=setup`,
        },
        { status: 403 }
      )
    }

    const token = signMobileToken({
      sub: client.id,
      actorType: "CLIENT",
      role: "CLIENT",
      studioId: studio.id,
      studioSubdomain: studio.subdomain,
      email: client.email,
      firstName: client.firstName,
      lastName: client.lastName,
      teacherId: null,
      clientId: client.id,
    })

    if (!token) {
      return NextResponse.json({ error: "Failed to create session" }, { status: 500 })
    }

    const creditSummary = await getClientCreditSummary(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
    })
    const creditSnapshot = createClientCreditSnapshot(creditSummary)

    return privateJson({
      token,
      expiresIn: getMobileTokenTtlSeconds(),
      user: {
        id: client.id,
        role: "CLIENT",
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        ...clientCreditResponseFields(creditSnapshot),
        studio: {
          id: studio.id,
          name: studio.name,
          subdomain: studio.subdomain,
          primaryColor: studio.primaryColor,
          currency: studio.stripeCurrency,
        },
      },
    })
  } catch (error) {
    console.error("Mobile login error:", error)
    return NextResponse.json({ error: "Failed to login" }, { status: 500 })
  }
}
