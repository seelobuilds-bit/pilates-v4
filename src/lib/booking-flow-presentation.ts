import { parseStudioBookingFlowConfig, type StudioNormalBookingFlow } from "./booking-flow-config"

export const HIDDEN_CLASS_TYPE_NAME = "Class"
export const HIDDEN_TEACHER_FIRST_NAME = "Instructor"
export const HIDDEN_TEACHER_LAST_NAME = ""

export function resolveBookingFlowPresentationConfig(value: unknown): Pick<
  StudioNormalBookingFlow,
  "hideClassTypeNames" | "hideTeacherNames"
> {
  const flow = parseStudioBookingFlowConfig(value)
  return {
    hideClassTypeNames: flow.normal.hideClassTypeNames,
    hideTeacherNames: flow.normal.hideTeacherNames,
  }
}

export function presentClassTypeName<T extends { name: string }>(
  classType: T,
  presentation: Pick<StudioNormalBookingFlow, "hideClassTypeNames">
): T {
  if (!presentation.hideClassTypeNames) return classType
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

export function presentTeacher<T extends { user: { firstName: string; lastName: string } }>(
  teacher: T,
  presentation: Pick<StudioNormalBookingFlow, "hideTeacherNames">
): T {
  if (!presentation.hideTeacherNames) return teacher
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
