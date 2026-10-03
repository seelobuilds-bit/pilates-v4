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

/**
 * A review request is only started for a class that ended in the last few days. Switching the
 * automation on (or correcting old attendance) must never email people about classes from weeks
 * or months ago. Attendance is usually marked the same day, so a few days is plenty.
 */
export const REVIEW_REQUEST_RECENT_CLASS_DAYS = 3

export function isRecentForReviewRequest(classEndTime: Date, now: Date = new Date()) {
  const age = now.getTime() - classEndTime.getTime()
  return age >= 0 && age <= REVIEW_REQUEST_RECENT_CLASS_DAYS * 24 * 60 * 60 * 1000
}

/**
 * Which attended class this booking is for the customer (1st, 2nd, …), counting every class they
 * attended with any teacher (at the automation's location, if it has one). "Every 5 classes" asks
 * after their 5th, 10th, 15th class, about the teacher of that class.
 */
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

// QStash rejects a delivery delay above 7 days ("quota maxDelay exceeded").
// Jobs further out than this are left to the 5-minute worker, which sends
// anything that is due whether or not it was ever dispatched externally.
export const EXTERNAL_DISPATCH_MAX_DELAY_MS = 7 * 24 * 60 * 60 * 1000
const EXTERNAL_DISPATCH_SAFETY_MARGIN_MS = 60 * 60 * 1000

export function canDispatchAutomationJobExternally(runAt: Date, now: Date = new Date()) {
  return runAt.getTime() - now.getTime() <= EXTERNAL_DISPATCH_MAX_DELAY_MS - EXTERNAL_DISPATCH_SAFETY_MARGIN_MS
}

const DAY_IN_MS = 24 * 60 * 60 * 1000

/**
 * When a client counts as inactive for a CLIENT_INACTIVE automation.
 *
 * `periodAnchor` is when they last made a booking (or signed up, if they never
 * booked). It names the inactivity period in the idempotency key, so one period
 * is emailed once however many times the automation is re-scanned.
 *
 * `lastActivity` also counts the latest class they are booked into and have not
 * cancelled, which may still be ahead of them: someone who booked a block of
 * classes weeks ago and is still attending is not inactive.
 */
export function resolveClientInactivity(params: {
  clientCreatedAt: Date
  lastBookedAt: Date | null
  lastClassAt: Date | null
  inactivityDays: number
  now: Date
}) {
  const inactivityDays = Math.max(1, params.inactivityDays)
  const periodAnchor = params.lastBookedAt ?? params.clientCreatedAt
  const lastActivity =
    params.lastClassAt && params.lastClassAt.getTime() > periodAnchor.getTime() ? params.lastClassAt : periodAnchor
  const dueAt = new Date(lastActivity.getTime() + inactivityDays * DAY_IN_MS)
  const pastDue = dueAt.getTime() <= params.now.getTime()

  return {
    inactivityDays,
    periodAnchor,
    lastActivity,
    pastDue,
    triggeredAt: pastDue ? new Date(params.now.getTime()) : dueAt,
  }
}

export type BulkDesiredAutomationJob = {
  idempotencyKey: string
  stepId: string
  triggeredAt: Date
  runAt: Date
  templateVars: string
}

export type BulkExistingAutomationJob = {
  id: string
  idempotencyKey: string
  status: string
  skippedReason: string | null
  sentAt: Date | null
  triggeredAt: Date
  runAt: Date
  templateVars: string
}

/**
 * Whole-list scan, one page of clients at a time: compare the jobs the page
 * should have with the jobs it has. Nothing is cancelled up front, so a scan
 * that stops part-way leaves every client it has not reached exactly as it was.
 *
 * - create:  no job exists for that trigger moment yet
 * - refresh: a waiting job (or one cancelled only by a pause or re-save) gets
 *            the automation's current copy and goes back in the queue
 * - retime:  the subset of refreshed jobs whose timing or variables moved
 * - cancel:  a waiting job the automation no longer asks for
 *
 * A job that was sent, skipped, failed or is being sent right now is never
 * touched, which is what stops a re-scan from emailing someone twice.
 */
