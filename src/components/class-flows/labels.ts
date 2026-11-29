// Words and colours shared by the owner and instructor class flow pages.
// Only display: the stored codes (BEGINNER, PENDING, ...) are unchanged.

export type ClassFlowContentType = "VIDEO" | "PDF" | "ARTICLE" | "QUIZ"
export type ClassFlowDifficulty = "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT"
export type ClassFlowRequestStatus = "PENDING" | "APPROVED" | "SCHEDULED" | "COMPLETED" | "CANCELLED"

export const CONTENT_TYPE_LABEL: Record<ClassFlowContentType, string> = {
  VIDEO: "Video",
  PDF: "PDF",
  ARTICLE: "Article",
  QUIZ: "Quiz",
}

export const DIFFICULTY_OPTIONS: { value: ClassFlowDifficulty; label: string }[] = [
  { value: "BEGINNER", label: "Beginner" },
  { value: "INTERMEDIATE", label: "Intermediate" },
  { value: "ADVANCED", label: "Advanced" },
  { value: "EXPERT", label: "Expert" },
]

export function difficultyLabel(value: string | null | undefined) {
  return DIFFICULTY_OPTIONS.find((option) => option.value === value)?.label ?? "All levels"
}

/** A small coloured dot for the level, so the card stays calm. */
export function difficultyDotClass(value: string | null | undefined) {
  switch (value) {
    case "BEGINNER":
      return "bg-emerald-500"
    case "INTERMEDIATE":
      return "bg-sky-500"
    case "ADVANCED":
      return "bg-amber-500"
    case "EXPERT":
      return "bg-rose-500"
    default:
      return "bg-gray-400"
  }
}

export const REQUEST_STATUS_LABEL: Record<ClassFlowRequestStatus, string> = {
  PENDING: "Waiting",
  APPROVED: "Approved",
  SCHEDULED: "Scheduled",
  COMPLETED: "Done",
  CANCELLED: "Declined",
}

export function requestStatusLabel(status: string) {
  return REQUEST_STATUS_LABEL[status as ClassFlowRequestStatus] ?? status
}

export function requestStatusBadgeClass(status: string) {
  switch (status) {
    case "PENDING":
      return "border-amber-200 bg-amber-50 text-amber-800"
    case "APPROVED":
      return "border-sky-200 bg-sky-50 text-sky-800"
    case "SCHEDULED":
      return "border-indigo-200 bg-indigo-50 text-indigo-800"
    case "COMPLETED":
      return "border-emerald-200 bg-emerald-50 text-emerald-800"
    default:
      return "border-gray-200 bg-gray-50 text-gray-600"
  }
}

export function formatMinutes(minutes: number | null | undefined) {
  if (!minutes || minutes <= 0) return null
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

export const TRAINING_TYPE_OPTIONS = [
  { value: "reformer-basics", label: "Reformer Basics" },
  { value: "reformer-advanced", label: "Reformer Advanced" },
  { value: "mat-certification", label: "Mat Certification" },
  { value: "tower-training", label: "Tower Training" },
  { value: "prenatal", label: "Prenatal Pilates" },
  { value: "rehabilitation", label: "Rehabilitation Focus" },
  { value: "custom", label: "Custom Training" },
]

/** Training types are saved as short codes ("reformer-basics"); show their names instead. */
export function trainingTypeLabel(value: string | null | undefined) {
  if (!value) return "Training"
  const known = TRAINING_TYPE_OPTIONS.find((option) => option.value === value)
  if (known) return known.label
  if (value === "teacher-training-request") return "Instructor training"
  if (value === "class-flow-request") return "Class flow"
  return value
}

export const SERVICE_TYPE_OPTIONS = [
  { value: "PHYSIO", label: "Physio Session" },
  { value: "SERVICE", label: "General Service Session" },
  { value: "SOFTWARE_TRAINING", label: "Software Training on a Module" },
] as const
