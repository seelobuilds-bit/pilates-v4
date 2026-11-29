import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { sendEmail } from "@/lib/communications"
import { Role } from "@prisma/client"
import { getAppBaseUrl } from "@/lib/studio-links"
import { emailButton, emailMuted, emailParagraph, resolveEmailTheme } from "@/lib/email-layout"
import { describeStaffRole } from "@/lib/plain-words"
import { createStaffResetToken } from "@/lib/staff-reset-token"

const INVITABLE_ROLES = new Set<Role>([Role.HQ_ADMIN, Role.SALES_AGENT])

// POST - Create a new user (for HQ admin)
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user || session.user.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json()
    const { email, firstName, lastName, role } = body

    if (!email || !firstName || !lastName || !role) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const normalizedRole = typeof role === "string" ? role.toUpperCase() : ""
    if (!Object.values(Role).includes(normalizedRole as Role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 })
    }

    if (!INVITABLE_ROLES.has(normalizedRole as Role)) {
      return NextResponse.json({ error: "Role is not permitted for invitation" }, { status: 400 })
    }

    // Check if user already exists
    const existingUser = await db.user.findUnique({
      where: { email: email.toLowerCase() }
    })

    if (existingUser) {
      return NextResponse.json({ error: "User with this email already exists" }, { status: 400 })
    }

    // Generate a setup token for password
    const { token: setupToken, storedToken } = createStaffResetToken()
    const setupTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days

    // Create user with empty password (will be set via setup link)
    const user = await db.user.create({
      data: {
        email: email.toLowerCase(),
        firstName,
        lastName,
        role: normalizedRole as Role,
        password: "", // Empty - will be set via setup link
        resetToken: storedToken,
        resetTokenExpiry: setupTokenExpiry
      }
    })

    // Send setup email
    const baseUrl = getAppBaseUrl()
    const setupUrl = `${baseUrl}/setup-account?token=${setupToken}`

    const roleWords = describeStaffRole(normalizedRole)
    const inviteTheme = resolveEmailTheme({ studioName: "Current" })
    await sendEmail({
      to: email,
      subject: `Welcome to Current: set up your account`,
      body: `Hi ${firstName},\n\nYou've been invited to join Current as ${roleWords}.\n\nSet your password here (the link works for 7 days):\n${setupUrl}\n\nBest,\nThe Current Team`,
      htmlBody: [
        emailParagraph(`Hi ${firstName},`, inviteTheme),
        emailParagraph(`You've been invited to join Current as ${roleWords}.`, inviteTheme),
        emailButton("Set up your account", setupUrl, inviteTheme),
        emailMuted("The button works for 7 days.", inviteTheme),
        emailParagraph("Best,", inviteTheme),
        emailParagraph("The Current Team", inviteTheme),
      ].join(""),
    })

    return NextResponse.json({ 
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role
      },
      setupUrl // Include URL in case email fails
    })
  } catch (error) {
    console.error("Failed to create user:", error)
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 })
  }
}

// GET - List users (for HQ admin)
export async function GET(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user || session.user.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const role = searchParams.get("role")
    const roleFilter = role && Object.values(Role).includes(role as Role) ? (role as Role) : null

    const users = await db.user.findMany({
      where: roleFilter ? { role: roleFilter } : undefined,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        createdAt: true
      },
      orderBy: { createdAt: "desc" }
    })

    return NextResponse.json({ users })
  } catch (error) {
    console.error("Failed to fetch users:", error)
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 })
  }
}
