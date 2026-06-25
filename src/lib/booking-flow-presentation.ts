import { parseStudioBookingFlowConfig, type StudioNormalBookingFlow } from "./booking-flow-config"

export const HIDDEN_CLASS_TYPE_NAME = "Class"
export const HIDDEN_TEACHER_FIRST_NAME = "Instructor"
export const HIDDEN_TEACHER_LAST_NAME = ""

export function resolveBookingFlowPresentationConfig(value: unknown): Pick<
  StudioNormalBookingFlow,
  "hideClassTypeNames" | "hideTeacherNames" | "hiddenClassTypeIds" | "hiddenTeacherIds"
> {
  const flow = parseStudioBookingFlowConfig(value)
  return {
    hideClassTypeNames: flow.normal.hideClassTypeNames,
    hideTeacherNames: flow.normal.hideTeacherNames,
    hiddenClassTypeIds: flow.normal.hiddenClassTypeIds,
    hiddenTeacherIds: flow.normal.hiddenTeacherIds,
  }
}

export function isClassTypeHidden(classTypeId: string | null | undefined, presentation: Pick<StudioNormalBookingFlow, "hiddenClassTypeIds">) {
  return Boolean(classTypeId && presentation.hiddenClassTypeIds.includes(classTypeId))
}

export function isTeacherHidden(teacherId: string | null | undefined, presentation: Pick<StudioNormalBookingFlow, "hiddenTeacherIds">) {
  return Boolean(teacherId && presentation.hiddenTeacherIds.includes(teacherId))
}

export function presentClassTypeName<T extends { id?: string | null; name: string }>(
  classType: T,
  presentation: Pick<StudioNormalBookingFlow, "hideClassTypeNames" | "hiddenClassTypeIds">
): T {
  if (!presentation.hideClassTypeNames && !isClassTypeHidden(classType.id, presentation)) return classType
  return {
    ...classType,
    name: HIDDEN_CLASS_TYPE_NAME,
  }
}

export function presentTeacherUser<T extends { firstName: string; lastName: string }>(
  user: T,
  presentation: Pick<StudioNormalBookingFlow, "hideTeacherNames">
): T {
  if (!presentation.hideTeacherNames) return user
  return {
    ...user,
    firstName: HIDDEN_TEACHER_FIRST_NAME,
    lastName: HIDDEN_TEACHER_LAST_NAME,
  }
}

export function presentTeacher<T extends { id?: string | null; user: { firstName: string; lastName: string } }>(
  teacher: T,
  presentation: Pick<StudioNormalBookingFlow, "hideTeacherNames" | "hiddenTeacherIds">
): T {
  if (!presentation.hideTeacherNames && !isTeacherHidden(teacher.id, presentation)) return teacher
  return {
    ...teacher,
    user: presentTeacherUser(teacher.user, presentation),
  }
}

export function presentTeacherName(
  firstName: string,
  lastName: string,
  presentation: Pick<StudioNormalBookingFlow, "hideTeacherNames">
) {
  if (presentation.hideTeacherNames) return HIDDEN_TEACHER_FIRST_NAME
  return `${firstName} ${lastName}`.trim()
}
