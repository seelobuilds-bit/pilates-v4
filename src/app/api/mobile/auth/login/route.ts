import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { getMobileTokenTtlSeconds, isMobileAuthConfigured, signMobileToken } from "@/lib/mobile-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import {
  isTemporaryClientPasswordHash,
  unwrapTemporaryClientPasswordHash,
} from "@/lib/client-one-time-password"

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

    const studio = await db.studio.findUnique({
      where: { subdomain: studioSubdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        stripeCurrency: true,
        paymentProvider: true,
        country: true,
        timezone: true,
        paymentAccounts: {
          where: { provider: "RYFT", disabledAt: null },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            currency: true,
            locationId: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
          },
        },
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }
    const studioSummary = toMobileStudioSummary(studio)

    const user = await db.user.findUnique({
      where: { email },
      include: {
        ownedStudio: true,
        teacher: true,
      },
    })

    if (user?.password && (await bcrypt.compare(password, user.password))) {
      const isOwnerForStudio = user.role === "OWNER" && user.ownedStudio?.id === studio.id
      const isTeacherForStudio = user.role === "TEACHER" && user.teacher?.studioId === studio.id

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

        return NextResponse.json({
          token,
          expiresIn: getMobileTokenTtlSeconds(),
          user: {
            id: user.id,
            role,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            studio: studioSummary,
          },
        })
      }
    }

    const client = await db.client.findFirst({
      where: {
        email,
        studioId: studio.id,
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

    if (!client?.password) {
      return unauthorized()
    }

    const hasTemporaryPassword = isTemporaryClientPasswordHash(client.password)
    const clientPasswordHash = hasTemporaryPassword ? unwrapTemporaryClientPasswordHash(client.password) : client.password
    const isClientPasswordValid = await bcrypt.compare(password, clientPasswordHash)
    if (!isClientPasswordValid) {
      return unauthorized()
    }

    if (hasTemporaryPassword) {
      if (!client.resetToken || !client.resetTokenExpiry || client.resetTokenExpiry <= new Date()) {
        return unauthorized()
      }

      await db.client.update({
        where: { id: client.id },
        data: { password: null },
      })

      return NextResponse.json(
        {
          error: "Please create a new password before signing in.",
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

    return NextResponse.json({
      token,
      expiresIn: getMobileTokenTtlSeconds(),
      user: {
        id: client.id,
        role: "CLIENT",
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        credits: creditSummary.total,
        locationScopedCreditsEnabled: creditSummary.locationScoped,
        creditBalances: creditSummary.balances,
        studio: studioSummary,
      },
    })
  } catch (error) {
    console.error("Mobile login error:", error)
    return NextResponse.json({ error: "Failed to login" }, { status: 500 })
  }
}
