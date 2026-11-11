import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import {
  getMobileTokenTtlSeconds,
  isMobileAuthConfigured,
  signMobileToken,
} from "@/lib/mobile-auth"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import { marketingConsentCreateData } from "@/lib/marketing/consent"
import { sendSystemTemplateEmail } from "@/lib/email"
import { scheduleAutomationJobsForClientSignup } from "@/lib/automation-jobs"
import {
  buildHashedPublicRateLimitKey,
  buildPublicRateLimitKey,
  checkPublicRateLimit,
} from "@/lib/public-request-security"
import { getAppBaseUrl } from "@/lib/studio-links"
import { isRetiredDefaultClientPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function rateLimitResponse(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: "Too many account creation attempts. Please wait and try again." },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }
  )
}

export async function POST(request: NextRequest) {
  try {
    if (!isMobileAuthConfigured()) {
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      )
    }

    const ipLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("mobile-registration:ip", request),
      limit: 20,
      windowMs: 15 * 60_000,
    })
    if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSeconds)

    const body = await request.json().catch(() => ({}))
    const studioSubdomain = String(body?.studioSubdomain || "")
      .trim()
      .toLowerCase()
    const email = String(body?.email || "").trim().toLowerCase()
    const firstName = String(body?.firstName || "").trim()
    const lastName = String(body?.lastName || "").trim()
    const phone = String(body?.phone || "").trim()
    const password = String(body?.password || "")

    if (!studioSubdomain || !email || !firstName || !lastName || !password) {
      return NextResponse.json(
        { error: "First name, last name, email, and password are required" },
        { status: 400 }
      )
    }
    if (
      !EMAIL_PATTERN.test(email) ||
      email.length > 320 ||
      firstName.length > 100 ||
      lastName.length > 100 ||
      phone.length > 50
    ) {
      return NextResponse.json(
        { error: "Your registration details are invalid" },
        { status: 400 }
      )
    }
    if (password.length < 8 || password.length > 128) {
      return NextResponse.json(
        { error: "Password must be between 8 and 128 characters" },
        { status: 400 }
      )
    }
    if (isRetiredDefaultClientPassword(password)) {
      return NextResponse.json({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
    }

    const accountLimit = checkPublicRateLimit({
      key: buildHashedPublicRateLimitKey(
        "mobile-registration:account",
        `${studioSubdomain}:${email}`
      ),
      limit: 5,
      windowMs: 60 * 60_000,
    })
    if (!accountLimit.allowed) {
      return rateLimitResponse(accountLimit.retryAfterSeconds)
    }
    for (const consentField of ["marketingEmailOptIn", "marketingSmsOptIn"]) {
      if (
        body?.[consentField] !== undefined &&
        typeof body[consentField] !== "boolean"
      ) {
        return NextResponse.json(
          { error: `${consentField} must be a boolean` },
          { status: 400 }
        )
      }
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

    const existingClient = await db.client.findFirst({
      where: {
        studioId: studio.id,
        email: { equals: email, mode: "insensitive" },
      },
      select: { id: true },
    })
    if (existingClient) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      )
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const client = await db.client.create({
      data: {
        studioId: studio.id,
        email,
        password: passwordHash,
        firstName,
        lastName,
        phone: phone || null,
        ...marketingConsentCreateData({
          emailOptIn: body?.marketingEmailOptIn,
          smsOptIn: body?.marketingSmsOptIn,
          phone,
          source: "CLIENT_SIGNUP",
        }),
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
      },
    })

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
      return NextResponse.json(
        { error: "Failed to create session" },
        { status: 500 }
      )
    }

    const creditSummary = await getClientCreditSummary(db, {
      studio,
      studioId: studio.id,
      clientId: client.id,
    })
    const creditSnapshot = createClientCreditSnapshot(creditSummary)

    const baseUrl = getAppBaseUrl()
    void sendSystemTemplateEmail({
      studioId: studio.id,
      templateType: "CLIENT_WELCOME",
      to: client.email,
      variables: {
        firstName: client.firstName,
        lastName: client.lastName,
        studioName: studio.name,
        bookingUrl: `${baseUrl}/${studio.subdomain}/book`,
      },
    }).catch((error) => {
      console.error("Failed to send mobile signup welcome email:", error)
    })
    void scheduleAutomationJobsForClientSignup(client.id).catch((error) => {
      console.error("Failed to schedule mobile signup automations:", error)
    })

    return privateJson(
      {
        token,
        expiresIn: getMobileTokenTtlSeconds(),
        user: {
          id: client.id,
          role: "CLIENT",
          email: client.email,
          firstName: client.firstName,
          lastName: client.lastName,
          clientId: client.id,
          ...clientCreditResponseFields(creditSnapshot),
          studio: {
            id: studio.id,
            name: studio.name,
            subdomain: studio.subdomain,
            primaryColor: studio.primaryColor,
            currency: studio.stripeCurrency,
          },
        },
      },
      { status: 201 }
    )
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      )
    }
    console.error("Mobile registration error:", error)
    return NextResponse.json(
      { error: "Failed to create account" },
      { status: 500 }
    )
  }
}
