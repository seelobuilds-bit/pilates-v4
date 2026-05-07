import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client vault progress is available for client accounts only" }, { status: 403 })
    }

    const studio = auth.studio
    const disabledResponse = await requireStudioFeatureGate(studio.id, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const clientId = decoded.clientId || decoded.sub
    const { courseId } = await params
    const body = await request.json()
    const lessonId = typeof body.lessonId === "string" ? body.lessonId : ""
    const action = typeof body.action === "string" ? body.action : ""
    const watchedSeconds = typeof body.watchedSeconds === "number" ? body.watchedSeconds : 0
    const lastPosition = typeof body.lastPosition === "number" ? body.lastPosition : 0

    if (!lessonId) {
      return NextResponse.json({ error: "Missing lessonId" }, { status: 400 })
    }

    const client = await db.client.findFirst({
      where: { id: clientId, studioId: studio.id },
      select: { id: true, studioId: true },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const enrollment = await db.vaultEnrollment.findFirst({
      where: {
        clientId: client.id,
        courseId,
      },
      include: {
        course: {
          include: {
            modules: {
              include: {
                lessons: true,
              },
            },
          },
        },
      },
      orderBy: {
        enrolledAt: "desc",
      },
    })

    if (!enrollment) {
      return NextResponse.json({ error: "Enrollment not found" }, { status: 404 })
    }

    if (action === "completeLesson") {
      await db.vaultProgress.upsert({
        where: {
          enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId },
        },
        update: {
          isCompleted: true,
          completedAt: new Date(),
        },
        create: {
          enrollmentId: enrollment.id,
          lessonId,
          isCompleted: true,
          completedAt: new Date(),
        },
      })

      const totalLessons = enrollment.course.modules.reduce((sum, mod) => sum + mod.lessons.length, 0)
      const completedLessons = await db.vaultProgress.count({
        where: { enrollmentId: enrollment.id, isCompleted: true },
      })

      const progressPercent = totalLessons > 0
        ? Math.round((completedLessons / totalLessons) * 100)
        : 0

      const isCompleted = progressPercent === 100

      await db.vaultEnrollment.update({
        where: { id: enrollment.id },
        data: {
          progressPercent,
          lessonsCompleted: completedLessons,
          lastAccessedAt: new Date(),
          ...(isCompleted ? { status: "COMPLETED", completedAt: new Date() } : {}),
        },
      })

      return NextResponse.json({
        success: true,
        progressPercent,
        lessonsCompleted: completedLessons,
        isCompleted,
      })
    }

    if (action === "updateVideoProgress") {
      await db.vaultProgress.upsert({
        where: {
          enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId },
        },
        update: {
          watchedSeconds,
          lastPosition,
        },
        create: {
          enrollmentId: enrollment.id,
          lessonId,
          watchedSeconds,
          lastPosition,
        },
      })

      await db.vaultEnrollment.update({
        where: { id: enrollment.id },
        data: { lastAccessedAt: new Date() },
      })

      return NextResponse.json({ success: true })
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 })
  } catch (error) {
    console.error("Mobile client vault progress error:", error)
    return NextResponse.json({ error: "Failed to update client vault progress" }, { status: 500 })
  }
}
