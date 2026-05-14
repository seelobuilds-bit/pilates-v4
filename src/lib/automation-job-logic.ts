import { BookingStatus } from "@prisma/client"
import { hasStopOnReplyMarker } from "./automation-metadata"

export const AUTOMATION_MESSAGE_SUCCESS_STATUSES = ["SENT", "DELIVERED", "OPENED", "CLICKED"] as const
export const CANCELLABLE_AUTOMATION_JOB_STATUSES = ["PENDING", "PROCESSING"] as const

type ReplyStopAutomationJob = {
  id: string
  status: string
  automationId: string
  studioId: string
  clientId: string
  triggeredAt: Date
  runAt: Date
  stepOrder: number
  sentAt?: Date | null
  automation: {
    body: string | null
  }
}

type BookingStopAutomationJob = {
  status: string
  studioId: string
  clientId: string
  triggeredAt: Date
  stopOnBooking: boolean
}

export type ReviewMilestoneBooking = {
  id: string
  status: BookingStatus
  createdAt: Date
  classSession: {
    endTime: Date
    teacherId: string
    locationId: string
  }
}

export function getAutomationSegmentTargets<
  TSegment extends { id: string; studioId: string; rules: string },
>(automation: {
  targetSegments?: Array<{ segment: TSegment }>
  segment?: TSegment | null
}) {
  return automation.targetSegments && automation.targetSegments.length > 0
    ? automation.targetSegments.map((target) => target.segment)
    : automation.segment
      ? [automation.segment]
      : []
}

export function getReviewRequestMilestoneCount(params: {
  bookings: ReviewMilestoneBooking[]
  booking: ReviewMilestoneBooking
  locationId?: string | null
}) {
  const { bookings, booking, locationId } = params
  if (booking.status !== "COMPLETED") return 0
  if (locationId && booking.classSession.locationId !== locationId) return 0

  const completedForTeacher = bookings
    .filter((candidate) => {
      if (candidate.status !== "COMPLETED") return false
      if (candidate.classSession.teacherId !== booking.classSession.teacherId) return false
      if (locationId && candidate.classSession.locationId !== locationId) return false
      return candidate.classSession.endTime.getTime() <= booking.classSession.endTime.getTime()
    })
    .sort((left, right) => {
      const byEndTime = left.classSession.endTime.getTime() - right.classSession.endTime.getTime()
      if (byEndTime !== 0) return byEndTime
      const byCreatedAt = left.createdAt.getTime() - right.createdAt.getTime()
      if (byCreatedAt !== 0) return byCreatedAt
      return left.id.localeCompare(right.id)
    })

  const index = completedForTeacher.findIndex((candidate) => candidate.id === booking.id)
  return index >= 0 ? index + 1 : 0
}

export function isReviewRequestMilestone(params: {
  bookings: ReviewMilestoneBooking[]
  booking: ReviewMilestoneBooking
  frequency: number
  locationId?: string | null
}) {
  const frequency = Math.max(1, params.frequency)
  const milestoneCount = getReviewRequestMilestoneCount(params)
  return milestoneCount > 0 && milestoneCount % frequency === 0
}

export function isAutomationMessageTerminalSuccess(status: string | null | undefined) {
  return AUTOMATION_MESSAGE_SUCCESS_STATUSES.includes(status as (typeof AUTOMATION_MESSAGE_SUCCESS_STATUSES)[number])
}

export function shouldCancelPendingAutomationJobForReply(params: {
  candidate: ReplyStopAutomationJob
  repliedJob: ReplyStopAutomationJob
}) {
  const { candidate, repliedJob } = params

  if (!repliedJob.sentAt) return false
  if (!hasStopOnReplyMarker(repliedJob.automation.body)) return false
  if (!CANCELLABLE_AUTOMATION_JOB_STATUSES.includes(candidate.status as (typeof CANCELLABLE_AUTOMATION_JOB_STATUSES)[number])) {
    return false
  }
  if (candidate.id === repliedJob.id) return false
  if (candidate.studioId !== repliedJob.studioId) return false
  if (candidate.clientId !== repliedJob.clientId) return false
  if (candidate.automationId !== repliedJob.automationId) return false
  if (candidate.triggeredAt.getTime() !== repliedJob.triggeredAt.getTime()) return false

  return candidate.stepOrder > repliedJob.stepOrder || candidate.runAt.getTime() > repliedJob.runAt.getTime()
}

export function shouldCancelPendingAutomationJobForBooking(params: {
  candidate: BookingStopAutomationJob
  booking: {
    studioId: string
    clientId: string
    createdAt: Date
  }
}) {
  const { candidate, booking } = params

  if (!candidate.stopOnBooking) return false
  if (!CANCELLABLE_AUTOMATION_JOB_STATUSES.includes(candidate.status as (typeof CANCELLABLE_AUTOMATION_JOB_STATUSES)[number])) {
    return false
  }
  if (candidate.studioId !== booking.studioId) return false
  if (candidate.clientId !== booking.clientId) return false

  return booking.createdAt.getTime() > candidate.triggeredAt.getTime()
}
