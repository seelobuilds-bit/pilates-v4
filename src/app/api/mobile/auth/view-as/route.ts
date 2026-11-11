import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { signMobileToken } from "@/lib/mobile-auth"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import {
  MOBILE_VIEW_AS_NO_LINKED_ACCOUNT,
  MOBILE_VIEW_AS_TOKEN_TTL_SECONDS,
  canStartMobileViewAs,
  parseMobileViewAsRequest,
} from "@/lib/mobile-view-as"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { clientCreditResponseFields, createClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import { isTemporaryClientPasswordHash } from "@/lib/client-one-time-password"
import { privateJson } from "@/lib/private-api-response"
import { recordLoginSuccess, registerLoginAttempt } from "@/lib/login-attempt-guard"
import { loginAttemptKeys, loginRequestIp } from "@/lib/login-attempt-limits"
import { LOGIN_RATE_LIMITED_ERROR, LOGIN_RATE_LIMITED_MESSAGE } from "@/lib/login-attempt-messages"
import { isRetiredDefaultClientPassword } from "@/lib/retired-default-passwords"

// Opens the teacher or member side of the app for a studio owner. See src/lib/mobile-view-as.ts.

// 403, not 401: the owner's own login is fine, so the apps must not treat this as "signed out".
function wrongDetails() {
  return NextResponse.json({ error: "Those details don't match an account at your studio" }, { status: 403 })
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return NextResponse.json({ error: "Sign in again to switch view" }, { status: 401 })
    }
    if (!canStartMobileViewAs(auth.decoded)) {
      return NextResponse.json({ error: "Only the studio owner can switch view" }, { status: 403 })
    }

    const studio = await db.studio.findFirst({
      where: { id: auth.studio.id, ownerId: auth.decoded.sub },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        stripeCurrency: true,
        locationScopedCreditsEnabled: true,
        owner: { select: { id: true, email: true } },
      },
    })
    if (!studio) {
      return NextResponse.json({ error: "Only the studio owner can switch view" }, { status: 403 })
    }

    const parsed = parseMobileViewAsRequest(await request.json().catch(() => null))
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 })
    }

    const studioSummary = {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      primaryColor: studio.primaryColor,
      currency: studio.stripeCurrency,
    }

    let attemptKeys: ReturnType<typeof loginAttemptKeys> | null = null
    if (parsed.email) {
      attemptKeys = loginAttemptKeys({ email: parsed.email, ip: loginRequestIp(request.headers) })
      if (await registerLoginAttempt(attemptKeys)) {
        return NextResponse.json(
          { error: LOGIN_RATE_LIMITED_MESSAGE, code: LOGIN_RATE_LIMITED_ERROR },
          { status: 429, headers: { "Retry-After": "900" } }
        )
      }
    }

    if (parsed.view === "TEACHER") {
      if (!parsed.email || !parsed.password) {
        return NextResponse.json(
          {
            error: "Sign in with a teacher login at your studio to see the teacher side.",
            code: MOBILE_VIEW_AS_NO_LINKED_ACCOUNT,
          },
          { status: 404 }
        )
      }

      const user = await db.user.findUnique({
        where: { email: parsed.email },
        select: {
          id: true,
          email: true,
          password: true,
          role: true,
          firstName: true,
          lastName: true,
          teacher: { select: { id: true, studioId: true, isActive: true } },
        },
      })
      const isTeacherHere =
        user?.role === "TEACHER" && user.teacher?.studioId === studio.id && user.teacher.isActive
      if (!user || !isTeacherHere || !user.password || isRetiredDefaultClientPassword(parsed.password) || !(await bcrypt.compare(parsed.password, user.password))) {
        return wrongDetails()
      }
      if (attemptKeys) await recordLoginSuccess(attemptKeys)

      const token = signMobileToken(
        {
          sub: user.id,
          actorType: "USER",
          role: "TEACHER",
          studioId: studio.id,
          studioSubdomain: studio.subdomain,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          teacherId: user.teacher!.id,
          clientId: null,
          viewAsOwnerId: studio.owner.id,
        },
        { expiresInSeconds: MOBILE_VIEW_AS_TOKEN_TTL_SECONDS }
      )
      if (!token) {
        return NextResponse.json({ error: "Failed to switch view" }, { status: 500 })
      }

      return privateJson({
        token,
        expiresIn: MOBILE_VIEW_AS_TOKEN_TTL_SECONDS,
        user: {
          id: user.id,
          role: "TEACHER",
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          studio: studioSummary,
        },
      })
    }

    // Member view: the owner's own member account (same email), or one they sign in to.
    const memberEmail = parsed.email ?? studio.owner.email.trim().toLowerCase()
    const client = await db.client.findFirst({
      where: {
        studioId: studio.id,
        isActive: true,
        email: { equals: memberEmail, mode: "insensitive" },
      },
      select: {
        id: true,
        email: true,
        password: true,
        firstName: true,
        lastName: true,
      },
    })

    if (parsed.password) {
      if (
        !client?.password ||
        isTemporaryClientPasswordHash(client.password) ||
        isRetiredDefaultClientPassword(parsed.password)
      ) {
        return wrongDetails()
      }
      if (!(await bcrypt.compare(parsed.password, client.password))) {
        return wrongDetails()
      }
      if (attemptKeys) await recordLoginSuccess(attemptKeys)
    } else if (!client) {
      return NextResponse.json(
        {
          error: "There's no member account with your email at your studio yet. Sign in with the member account you use to show people the app.",
          code: MOBILE_VIEW_AS_NO_LINKED_ACCOUNT,
        },
        { status: 404 }
      )
    }

    const member = client!
    const token = signMobileToken(
      {
        sub: member.id,
        actorType: "CLIENT",
        role: "CLIENT",
        studioId: studio.id,
        studioSubdomain: studio.subdomain,
        email: member.email,
        firstName: member.firstName,
        lastName: member.lastName,
        teacherId: null,
        clientId: member.id,
        viewAsOwnerId: studio.owner.id,
      },
      { expiresInSeconds: MOBILE_VIEW_AS_TOKEN_TTL_SECONDS }
    )
    if (!token) {
      return NextResponse.json({ error: "Failed to switch view" }, { status: 500 })
    }

    const creditSummary = await getClientCreditSummary(db, {
      studio,
      studioId: studio.id,
      clientId: member.id,
    })

    return privateJson({
      token,
      expiresIn: MOBILE_VIEW_AS_TOKEN_TTL_SECONDS,
      user: {
        id: member.id,
        role: "CLIENT",
        email: member.email,
        firstName: member.firstName,
        lastName: member.lastName,
        ...clientCreditResponseFields(createClientCreditSnapshot(creditSummary)),
        studio: studioSummary,
      },
    })
  } catch (error) {
    console.error("Mobile view-as error:", error)
    return NextResponse.json({ error: "Failed to switch view" }, { status: 500 })
  }
}
