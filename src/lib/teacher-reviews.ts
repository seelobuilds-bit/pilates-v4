import { randomBytes } from "crypto"
import { TeacherReviewStatus } from "@prisma/client"

export function createTeacherReviewToken() {
  return randomBytes(24).toString("hex")
}

/** The customer's review page. Same base address as every other link in automation emails. */
export function buildTeacherReviewLink(token: string) {
  const baseUrl = (
    process.env.NEXTAUTH_URL?.trim() ||
    process.env.AUTOMATION_BASE_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "https://www.thecurrent.app"
  ).replace(/\/$/, "")
  return `${baseUrl}/review/${encodeURIComponent(token)}`
}

export function resolveTeacherReviewStatus(params: {
  rating: number
  autoPublishThreshold: number
}) {
  const threshold = Math.max(1, Math.min(5, params.autoPublishThreshold))
  if (params.rating >= threshold) {
    return TeacherReviewStatus.APPROVED
  }
  return TeacherReviewStatus.SUBMITTED
}

export function getTeacherReviewSubmissionBlock(status: TeacherReviewStatus) {
  if (status === TeacherReviewStatus.REQUESTED) return null
  if (status === TeacherReviewStatus.SUBMITTED) {
    return "This review has already been submitted and is waiting for moderation"
  }
  return "This review has already been handled"
}

export function buildTeacherReviewSubmitWhere(id: string) {
  return {
    id,
    status: TeacherReviewStatus.REQUESTED,
  }
}

export function formatTeacherReview(input: {
  client: { firstName: string; lastName: string }
  rating: number | null
  comment: string | null
  publishedAt?: Date | null
  submittedAt?: Date | null
  requestedAt?: Date | null
}) {
  const date = input.publishedAt || input.submittedAt || input.requestedAt || new Date()
  return {
    clientName: `${input.client.firstName} ${input.client.lastName}`.trim() || "Client",
    rating: input.rating ?? 0,
    comment: input.comment?.trim() || "No written review left.",
    date: date.toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }),
  }
}
