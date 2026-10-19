import type { ContentType, DifficultyLevel, Prisma } from "@prisma/client"

// The fields the class-flow editors may change on one content item. Anything else in the request
// (ids, relations, nested writes) is ignored, so a save can only touch this item's own fields.

const CONTENT_TYPES = new Set<ContentType>(["VIDEO", "PDF", "ARTICLE", "QUIZ"])
const DIFFICULTY_LEVELS = new Set<DifficultyLevel>(["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"])

const NULLABLE_TEXT_FIELDS = ["description", "videoUrl", "thumbnailUrl", "pdfUrl", "articleContent"] as const

function wholeNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : undefined
}

export function pickClassFlowContentUpdate(body: unknown): Prisma.ClassFlowContentUncheckedUpdateInput {
  if (!body || typeof body !== "object") return {}
  const input = body as Record<string, unknown>
  const data: Prisma.ClassFlowContentUncheckedUpdateInput = {}

  if (typeof input.title === "string") data.title = input.title
  for (const field of NULLABLE_TEXT_FIELDS) {
    const value = input[field]
    if (typeof value === "string" || value === null) data[field] = value
  }
  if (typeof input.type === "string" && CONTENT_TYPES.has(input.type as ContentType)) {
    data.type = input.type as ContentType
  }
  if (typeof input.difficulty === "string" && DIFFICULTY_LEVELS.has(input.difficulty as DifficultyLevel)) {
    data.difficulty = input.difficulty as DifficultyLevel
  }
  if (typeof input.categoryId === "string" && input.categoryId) data.categoryId = input.categoryId

  if (input.duration === null) data.duration = null
  else if (wholeNumber(input.duration) !== undefined) data.duration = wholeNumber(input.duration)

  const order = wholeNumber(input.order)
  if (order !== undefined) data.order = order

  if (Array.isArray(input.tags)) {
    data.tags = input.tags.filter((tag): tag is string => typeof tag === "string")
  }
  if (typeof input.isPublished === "boolean") data.isPublished = input.isPublished
  if (typeof input.isFeatured === "boolean") data.isFeatured = input.isFeatured

  if (input.inspirationTimestampSeconds === null) {
    data.inspirationTimestampSeconds = null
  } else {
    const seconds = wholeNumber(input.inspirationTimestampSeconds)
    if (seconds !== undefined) data.inspirationTimestampSeconds = Math.max(0, seconds)
  }

  return data
}

/** The owner can change any item; a contributing teacher only the items they added. */
export function canChangeClassFlowContent(
  user: { role?: string | null; teacherId?: string | null },
  content: { createdByTeacherId: string | null }
) {
  if (user.role === "OWNER") return true
  return user.role === "TEACHER" && Boolean(user.teacherId) && content.createdByTeacherId === user.teacherId
}
