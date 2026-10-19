import { NextRequest, NextResponse } from "next/server"
import { StudioCountry, StudioMigrationSource } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { sendStudioWelcomeEmail } from "@/lib/email"
import { createDefaultTemplatesForStudio } from "@/lib/studio-setup"
import { getAppBaseUrl } from "@/lib/studio-links"
import { createStaffResetToken } from "@/lib/staff-reset-token"

const ALLOWED_COUNTRIES = Object.values(StudioCountry)
const ALLOWED_MIGRATION_SOURCES = Object.values(StudioMigrationSource)

function normalizeOptionalString(value: unknown) {
  if (value === undefined || value === null) return null
  const normalized = String(value).trim()
  return normalized ? normalized : null
}

export async function GET() {
  const session = await getSession()

  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studios = await db.studio.findMany({
    include: {
      // Never send password hashes or reset tokens to the browser.
      owner: { select: { id: true, email: true, firstName: true, lastName: true, role: true, createdAt: true } },
      locations: true,
      _count: {
        select: {
          teachers: true,
          clients: true,
        }
      }
    },
    orderBy: { createdAt: "desc" }
  })

  return NextResponse.json(studios)
}

export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const {
      name,
      subdomain,
      ownerEmail,
      ownerFirstName,
      ownerLastName,
      country,
      migrationSource,
      migrationSourceLabel,
    } = body

    const normalizedCountry = String(country || "IE").toUpperCase()
    if (!ALLOWED_COUNTRIES.includes(normalizedCountry as StudioCountry)) {
      return NextResponse.json({ error: "Invalid country" }, { status: 400 })
    }

    const normalizedMigrationSource =
      migrationSource === undefined || migrationSource === null || migrationSource === ""
        ? null
        : String(migrationSource).toUpperCase()
    if (
      normalizedMigrationSource !== null &&
      !ALLOWED_MIGRATION_SOURCES.includes(normalizedMigrationSource as StudioMigrationSource)
    ) {
      return NextResponse.json({ error: "Invalid migration source" }, { status: 400 })
    }

    const existingStudio = await db.studio.findUnique({
      where: { subdomain }
    })

    if (existingStudio) {
      return NextResponse.json({ error: "Subdomain already taken" }, { status: 400 })
    }

    const existingUser = await db.user.findUnique({
      where: { email: ownerEmail }
    })

    if (existingUser) {
      return NextResponse.json({ error: "Email already in use" }, { status: 400 })
    }

    // Generate setup token (valid for 7 days)
    const { token: setupToken, storedToken } = createStaffResetToken()
    const setupTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days

    // Create studio with owner (no password yet - they'll set it via email link)
    const studio = await db.studio.create({
      data: {
        name,
        subdomain,
        country: normalizedCountry as StudioCountry,
        onboardingConfig: {
          create: {
            sourceSystem: normalizedMigrationSource as StudioMigrationSource | null,
            sourceLabel: normalizeOptionalString(migrationSourceLabel),
          },
        },
        owner: {
          create: {
            email: ownerEmail,
            password: "", // Empty - will be set via setup link
            firstName: ownerFirstName,
            lastName: ownerLastName,
            role: "OWNER",
            resetToken: storedToken,
            resetTokenExpiry: setupTokenExpiry,
          }
        }
      },
      include: {
        owner: { select: { id: true, email: true, firstName: true, lastName: true, role: true, createdAt: true } },
      }
    })

    // Create default email and SMS templates for the studio
    await createDefaultTemplatesForStudio(studio.id)

    // Send welcome email with setup link
    const baseUrl = getAppBaseUrl(request.nextUrl.origin)
    const setupUrl = `${baseUrl}/setup-account?token=${setupToken}`

    const emailResult = await sendStudioWelcomeEmail({
      ownerEmail,
      ownerName: ownerFirstName,
      studioName: name,
      setupUrl
    })

    if (!emailResult.success) {
      console.error("Failed to send welcome email:", emailResult.error)
    }

    return NextResponse.json({ 
      ...studio, 
      emailSent: emailResult.success,
      setupUrl: emailResult.success ? undefined : setupUrl // Include URL if email failed
    })
  } catch (error) {
    console.error("Failed to create studio:", error)
    return NextResponse.json({ error: "Failed to create studio" }, { status: 500 })
  }
}
