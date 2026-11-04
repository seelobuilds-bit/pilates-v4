import { db } from "@/lib/db"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import {
  canTeacherAccessClient,
  normalizeInstructorMessagingScope,
  selectStaffRecipientUserIds,
  teacherInboxClientFilter,
  type InstructorMessagingScope,
  type TeacherClientAccessStore,
} from "@/lib/teacher-client-access-logic"

// Database side of teacher-client-access-logic.ts: the rules live there, the queries live here.

const teacherClientAccessStore: TeacherClientAccessStore = {
  async findActiveTeacherStudioId(teacherId) {
    const teacher = await db.teacher.findFirst({
      where: { id: teacherId, isActive: true },
      select: { studioId: true },
    })
    return teacher?.studioId ?? null
  },
  async findClientStudioId(clientId) {
    const client = await db.client.findUnique({ where: { id: clientId }, select: { studioId: true } })
    return client?.studioId ?? null
  },
  async teacherHasTaughtClient({ studioId, teacherId, clientId }) {
    const booking = await db.booking.findFirst({
      where: { studioId, clientId, classSession: { studioId, teacherId } },
      select: { id: true },
    })
    return Boolean(booking)
  },
}

export async function getInstructorMessagingScope(studioId: string): Promise<InstructorMessagingScope> {
  return normalizeInstructorMessagingScope(await getStudioFeatureValue(studioId, "staff.instructorMessaging"))
}

export async function teacherCanAccessClient(input: { studioId: string; teacherId: string; clientId: string }) {
  const scope = await getInstructorMessagingScope(input.studioId)
  return canTeacherAccessClient(teacherClientAccessStore, { ...input, scope })
}

/** Customer ids for a teacher's inbox list: `null` = every conversation at the studio. */
export async function loadTeacherInboxClientFilter(input: { studioId: string; teacherId: string }) {
  const scope = await getInstructorMessagingScope(input.studioId)
  if (scope === "allClients") return { scope, clientIds: null }

  const bookings = await db.booking.findMany({
    where: { studioId: input.studioId, classSession: { studioId: input.studioId, teacherId: input.teacherId } },
    select: { clientId: true },
    distinct: ["clientId"],
    take: 2000,
  })
  return { scope, clientIds: teacherInboxClientFilter(scope, bookings.map((booking) => booking.clientId)) }
}

/** The owner plus every instructor who can open this customer's conversation. */
export async function loadStaffRecipientUserIdsForClient(input: { studioId: string; clientId: string; ownerUserId: string | null }) {
  const [moduleAccess, scope, teachers] = await Promise.all([
    getStudioModuleAccess(input.studioId),
    getInstructorMessagingScope(input.studioId),
    db.teacher.findMany({
      where: { studioId: input.studioId, isActive: true },
      select: { id: true, userId: true },
    }),
  ])

  let taughtTeacherIds = new Set<string>()
  if (moduleAccess.teacherInboxEnabled && scope === "bookedClients" && teachers.length > 0) {
    const sessions = await db.classSession.findMany({
      where: {
        studioId: input.studioId,
        teacherId: { in: teachers.map((teacher) => teacher.id) },
        bookings: { some: { clientId: input.clientId, studioId: input.studioId } },
      },
      select: { teacherId: true },
      distinct: ["teacherId"],
    })
    taughtTeacherIds = new Set(sessions.map((session) => session.teacherId))
  }

  return selectStaffRecipientUserIds({
    ownerUserId: input.ownerUserId,
    teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
    scope,
    teachers: teachers.map((teacher) => ({ userId: teacher.userId, hasTaughtClient: taughtTeacherIds.has(teacher.id) })),
  })
}
