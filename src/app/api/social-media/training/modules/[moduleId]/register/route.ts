import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

async function resolveRegistrationAccess(moduleId: string) {
  const session = await getSession()
  if (!session?.user?.studioId) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const trainingModule = await db.socialTrainingModule.findFirst({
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

  if (!trainingModule) {
    return { error: NextResponse.json({ error: "Module not found" }, { status: 404 }) }
  }

  return { session, module: trainingModule }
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
    const userId = auth.session.user.id
    const registration = await db.socialEventRegistration.findFirst({
      where: {
        moduleId: auth.module.id,
        OR: [
          ...(teacherId ? [{ teacherId }] : []),
          ...(userId ? [{ userId }] : []),
        ],
      },
      select: { id: true },
    })

    return NextResponse.json({
      registered: Boolean(registration),
      canRegister: Boolean(teacherId || userId),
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
  const userId = auth.session.user.id
  if (!teacherId && !userId) {
    return NextResponse.json({ error: "You need an active studio session to register for academy events" }, { status: 403 })
  }

  try {
    const existingRegistration = await db.socialEventRegistration.findFirst({
      where: {
        moduleId: auth.module.id,
        OR: [
          ...(teacherId ? [{ teacherId }] : []),
          ...(userId ? [{ userId }] : []),
        ],
      },
      select: { id: true },
    })

    if (!existingRegistration && auth.module.maxAttendees && auth.module._count.registrations >= auth.module.maxAttendees) {
      return NextResponse.json({ error: "This event is currently full" }, { status: 400 })
    }

    if (existingRegistration) {
      await db.socialEventRegistration.update({
        where: { id: existingRegistration.id },
        data: { isConfirmed: true },
      })
    } else {
      await db.socialEventRegistration.create({
        data: {
          moduleId: auth.module.id,
          ...(teacherId ? { teacherId } : {}),
          ...(!teacherId && userId ? { userId } : {}),
        },
      })
    }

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
  const userId = auth.session.user.id
  if (!teacherId && !userId) {
    return NextResponse.json({ error: "You need an active studio session to manage academy registrations" }, { status: 403 })
  }

  try {
    await db.socialEventRegistration.deleteMany({
      where: {
        moduleId: auth.module.id,
        OR: [
          ...(teacherId ? [{ teacherId }] : []),
          ...(userId ? [{ userId }] : []),
        ],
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
