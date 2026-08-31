export const GROWTH_ACADEMY_SUPPORT_CATEGORY = "growth_academy"

export const SUPPORT_TICKET_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING_CUSTOMER",
  "RESOLVED",
  "CLOSED",
] as const

export const SUPPORT_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const

type SupportViewer = {
  role: string | null | undefined
  userId?: string | null
  teacherId?: string | null
  studioId?: string | null
}

type SupportConversationOwner = {
  userId?: string | null
  teacherId?: string | null
  studioId?: string | null
}

export function normalizeSupportText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return ""
  return value.trim().slice(0, maxLength)
}

export function normalizeSupportCategory(value: unknown) {
  if (typeof value !== "string") return null
  const category = value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 80)
  return category || null
}

export function normalizeSupportStatus(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim().toUpperCase()
  return SUPPORT_TICKET_STATUSES.includes(normalized as (typeof SUPPORT_TICKET_STATUSES)[number])
    ? (normalized as (typeof SUPPORT_TICKET_STATUSES)[number])
    : null
}

export function normalizeSupportPriority(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim().toUpperCase()
  return SUPPORT_PRIORITIES.includes(normalized as (typeof SUPPORT_PRIORITIES)[number])
    ? (normalized as (typeof SUPPORT_PRIORITIES)[number])
    : null
}

export function canAccessSupportConversation(
  viewer: SupportViewer,
  conversation: SupportConversationOwner
) {
  if (viewer.role === "HQ_ADMIN") return true

  if (viewer.role === "TEACHER") {
    return Boolean(viewer.teacherId && conversation.teacherId === viewer.teacherId)
  }

  if (viewer.role === "OWNER") {
    return Boolean(viewer.studioId && conversation.studioId === viewer.studioId)
  }

  return Boolean(viewer.userId && conversation.userId === viewer.userId)
}

export function isGrowthAcademySupportCategory(category: string | null | undefined) {
  return category === GROWTH_ACADEMY_SUPPORT_CATEGORY
}

export function shouldGateGrowthAcademySupportConversation(category: string | null | undefined) {
  return isGrowthAcademySupportCategory(normalizeSupportCategory(category))
}

export function resolveGrowthAcademySupportAccess(input: {
  role: string | null | undefined
  studioId?: string | null
  teacherId?: string | null
}) {
  if (input.role !== "OWNER" && input.role !== "TEACHER") {
    return {
      allowed: false,
      message: "Growth Academy support is available to studio owners and teachers",
    }
  }

  if (!input.studioId) {
    return {
      allowed: false,
      message: "Growth Academy support requires an active studio",
    }
  }

  if (input.role === "TEACHER" && !input.teacherId) {
    return {
      allowed: false,
      message: "Growth Academy support requires an active teacher profile",
    }
  }

  return { allowed: true, message: null }
}
