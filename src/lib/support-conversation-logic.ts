export const GROWTH_ACADEMY_SUPPORT_CATEGORY = "growth_academy"

export function normalizeSupportText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return ""
  return value.trim().slice(0, maxLength)
}

export function normalizeSupportCategory(value: unknown) {
  if (typeof value !== "string") return null
  const category = value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 80)
  return category || null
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
