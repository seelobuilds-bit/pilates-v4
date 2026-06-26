import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import crypto from "crypto"
import { sendSystemTemplateEmail } from "@/lib/email"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { fetchStudioTeachers } from "@/lib/studio-directory-query"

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
    const email = String(body.email || "").trim().toLowerCase()
    const firstName = String(body.firstName || "").trim()
    const lastName = String(body.lastName || "").trim()
    const { specialties } = body

    if (!email || !firstName || !lastName) {
      return NextResponse.json({ error: "Email, first name, and last name are required" }, { status: 400 })
    }

    // Check if user already exists
    const existingUser = await db.user.findUnique({
      where: { email },
      include: {
        ownedStudio: {
          select: { id: true },
        },
        teacher: {
          select: { id: true, studioId: true },
        },
      },
    })

    if (existingUser) {
      // Check if already a teacher at this studio
      const existingTeacher = await db.teacher.findFirst({
        where: {
          userId: existingUser.id,
          studioId: auth.studioId
        }
      })

      if (existingTeacher) {
        return NextResponse.json({ error: "Teacher already exists at this studio" }, { status: 400 })
      }

      if (existingUser.teacher && existingUser.teacher.studioId !== auth.studioId) {
        return NextResponse.json(
          { error: "This user is already linked to a teacher profile in another studio" },
          { status: 400 }
        )
      }

      if (existingUser.role === "OWNER" && existingUser.ownedStudio?.id !== auth.studioId) {
        return NextResponse.json(
          { error: "This owner account belongs to a different studio" },
          { status: 400 }
        )
      }
    }

    // Get studio info for the email
    const studio = await db.studio.findUnique({
      where: { id: auth.studioId }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    // Create user and teacher in a transaction
    const result = await db.$transaction(async (tx) => {
      let user: { id: string; password: string | null } | null = existingUser
        ? { id: existingUser.id, password: existingUser.password }
        : null
      let resetToken: string | null = null
      let needsInviteEmail = false
      const existingOwnerForThisStudio =
        existingUser?.role === "OWNER" && existingUser.ownedStudio?.id === auth.studioId

      if (!user) {
        // Generate a reset token for the teacher to set their password
        resetToken = crypto.randomBytes(32).toString('hex')
        const resetTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days
        
        // Create a temporary password - will be replaced when they set up
        const tempPassword = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10)
        user = await tx.user.create({
          data: {
            email,
            firstName,
            lastName,
            password: tempPassword,
            role: "TEACHER",
            resetToken,
            resetTokenExpiry
          }
        })
        needsInviteEmail = true
      } else if (!existingOwnerForThisStudio) {
        // User exists - check if they have a password set (empty password = never set up)
        // Generate a new reset token so they can be re-invited
        if (user.password === "" || !user.password) {
          resetToken = crypto.randomBytes(32).toString('hex')
          const resetTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
          await tx.user.update({
            where: { id: user.id },
            data: { resetToken, resetTokenExpiry }
          })
          needsInviteEmail = true
        } else {
          // User has already set up their account - still send a notification
          needsInviteEmail = true
          // Generate token anyway in case they need to reset
          resetToken = crypto.randomBytes(32).toString('hex')
          const resetTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
          await tx.user.update({
            where: { id: user.id },
            data: { resetToken, resetTokenExpiry }
          })
        }
      } else {
        needsInviteEmail = false
      }

      const teacher = await tx.teacher.create({
        data: {
          userId: user.id,
          studioId: auth.studioId,
          specialties: specialties || []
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

      return { teacher, resetToken, needsInviteEmail }
    })

    // Send invite email
    if (result.needsInviteEmail && result.resetToken) {
      const baseUrl = process.env.NEXTAUTH_URL || 'https://thecurrent.app'
      const inviteLink = `${baseUrl}/setup-account?token=${result.resetToken}`
      
      console.log(`[TEACHER INVITE] Sending invite email to ${email} for studio ${studio.name}`)
      console.log(`[TEACHER INVITE] Invite link: ${inviteLink}`)
      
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
      
      console.log(`[TEACHER INVITE] Email result:`, emailResult)
      
      if (!emailResult.success) {
        console.error(`[TEACHER INVITE] Failed to send invite email:`, emailResult.error)
      }
    }

    return NextResponse.json(result.teacher)
  } catch (error) {
    console.error("Failed to create teacher:", error)
    return NextResponse.json({ error: "Failed to create teacher" }, { status: 500 })
  }
}
