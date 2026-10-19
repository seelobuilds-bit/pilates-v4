import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import crypto from "crypto"
import { sendSystemTemplateEmail } from "@/lib/email"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { fetchStudioTeachers } from "@/lib/studio-directory-query"
import { getAppBaseUrl } from "@/lib/studio-links"
import { createStaffResetToken } from "@/lib/staff-reset-token"
import { decideTeacherInviteForExistingUser } from "@/lib/teacher-invite"

export async function GET() {
  const auth = await requireOwnerStudioAccess()

  if ("error" in auth) {
    return auth.error
  }

  const teachers = await fetchStudioTeachers(auth.studioId)

  return NextResponse.json(teachers)
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()

  if ("error" in auth) {
    return auth.error
  }

  try {
    const body = await request.json()
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : ""
    const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : ""
    const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : ""
    const specialties = Array.isArray(body?.specialties)
      ? body.specialties.filter((value: unknown): value is string => typeof value === "string")
      : []

    if (!email || !firstName || !lastName) {
      return NextResponse.json({ error: "Email, first name and last name are required" }, { status: 400 })
    }

    // Check if user already exists
    const existingUser = await db.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: {
        id: true,
        role: true,
        password: true,
        teacher: { select: { studioId: true } },
      },
    })

    const decision = decideTeacherInviteForExistingUser(existingUser, auth.studioId)
    if (!decision.ok) {
      return NextResponse.json({ error: decision.error }, { status: decision.status })
    }

    // Get studio info for the email
    const studio = await db.studio.findUnique({
      where: { id: auth.studioId },
      select: { name: true },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    // Create user and teacher in a transaction
    const result = await db.$transaction(async (tx) => {
      let userId = existingUser?.id ?? null
      let setupToken: string | null = null

      if (!userId) {
        // New teacher: a setup link lets them choose their password. Only its hash is stored.
        const created = createStaffResetToken()
        setupToken = created.token
        const resetTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days

        // Create a temporary password - will be replaced when they set up
        const tempPassword = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10)
        const user = await tx.user.create({
          data: {
            email,
            firstName,
            lastName,
            password: tempPassword,
            role: "TEACHER",
            resetToken: created.storedToken,
            resetTokenExpiry
          },
          select: { id: true },
        })
        userId = user.id
      } else if (decision.needsSetupLink) {
        // A teacher login that was never set up gets a fresh setup link. A login that already has a
        // password is left alone: they sign in as usual.
        const created = createStaffResetToken()
        setupToken = created.token
        await tx.user.update({
          where: { id: userId },
          data: {
            resetToken: created.storedToken,
            resetTokenExpiry: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          }
        })
      }

      const teacher = await tx.teacher.create({
        data: {
          userId,
          studioId: auth.studioId,
          specialties
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true
            }
          }
        }
      })

      return { teacher, setupToken }
    })

    // Send invite email
    const baseUrl = getAppBaseUrl()
    const inviteLink = result.setupToken
      ? `${baseUrl}/setup-account?token=${result.setupToken}`
      : `${baseUrl}/login`

    console.log(`[TEACHER INVITE] Sending invite email for studio ${studio.name}`)

    const emailResult = await sendSystemTemplateEmail({
      studioId: auth.studioId,
      templateType: "TEACHER_INVITE",
      to: email,
      variables: {
        firstName,
        lastName,
        studioName: studio.name,
        inviteLink
      }
    })

    if (!emailResult.success) {
      console.error(`[TEACHER INVITE] Failed to send invite email:`, emailResult.error)
    }

    return NextResponse.json(result.teacher)
  } catch (error) {
    console.error("Failed to create teacher:", error)
    return NextResponse.json({ error: "Failed to create teacher" }, { status: 500 })
  }
}