export function planBulkAutomationJobReconcile(params: {
  desired: BulkDesiredAutomationJob[]
  existing: BulkExistingAutomationJob[]
  revivableCancelReasons: readonly string[]
  now: Date
}) {
  const existingByKey = new Map(params.existing.map((job) => [job.idempotencyKey, job]))
  const desiredKeys = new Set(params.desired.map((seed) => seed.idempotencyKey))
  const nowMs = params.now.getTime()

  const create: BulkDesiredAutomationJob[] = []
  const refresh: Array<{ id: string; stepId: string }> = []
  const retime: Array<{ id: string; triggeredAt: Date; runAt: Date; templateVars: string }> = []

  for (const seed of params.desired) {
    const job = existingByKey.get(seed.idempotencyKey)
    if (!job) {
      create.push(seed)
      continue
    }

    const waiting = job.status === "PENDING"
    const revivable =
      job.status === "CANCELLED" &&
      !job.sentAt &&
      Boolean(job.skippedReason) &&
      params.revivableCancelReasons.includes(job.skippedReason as string)
    if (!waiting && !revivable) continue

    refresh.push({ id: job.id, stepId: seed.stepId })

    // An overdue client is "triggered now" on every scan. A job already waiting
    // from an earlier scan keeps the moment it was given: re-saving an automation
    // must not push a backlog, or the later steps of a sequence, back each time.
    // (A job revived after a pause does take the new moment, so a sequence keeps
    // its spacing from when it was switched back on.)
    const keepsItsPlace = waiting && seed.triggeredAt.getTime() <= nowMs && job.triggeredAt.getTime() <= nowMs
    const timingMoved =
      job.runAt.getTime() !== seed.runAt.getTime() || job.triggeredAt.getTime() !== seed.triggeredAt.getTime()
    if (keepsItsPlace) {
      if (job.templateVars !== seed.templateVars) {
        retime.push({ id: job.id, triggeredAt: job.triggeredAt, runAt: job.runAt, templateVars: seed.templateVars })
      }
    } else if (timingMoved || job.templateVars !== seed.templateVars) {
      retime.push({ id: job.id, triggeredAt: seed.triggeredAt, runAt: seed.runAt, templateVars: seed.templateVars })
    }
  }

  const cancel = params.existing
    .filter((job) => job.status === "PENDING" && !desiredKeys.has(job.idempotencyKey))
    .map((job) => job.id)

  return { create, refresh, retime, cancel }
}

/**
 * Pick which due jobs the worker sends this run. Switching on an automation for
 * a whole client list can leave thousands of jobs due at once; without a share
 * rule that backlog would sit in front of every class reminder and confirmation
 * for hours. Time-sensitive jobs go first, and the backlog always keeps a
 * quarter of the run so it still drains.
 */
export function pickDueAutomationJobIds(params: { urgent: string[]; backlog: string[]; limit: number }) {
  const limit = Math.max(1, params.limit)
  const backlogFloor = Math.min(params.backlog.length, Math.floor(limit / 4))
  const urgent = params.urgent.slice(0, limit - backlogFloor)
  const backlog = params.backlog.slice(0, limit - urgent.length)
  return [...urgent, ...backlog]
}

/**
 * "Joins a group" without "send again if they rejoin": keep only the joiners who
 * have never been sent (or queued for) this automation before.
 */
export function pickFirstTimeSegmentJoiners<T extends { clientId: string }>(
  joined: readonly T[],
  alreadyContactedClientIds: readonly string[]
): T[] {
  const contacted = new Set(alreadyContactedClientIds)
  return joined.filter((entry) => !contacted.has(entry.clientId))
}

export type AutomationJobRunResult = { handled: boolean; status: string }

/**
 * Send each due job in turn. A job that throws before it is sent (for example a
 * group whose product list can't be read) goes to onError, which puts it back for
 * a retry, and never stops the rest of the run: every other studio's emails
 * still go out.
 */
export async function runDueAutomationJobs(params: {
  jobIds: readonly string[]
  send: (jobId: string) => Promise<AutomationJobRunResult>
  onError: (jobId: string, error: unknown) => Promise<AutomationJobRunResult>
  outOfTime?: () => boolean
}) {
  let processed = 0
  let sent = 0
  let skipped = 0
  let failed = 0

  for (const jobId of params.jobIds) {
    // Stop with time to spare rather than be cut off mid-send; the rest is
    // still due and goes out on the next run.
    if (params.outOfTime?.()) break
    processed += 1
    let result: AutomationJobRunResult
    try {
      result = await params.send(jobId)
    } catch (error) {
      result = await params.onError(jobId, error).catch((releaseError: unknown) => {
        console.error(`[automation] could not put job ${jobId} back for a retry`, releaseError)
        return { handled: true, status: "failed" }
      })
    }
    if (!result.handled) continue
    if (result.status === "sent") sent += 1
    else if (result.status === "failed") failed += 1
    else skipped += 1
  }

  return { processed, sent, skipped, failed }
}
