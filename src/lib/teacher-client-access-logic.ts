// Who an instructor may message, and who hears about a customer's chat message.
//
// Every customer has ONE conversation with their studio (Message rows with that studioId and
// clientId). The owner and every instructor write into it; each message keeps the writer's name
// in `fromName`. The studio chooses (Features & rules > Staff tools > "Who instructors can
// message") whether instructors reach any customer of the studio or only the customers who have
// booked one of their classes. Customers of another studio are never reachable either way.
//
// This file has no database imports so the rules can be tested on their own
// (scripts/tests/teacher-client-access-logic.ts). The database side is teacher-client-access.ts.

export type InstructorMessagingScope = "allClients" | "bookedClients"

export const DEFAULT_INSTRUCTOR_MESSAGING_SCOPE: InstructorMessagingScope = "allClients"

export function normalizeInstructorMessagingScope(value: unknown): InstructorMessagingScope {
  if (value === "bookedClients") return "bookedClients"
  if (value === "allClients") return "allClients"
  return DEFAULT_INSTRUCTOR_MESSAGING_SCOPE
}

export type TeacherClientAccessStore = {
  /** The studio of an active teacher, or null when the teacher is missing or inactive. */
  findActiveTeacherStudioId(teacherId: string): Promise<string | null>
  /** The studio a customer belongs to, or null when the customer does not exist. */
  findClientStudioId(clientId: string): Promise<string | null>
  /** True when the customer has a booking (any status) in one of this teacher's classes at this studio. */
  teacherHasTaughtClient(input: { studioId: string; teacherId: string; clientId: string }): Promise<boolean>
}

export type TeacherClientAccessInput = {
  studioId: string | null | undefined
  teacherId: string | null | undefined
  clientId: string | null | undefined
  scope: InstructorMessagingScope
}

export async function canTeacherAccessClient(store: TeacherClientAccessStore, input: TeacherClientAccessInput): Promise<boolean> {
  const studioId = input.studioId?.trim()
  const teacherId = input.teacherId?.trim()
  const clientId = input.clientId?.trim()
  if (!studioId || !teacherId || !clientId) return false

  const [teacherStudioId, clientStudioId] = await Promise.all([
    store.findActiveTeacherStudioId(teacherId),
    store.findClientStudioId(clientId),
  ])
  // Both must belong to the studio the teacher is signed in to. This is the cross-studio guard
  // and it applies to both choices.
  if (!teacherStudioId || teacherStudioId !== studioId) return false
  if (!clientStudioId || clientStudioId !== studioId) return false

  if (input.scope === "allClients") return true
  return store.teacherHasTaughtClient({ studioId, teacherId, clientId })
}

/**
 * Which conversations a teacher's inbox lists. `null` means every conversation at the studio;
 * a list (possibly empty) means only those customers. Callers must treat an empty list as
 * "nothing", never as "no filter".
 */
export function teacherInboxClientFilter(
  scope: InstructorMessagingScope,
  taughtClientIds: readonly string[]
): string[] | null {
  if (scope === "allClients") return null
  return [...new Set(taughtClientIds.filter((id) => typeof id === "string" && id.length > 0))]
}

/**
 * Who gets an app notification when a customer writes: the owner, plus every active instructor
 * who can open that conversation. Instructors get nothing while the teacher inbox is switched off.
 */
export function selectStaffRecipientUserIds(input: {
  ownerUserId: string | null | undefined
  teacherInboxEnabled: boolean
  scope: InstructorMessagingScope
  teachers: readonly { userId: string | null | undefined; hasTaughtClient: boolean }[]
}): string[] {
  const ids = new Set<string>()
  if (input.ownerUserId) ids.add(input.ownerUserId)
  if (input.teacherInboxEnabled) {
    for (const teacher of input.teachers) {
      if (!teacher.userId) continue
      if (input.scope === "allClients" || teacher.hasTaughtClient) ids.add(teacher.userId)
    }
  }
  return [...ids]
}

/** The name a customer sees on a message written by a member of staff. */
export function staffSenderName(
  person: { firstName?: string | null; lastName?: string | null } | null | undefined,
  fallback: string
): string {
  const name = [person?.firstName, person?.lastName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ")
  return name || fallback
}
