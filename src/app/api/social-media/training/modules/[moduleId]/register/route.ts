import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

async function resolveRegistrationAccess(moduleId: string) {
  const session = await getSession()
  if (!session?.user?.studioId) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const module = await db.socialTrainingModule.findFirst({
    where: {
      id: moduleId,
      isPublished: true,
    },
    select: {
      id: true,
      title: true,
      isLive: true,
      isInPerson: true,
      maxAttendees: true,
      _count: { select: { registrations: true } },
    },
  })

  if (!module) {
    return { error: NextResponse.json({ error: "Module not found" }, { status: 404 }) }
  }

  return { session, module }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ moduleId: string }> }
) {
  const { moduleId } = await params
  const auth = await resolveRegistrationAccess(moduleId)
  if ("error" in auth) {
    return auth.error
  }

  try {
    const teacherId = auth.session.user.teacherId
    const registration = teacherId
      ? await db.socialEventRegistration.findUnique({
          where: {
            moduleId_teacherId: {
              moduleId: auth.module.id,
              teacherId,
            },
          },
          select: { id: true },
        })
      : null

    return NextResponse.json({
      registered: Boolean(registration),
      canRegister: Boolean(teacherId),
      registrationCount: auth.module._count.registrations,
      maxAttendees: auth.module.maxAttendees,
    })
  } catch (error) {
    console.error("Failed to fetch module registration:", error)
    return NextResponse.json({ error: "Failed to fetch registration" }, { status: 500 })
  }
}

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ moduleId: string }> }
) {
  const { moduleId } = await params
  const auth = await resolveRegistrationAccess(moduleId)
  if ("error" in auth) {
    return auth.error
  }

  const teacherId = auth.session.user.teacherId
  if (!teacherId) {
    return NextResponse.json({ error: "Only teachers can register directly for academy events" }, { status: 403 })
  }

  try {
    if (auth.module.maxAttendees && auth.module._count.registrations >= auth.module.maxAttendees) {
      return NextResponse.json({ error: "This event is currently full" }, { status: 400 })
    }

    await db.socialEventRegistration.upsert({
      where: {
        moduleId_teacherId: {
          moduleId: auth.module.id,
          teacherId,
        },
      },
      create: {
        moduleId: auth.module.id,
        teacherId,
      },
      update: {
        isConfirmed: true,
      },
    })

    const registrationCount = await db.socialEventRegistration.count({
      where: { moduleId: auth.module.id },
    })

    return NextResponse.json({ success: true, registered: true, registrationCount })
  } catch (error) {
    console.error("Failed to register for training module:", error)
    return NextResponse.json({ error: "Failed to register" }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ moduleId: string }> }
) {
  const { moduleId } = await params
  const auth = await resolveRegistrationAccess(moduleId)
  if ("error" in auth) {
    return auth.error
  }

  const teacherId = auth.session.user.teacherId
  if (!teacherId) {
    return NextResponse.json({ error: "Only teachers can manage direct academy registrations" }, { status: 403 })
  }

  try {
    await db.socialEventRegistration.deleteMany({
      where: {
        moduleId: auth.module.id,
        teacherId,
      },
    })

    const registrationCount = await db.socialEventRegistration.count({
      where: { moduleId: auth.module.id },
    })

    return NextResponse.json({ success: true, registered: false, registrationCount })
  } catch (error) {
    console.error("Failed to cancel training registration:", error)
    return NextResponse.json({ error: "Failed to cancel registration" }, { status: 500 })
  }
}
