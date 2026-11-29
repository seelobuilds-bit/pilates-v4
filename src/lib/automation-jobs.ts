import {
  Automation,
  AutomationJob,
  AutomationStep,
  AutomationTrigger,
  BookingStatus,
  Client,
  Prisma,
} from "@prisma/client"
import { db } from "@/lib/db"
import { withWriteConflictRetry } from "@/lib/db-write-conflict-retry"
import { sendSMS } from "@/lib/communications"
import { loadMarketingTextFooter } from "@/lib/texts/send"
import { generateAutomationJobReplyAddress, getStudioFromAddress, sendEmail } from "@/lib/email"
import {
  fallbackAutomationStep,
  pickAutomationVariant,
  readStoredStepVariant,
  type AutomationChainStep,
} from "@/lib/automation-chain"
import { getClientCreditSummaries } from "@/lib/location-scoped-credits"
import { describeCreditsLeft, isCreditsLow } from "@/lib/marketing/credits-low"
import {
  hasRepeatOnRejoinMarker,
  hasStopOnBookingMarker,
  hasStopOnReplyMarker,
  stripAutomationBodyMarkers,
} from "@/lib/automation-metadata"
import { buildPublicFormUrl, createClientFormRequest } from "@/lib/client-forms"
import { buildCampaignBookingLink, usesReferralLinkVariable } from "@/lib/marketing/campaign-template"
import { renderAutomationMessage } from "@/lib/marketing/automation-message"
import { buildMarketingOptOutUrl } from "@/lib/marketing/opt-out"
import { canReachMarketingClient } from "@/lib/marketing/reachability"
import { evaluateStoredSegment } from "@/lib/segments"
import { buildTeacherReviewLink, createTeacherReviewToken } from "@/lib/teacher-reviews"
import { formatDateInTimeZone, resolveClassSessionTimeZone, zonedDateTimeToUtc } from "@/lib/timezone"
import { formatFriendlyDateWithYear, formatFriendlyTime } from "@/lib/plain-words"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import {
  AUTOMATION_MESSAGE_SUCCESS_STATUSES,
  CANCELLABLE_AUTOMATION_JOB_STATUSES,
  canDispatchAutomationJobExternally,
  getAutomationSegmentTargets,
  getReviewRequestMilestoneCount,
  isRecentForReviewRequest,
  REVIEW_REQUEST_RECENT_CLASS_DAYS,
  pickDueAutomationJobIds,
  pickFirstTimeSegmentJoiners,
  planBulkAutomationJobReconcile,
  resolveClientInactivity,
  runDueAutomationJobs,
  shouldCancelPendingAutomationJobForBooking,
  shouldCancelPendingAutomationJobForReply,
} from "./automation-job-logic"
import { cleanAppBaseUrl, getAppBaseUrl } from "@/lib/studio-links"
import { getOrCreateReferralLink, isMissingReferralTable, loadLiveReferralProgram, referralShareUrl } from "@/lib/referrals"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import {
  FILL_QUIET_CLASSES_SWITCH,
  describeClassDay,
  describeSpotsLeft,
  fillQuietClassIdempotencyKey,
  isWithinFillQuietClassesSendingHours,
  nextFillQuietClassesSendingStart,
  normalizeFillQuietClassesSettings,
} from "@/lib/marketing/fill-quiet-classes"
import {
  fillQuietClassStopReason,
  loadFillQuietClassesStudio,
  planFillQuietClasses,
} from "@/lib/marketing/fill-quiet-classes-planner"

/** Why a message with a personal refer a friend link was not sent. */
export const REFERRAL_LINK_OFF_SKIP_REASON = "Refer a friend is off for members, so there was no personal link to send"

export {
  REVIEW_REQUEST_RECENT_CLASS_DAYS,
  getAutomationSegmentTargets,
  getReviewRequestMilestoneCount,
  isAutomationMessageTerminalSuccess,
  isReviewRequestMilestone,
  shouldCancelPendingAutomationJobForBooking,
} from "./automation-job-logic"

const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ["CONFIRMED", "COMPLETED"]
const DAY_IN_MS = 24 * 60 * 60 * 1000
const MAX_AUTOMATION_JOB_ATTEMPTS = 5
const STALE_PROCESSING_JOB_MS = 15 * 60 * 1000
const SUPPORTED_EVENT_TRIGGERS: AutomationTrigger[] = [
  "WELCOME",
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "CLASS_REMINDER",
  "CLASS_FOLLOWUP",
  "REVIEW_REQUEST",
  "CLIENT_INACTIVE",
  "BIRTHDAY",
  "MEMBERSHIP_EXPIRING",
  "SIGNUP_NO_BOOKING",
  "SEGMENT_JOINED",
  "CREDITS_LOW",
]
const SIGNUP_NO_BOOKING_DEFAULT_DAYS = 3
// A sign-up whose wait ended longer ago than this is never emailed, so switching
// the automation on cannot blast everyone who ever signed up without booking.
const SIGNUP_NO_BOOKING_PAST_DUE_GRACE_MS = 60 * 60 * 1000
const SEGMENT_JOINED_SWEEP_INTERVAL_MS = 10 * 60 * 1000
// Whole-client-list scans (switching an automation on, or re-saving a live one).
// The click that starts a scan waits this long at most; anything left is handed
// to the background worker, which gets a longer run per hand-off. Both sit well
// inside the platform's 300 second limit so a scan is never killed mid-write.
const AUTOMATION_SYNC_REQUEST_BUDGET_MS = 40 * 1000
export const AUTOMATION_SYNC_WORKER_BUDGET_MS = 240 * 1000
const INACTIVE_SYNC_PAGE_SIZE = 500
const BULK_JOB_WRITE_CHUNK = 250
// Triggers that can queue a job for every client at once. The worker keeps them
// from crowding out time-sensitive sends (see pickDueAutomationJobIds).
const BULK_BACKLOG_TRIGGERS: AutomationTrigger[] = ["CLIENT_INACTIVE"]
const DUE_JOBS_RUN_BUDGET_MS = 200 * 1000
// Jobs cancelled only because the automation was re-saved or paused come back
// when the same trigger moment is queued again (see createJobs).
const REVIVABLE_CANCEL_REASONS = [
  "Automation resynced",
  // Attendance marked, unmarked, then marked again: the same review request comes back.
  "Review jobs resynced",
  "Automation paused",
  "Automation updated while inactive",
  "Inactive jobs resynced",
  "Birthday jobs resynced",
  "Membership jobs resynced",
  "Sign-up jobs resynced",
]

type AutomationWithSteps = Automation & {
  steps: AutomationStep[]
  targetSegments?: Array<{
    segment: {
      id: string
      studioId: string
      rules: string
    }
  }>
  segment?: {
    id: string
    studioId: string
    rules: string
  } | null
  studio: {
    id: string
    name: string
    subdomain?: string
    primaryColor?: string | null
    logoUrl?: string | null
    timezone?: string | null
    country?: string | null
    owner?: {
      email: string
      firstName: string
      lastName: string
    } | null
    appConfig?: {
      supportEmail: string | null
    } | null
    emailConfig?: {
      replyToEmail: string | null
    } | null
  }
  formTemplate?: {
    id: string
    title: string
    description: string | null
    type: string
    contactName: string | null
    contactEmail: string | null
    contactPhone: string | null
  } | null
}

const bookingAutomationInclude = {
  client: true,
  teacherReview: true,
  classSession: {
    include: {
      classType: true,
      teacher: { include: { user: true } },
      location: true,
    },
  },
  studio: {
    select: { id: true, name: true, timezone: true, country: true },
  },
} satisfies Prisma.BookingInclude

const bookingEventAutomationInclude = {
  studio: {
    select: { id: true, name: true, timezone: true, country: true },
  },
  targetSegments: {
    include: {
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
    },
  },
  segment: {
    select: { id: true, studioId: true, rules: true },
  },
  steps: {
    orderBy: { stepOrder: "asc" as const },
  },
} satisfies Prisma.AutomationInclude

type BookingRecord = Prisma.BookingGetPayload<{
  include: typeof bookingAutomationInclude
}>
type WelcomeClientRecord = Awaited<ReturnType<typeof loadClientForWelcomeAutomation>>

type TemplateVars = Record<string, string>

type JobSeed = {
  automation: AutomationWithSteps
  step: AutomationChainStep
  /** "A" or "B" when the step is an A/B test; `step` already holds that version's content. */
  variant?: "A" | "B" | null
  client: Client
  templateVars: TemplateVars
  triggeredAt: Date
  runAt: Date
  idempotencyKey: string
  bookingId?: string | null
  classSessionId?: string | null
  teacherReviewId?: string | null
}

type DispatchResult =
  | { ok: true; messageId: string | null }
  | { ok: false; reason: string }

// "Monday 30 November 2026" and "6:30pm", in the studio's time zone.
function toDateLabel(date: Date, timeZone?: string | null) {
  return formatFriendlyDateWithYear(date, timeZone || "Europe/Dublin")
}

function toTimeLabel(date: Date, timeZone?: string | null) {
  return formatFriendlyTime(date, timeZone || "Europe/Dublin")
}

// Only these triggers stop when the customer books. A booking must never cancel a class
// reminder, a follow-up or a review request, which are about a booking in the first place.
const STOP_ON_BOOKING_TRIGGERS: AutomationTrigger[] = [
  "WELCOME",
  "CLIENT_INACTIVE",
  "BIRTHDAY",
  "MEMBERSHIP_EXPIRING",
  "BOOKING_CANCELLED",
  "SEGMENT_JOINED",
]

function supportsStopOnBooking(trigger: AutomationTrigger) {
  return STOP_ON_BOOKING_TRIGGERS.includes(trigger)
}

function getAutomationSteps(automation: AutomationWithSteps): AutomationChainStep[] {
  if (automation.steps.length > 0) {
    return automation.steps
      .map((step) => ({
        id: step.stepId,
        order: step.stepOrder,
        channel: step.channel,
        subject: step.subject,
        body: step.body,
        htmlBody: step.htmlBody,
        delayMinutes: step.delayMinutes,
        variantB: readStoredStepVariant(step.variantB, step.channel),
      }))
      .sort((a, b) => a.order - b.order)
  }

  const defaultDelayMinutes =
    automation.trigger === "CLASS_FOLLOWUP" ? automation.triggerDelay || 60 : automation.triggerDelay || 0

  return [
    fallbackAutomationStep({
      channel: automation.channel,
      subject: automation.subject,
      body: stripAutomationBodyMarkers(automation.body),
      htmlBody: automation.htmlBody,
      delayMinutes: defaultDelayMinutes,
    }),
  ]
}

async function loadActiveAutomation(automationId: string) {
  return db.automation.findUnique({
    where: { id: automationId },
    include: {
      studio: {
        select: {
          id: true,
          name: true,
          subdomain: true,
          primaryColor: true,
          logoUrl: true,
          timezone: true,
          country: true,
          owner: {
            select: {
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          appConfig: {
            select: {
              supportEmail: true,
            },
          },
          emailConfig: {
            select: {
              replyToEmail: true,
            },
          },
        },
      },
      formTemplate: {
        select: {
          id: true,
          title: true,
          description: true,
          type: true,
          contactName: true,
          contactEmail: true,
          contactPhone: true,
        },
      },
      targetSegments: {
        include: {
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
        },
      },
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })
}

async function loadClientForWelcomeAutomation(clientId: string) {
  return db.client.findUnique({
    where: { id: clientId },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
    },
  })
}

async function loadClientForLifecycleAutomation(clientId: string) {
  return db.client.findUnique({
    where: { id: clientId },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
    },
  })
}

async function loadBookingForAutomation(bookingId: string) {
  return db.booking.findUnique({
    where: { id: bookingId },
    include: bookingAutomationInclude,
  })
}

async function loadBookingsForAutomation(bookingIds: string[]) {
  return db.booking.findMany({
    where: { id: { in: bookingIds } },
    include: bookingAutomationInclude,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
}

async function createTeacherReviewForBooking(booking: NonNullable<BookingRecord>) {
  if (booking.teacherReview) {
    return booking.teacherReview
  }

  try {
    return await db.teacherReview.create({
      data: {
        reviewToken: createTeacherReviewToken(),
        studioId: booking.studioId,
        teacherId: booking.classSession.teacherId,
        clientId: booking.clientId,
        classSessionId: booking.classSessionId,
        bookingId: booking.id,
      },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.teacherReview.findUnique({ where: { bookingId: booking.id } })
      if (existing) {
        return existing
      }
    }
    throw error
  }
}

async function automationMatchesClientSegment(automation: AutomationWithSteps, clientId: string) {
  return clientIsInAnyAutomationSegment(automation, clientId)
}

/** True when the automation has no groups, or the client is in at least one of them right now. */
async function clientIsInAnyAutomationSegment(
  automation: {
    targetSegments?: Array<{ segment: { id: string; studioId: string; rules: string } }>
    segment?: { id: string; studioId: string; rules: string } | null
  },
  clientId: string
) {
  const selectedSegments = getAutomationSegmentTargets(automation)
  if (selectedSegments.length === 0) {
    return true
  }

  for (const segment of selectedSegments) {
    const evaluated = await evaluateStoredSegment(segment, { clientIds: [clientId] })
    if (evaluated.clients.length > 0) {
      return true
    }
  }

  return false
}

function buildBookingTemplateVars(booking: NonNullable<BookingRecord>): TemplateVars {
  const classTimeZone = resolveClassSessionTimeZone({
    classSessionTimeZone: booking.classSession.timezone,
    locationTimeZone: booking.classSession.location.timezone,
    studioTimeZone: booking.studio.timezone,
    country: booking.studio.country,
  })
  return {
    firstName: booking.client.firstName,
    lastName: booking.client.lastName,
    className: booking.classSession.classType.name,
    classDate: toDateLabel(new Date(booking.classSession.startTime), classTimeZone),
    classTime: toTimeLabel(new Date(booking.classSession.startTime), classTimeZone),
    locationName: booking.classSession.location.name,
    teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
  }
}

function buildWelcomeTemplateVars(client: NonNullable<WelcomeClientRecord>): TemplateVars {
  return {
    firstName: client.firstName,
    lastName: client.lastName,
    studioName: client.studio.name,
  }
}

function buildLifecycleTemplateVars(
  client: Pick<Client, "firstName" | "lastName"> & { studio: { name: string } },
  extra: TemplateVars = {}
): TemplateVars {
  return {
    firstName: client.firstName,
    lastName: client.lastName,
    studioName: client.studio.name,
    ...extra,
  }
}

function lastDayOfMonthUtc(year: number, monthIndex: number) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

function buildBirthdayOccurrence(birthday: Date, year: number, timeZone: string) {
  const month = birthday.getUTCMonth()
  const safeDay = Math.min(birthday.getUTCDate(), lastDayOfMonthUtc(year, month))
  return zonedDateTimeToUtc({
    date: `${year}-${String(month + 1).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`,
    time: "09:00",
    timeZone,
  })
}

function sameMonthAndDayInTimeZone(left: Date, right: Date, timeZone: string) {
  return (
    formatDateInTimeZone(left, timeZone, { month: "2-digit", day: "2-digit" }) ===
    formatDateInTimeZone(right, timeZone, { month: "2-digit", day: "2-digit" })
  )
}

async function cancelPendingJobsForTrigger(params: {
  studioId: string
  clientId: string
  trigger: AutomationTrigger
  reason: string
}) {
  const result = await db.automationJob.updateMany({
    where: {
      studioId: params.studioId,
      clientId: params.clientId,
      trigger: params.trigger,
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: params.reason,
    },
  })

  return result.count
}

function logAutomationWriteRetry(label: string) {
  return (attempt: number, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    const reason = message.match(/40P01|40001|deadlock detected|could not serialize access/i)?.[0] || "write conflict"
    console.warn(`[automation] ${label} hit a write conflict (${reason}, attempt ${attempt}); retrying`)
  }
}

async function createJobs(inputSeeds: JobSeed[]) {
  if (inputSeeds.length === 0) return 0

  // Insert in one fixed key order: two overlapping runs then queue behind each
  // other on the unique key instead of deadlocking (40P01). The insert skips
  // existing keys, so retrying after a lost deadlock can never double-queue.
  const seeds = [...inputSeeds].sort((left, right) =>
    left.idempotencyKey < right.idempotencyKey ? -1 : left.idempotencyKey > right.idempotencyKey ? 1 : 0
  )

  await withWriteConflictRetry(() => db.automationJob.createMany({
    data: seeds.map((seed) => ({
      studioId: seed.automation.studioId,
      automationId: seed.automation.id,
      clientId: seed.client.id,
      bookingId: seed.bookingId || null,
      classSessionId: seed.classSessionId || null,
      teacherReviewId: seed.teacherReviewId || null,
      trigger: seed.automation.trigger,
      channel: seed.step.channel,
      stepId: seed.step.id,
      stepOrder: seed.step.order,
      subject: seed.step.subject,
      body: seed.step.body,
      htmlBody: seed.step.htmlBody,
      templateVars: JSON.stringify(seed.templateVars),
      idempotencyKey: seed.idempotencyKey,
      triggeredAt: seed.triggeredAt,
      runAt: seed.runAt,
      stopOnBooking: supportsStopOnBooking(seed.automation.trigger) && hasStopOnBookingMarker(seed.automation.body),
      variant: seed.variant || null,
    })),
    skipDuplicates: true,
  }), { onRetry: logAutomationWriteRetry("job insert") })

  // createMany skips a seed whose idempotency key already exists. When that row
  // was cancelled purely by a resync or a pause, the trigger moment is still
  // valid, so put it back in the queue instead of silently losing it.
  const revivable = await db.automationJob.findMany({
    where: {
      idempotencyKey: { in: seeds.map((seed) => seed.idempotencyKey) },
      status: "CANCELLED",
      sentAt: null,
      skippedReason: { in: REVIVABLE_CANCEL_REASONS },
    },
    select: { id: true, idempotencyKey: true },
  })
  if (revivable.length > 0) {
    const seedByKey = new Map(seeds.map((seed) => [seed.idempotencyKey, seed]))
    for (const row of revivable) {
      const seed = seedByKey.get(row.idempotencyKey)
      if (!seed) continue
      await db.automationJob.updateMany({
        where: { id: row.id, status: "CANCELLED" },
        data: {
          status: "PENDING",
          cancelledAt: null,
          processedAt: null,
          skippedReason: null,
          subject: seed.step.subject,
          body: seed.step.body,
          htmlBody: seed.step.htmlBody,
          templateVars: JSON.stringify(seed.templateVars),
          triggeredAt: seed.triggeredAt,
          runAt: seed.runAt,
          stopOnBooking: supportsStopOnBooking(seed.automation.trigger) && hasStopOnBookingMarker(seed.automation.body),
          variant: seed.variant || null,
        },
      })
    }
  }

  await scheduleExternalDispatchForSeeds(seeds)

  return seeds.length
}

function getQstashConfig() {
  const token = process.env.QSTASH_TOKEN?.trim()
  if (!token) return null

  const workerSecret = process.env.AUTOMATION_WORKER_SECRET?.trim()
  if (!workerSecret) return null

  const baseUrl =
    process.env.AUTOMATION_BASE_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    cleanAppBaseUrl(process.env.NEXTAUTH_URL) ||
    ""

  if (!baseUrl) return null

  return {
    token,
    workerSecret,
    qstashUrl: (process.env.QSTASH_URL?.trim() || "https://qstash.upstash.io").replace(/\/$/, ""),
    baseUrl: baseUrl.replace(/\/$/, ""),
  }
}

async function dispatchAutomationJob(jobId: string, runAt: Date): Promise<DispatchResult> {
  const config = getQstashConfig()
  if (!config) {
    return { ok: false, reason: "QStash is not configured" }
  }

  const destination = `${config.baseUrl}/api/internal/automations/jobs/${jobId}/run`

  const response = await fetch(`${config.qstashUrl}/v2/publish/${destination}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      "Upstash-Method": "POST",
      "Upstash-Not-Before": String(Math.max(Math.floor(runAt.getTime() / 1000), Math.floor(Date.now() / 1000))),
      "Upstash-Retries": "5",
      "Upstash-Retry-Delay": "pow(2, retried) * 1000",
      "Upstash-Forward-x-automation-secret": config.workerSecret,
      "Upstash-Label": "automation-job",
    },
    body: JSON.stringify({ jobId }),
  })

  if (!response.ok) {
    const text = await response.text().catch(() => "")
    return { ok: false, reason: text || `QStash publish failed with ${response.status}` }
  }

  const payload = (await response.json().catch(() => null)) as { messageId?: string } | null
  return { ok: true, messageId: payload?.messageId || null }
}

async function scheduleExternalDispatchForSeeds(seeds: JobSeed[]) {
  const config = getQstashConfig()
  if (!config || seeds.length === 0) return

  // Too far ahead for QStash to accept: the 5-minute worker sends these when due.
  const dispatchableKeys = seeds
    .filter((seed) => canDispatchAutomationJobExternally(seed.runAt))
    .map((seed) => seed.idempotencyKey)
  if (dispatchableKeys.length === 0) return

  const jobs = await db.automationJob.findMany({
    where: {
      idempotencyKey: { in: dispatchableKeys },
      dispatchScheduledAt: null,
    },
    select: {
      id: true,
      runAt: true,
    },
  })

  for (const job of jobs) {
    if (!canDispatchAutomationJobExternally(job.runAt)) continue
    const result = await dispatchAutomationJob(job.id, job.runAt)
    if (!result.ok) {
      console.error("Failed to schedule automation job dispatch:", result.reason, job.id)
      continue
    }

    await db.automationJob.update({
      where: { id: job.id },
      data: {
        dispatchScheduledAt: new Date(),
        dispatchProviderMessageId: result.messageId,
      },
    })
  }
}

function buildJobSeeds(params: {
  automation: AutomationWithSteps
  client: Client
  templateVars: TemplateVars
  triggeredAt: Date
  idempotencyPrefix: string
  bookingId?: string | null
  classSessionId?: string | null
  teacherReviewId?: string | null
}) {
  const { automation, client, templateVars, triggeredAt, idempotencyPrefix, bookingId, classSessionId, teacherReviewId } = params
  const steps = getAutomationSteps(automation)

  const now = Date.now()
  // A/B test: each person always gets the same version of every tested step.
  const personVariant = pickAutomationVariant(automation.id, client.id)
  return steps
    .map((step) => {
      const runAt = new Date(triggeredAt.getTime() + step.delayMinutes * 60 * 1000)
      const variant = step.variantB ? personVariant : null
      const content =
        variant === "B" && step.variantB
          ? { ...step, subject: step.variantB.subject, body: step.variantB.body, htmlBody: step.variantB.htmlBody }
          : step
      return {
        automation,
        step: content,
        variant,
        client,
        templateVars,
        triggeredAt,
        runAt,
        bookingId,
        classSessionId,
        teacherReviewId,
        idempotencyKey: `${idempotencyPrefix}:step:${step.id}`,
      } satisfies JobSeed
    })
    .filter((seed) => {
      if (automation.trigger === "CLASS_REMINDER") {
        return seed.runAt.getTime() > now
      }
      return true
    })
}

async function queueWelcomeJobsForClient(clientId: string) {
  const client = await loadClientForWelcomeAutomation(clientId)
  if (!client) return 0

  const automations = await db.automation.findMany({
    where: {
      studioId: client.studioId,
      status: "ACTIVE",
      trigger: "WELCOME",
    },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
      targetSegments: {
        include: {
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
        },
      },
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  const vars = buildWelcomeTemplateVars(client)
  const seeds: JobSeed[] = []
  for (const automation of automations) {
    if (!(await automationMatchesClientSegment(automation, client.id))) {
      continue
    }

    seeds.push(
      ...buildJobSeeds({
        automation,
        client,
        templateVars: vars,
        triggeredAt: client.createdAt,
        idempotencyPrefix: `automation:${automation.id}:welcome:${client.id}`,
      })
    )
  }

  return createJobs(seeds)
}

const lifecycleAutomationInclude = {
  studio: {
    select: { id: true, name: true, timezone: true, country: true },
  },
  targetSegments: {
    include: {
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
    },
  },
  segment: {
    select: { id: true, studioId: true, rules: true },
  },
  steps: {
    orderBy: { stepOrder: "asc" as const },
  },
}

async function clientHasAnyBooking(studioId: string, clientId: string) {
  const booking = await db.booking.findFirst({
    where: { studioId, clientId, status: { not: "CANCELLED" } },
    select: { id: true },
  })
  return Boolean(booking)
}

/**
 * SIGNUP_NO_BOOKING: "signed up X days ago and still has not booked".
 * One job chain per client per automation, anchored at sign-up + X days.
 * It is cancelled the moment the client books (see the booking-created hook)
 * and re-checked right before sending.
 */
async function queueSignupNoBookingJobsForClient(
  studioId: string,
  clientId: string,
  options: { automationId?: string } = {}
) {
  const automations = await db.automation.findMany({
    where: {
      studioId,
      status: "ACTIVE",
      trigger: "SIGNUP_NO_BOOKING",
      ...(options.automationId ? { id: options.automationId } : {}),
    },
    include: lifecycleAutomationInclude,
  })
  if (automations.length === 0) return 0

  const client = await loadClientForLifecycleAutomation(clientId)
  if (!client || client.studioId !== studioId) return 0
  if (await clientHasAnyBooking(studioId, clientId)) return 0

  const now = Date.now()
  const seeds: JobSeed[] = []
  for (const automation of automations) {
    if (!(await automationMatchesClientSegment(automation, client.id))) continue

    const waitDays = Math.max(0, automation.triggerDays ?? SIGNUP_NO_BOOKING_DEFAULT_DAYS)
    const triggeredAt = new Date(client.createdAt.getTime() + waitDays * DAY_IN_MS)
    if (triggeredAt.getTime() < now - SIGNUP_NO_BOOKING_PAST_DUE_GRACE_MS) continue

    seeds.push(
      ...buildJobSeeds({
        automation,
        client,
        templateVars: buildLifecycleTemplateVars(client, { daysSinceSignup: String(waitDays) }),
        triggeredAt,
        idempotencyPrefix: `automation:${automation.id}:signup_no_booking:${client.id}`,
      })
    )
  }

  return createJobs(seeds)
}

/**
 * The two newer triggers need a database update (new enum values and a table).
 * If code reaches an environment before that update does, their queries fail;
 * that must never take the long-standing triggers down with it.
 */
async function runNewTriggerSafely(label: string, work: () => Promise<number>) {
  try {
    return await work()
  } catch (error) {
    console.error(`[automation] ${label} failed; other triggers continue`, error)
    return 0
  }
}

type SegmentJoinedAutomation = AutomationWithSteps

async function loadSegmentJoinedAutomations(where: Prisma.AutomationWhereInput) {
  return db.automation.findMany({
    where: { ...where, status: "ACTIVE", trigger: "SEGMENT_JOINED" },
    include: lifecycleAutomationInclude,
  }) as Promise<SegmentJoinedAutomation[]>
}

async function loadSegmentNames(automation: SegmentJoinedAutomation) {
  const ids = getAutomationSegmentTargets(automation).map((segment) => segment.id)
  if (ids.length === 0) return new Map<string, string>()
  const rows = await db.segment.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
  return new Map(rows.map((row) => [row.id, row.name]))
}

/**
 * Record a join and report whether THIS call recorded it. The unique
 * (automationId, clientId) row is what makes a join happen once: if two worker
 * runs overlap, only the one that wins the insert may queue the emails.
 */
async function recordSegmentJoin(params: { automationId: string; studioId: string; clientId: string; joinedAt: Date }) {
  try {
    await db.automationSegmentMember.create({
      data: {
        automationId: params.automationId,
        clientId: params.clientId,
        studioId: params.studioId,
        baseline: false,
        joinedAt: params.joinedAt,
      },
    })
    return true
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return false
    throw error
  }
}

/** First target segment (in picker order) that each client currently matches. */
async function evaluateSegmentJoinedMembers(automation: SegmentJoinedAutomation, clientIds?: string[]) {
  const members = new Map<string, string>()
  for (const segment of getAutomationSegmentTargets(automation)) {
    const result = await evaluateStoredSegment(segment, clientIds ? { clientIds } : undefined)
    for (const client of result.clients) {
      if (!members.has(client.id)) members.set(client.id, segment.id)
    }
  }
  return members
}

/**
 * Unless the automation is set to "send again if they leave and rejoin", a
 * person gets it once: anyone it was already sent to (or is queued for) is
 * still recorded as a member, but no new emails are queued for them.
 */
async function keepFirstTimeSegmentJoiners(
  automation: SegmentJoinedAutomation,
  joined: Array<{ clientId: string; segmentId: string; joinedAt: Date }>
) {
  if (joined.length === 0 || hasRepeatOnRejoinMarker(automation.body)) return joined
  const earlier = await db.automationJob.findMany({
    where: {
      automationId: automation.id,
      clientId: { in: joined.map((entry) => entry.clientId) },
      status: { in: ["SENT", "PENDING", "PROCESSING"] },
    },
    select: { clientId: true },
    distinct: ["clientId"],
  })
  return pickFirstTimeSegmentJoiners(joined, earlier.map((row) => row.clientId))
}

async function buildSegmentJoinedSeeds(
  automation: SegmentJoinedAutomation,
  joined: Array<{ clientId: string; segmentId: string; joinedAt: Date }>
) {
  joined = await keepFirstTimeSegmentJoiners(automation, joined)
  if (joined.length === 0) return []
  const [segmentNames, clients] = await Promise.all([
    loadSegmentNames(automation),
    db.client.findMany({
      where: { id: { in: joined.map((entry) => entry.clientId) }, studioId: automation.studioId },
      include: { studio: { select: { id: true, name: true, timezone: true, country: true } } },
    }),
  ])
  const clientById = new Map(clients.map((client) => [client.id, client]))

  const seeds: JobSeed[] = []
  for (const entry of joined) {
    const client = clientById.get(entry.clientId)
    if (!client) continue
    seeds.push(
      ...buildJobSeeds({
        automation,
        client,
        templateVars: buildLifecycleTemplateVars(client, {
          segmentName: segmentNames.get(entry.segmentId) || "",
        }),
        triggeredAt: entry.joinedAt,
        // joinedAt keeps a later re-join (after leaving the segment) distinct.
        idempotencyPrefix: `automation:${automation.id}:segment_joined:${client.id}:${entry.joinedAt.getTime()}`,
      })
    )
  }
  return seeds
}

/**
 * SEGMENT_JOINED, whole-segment pass. With `baseline`, everyone already in the
 * segment is recorded without being emailed: only people who join after the
 * automation is switched on get the sequence.
 */
async function sweepSegmentJoinedAutomation(automation: SegmentJoinedAutomation, options: { baseline: boolean }) {
  if (getAutomationSegmentTargets(automation).length === 0) return 0

  const [current, existingRows] = await Promise.all([
    evaluateSegmentJoinedMembers(automation),
    db.automationSegmentMember.findMany({ where: { automationId: automation.id }, select: { clientId: true } }),
  ])
  const existing = new Set(existingRows.map((row) => row.clientId))
  const joinedAt = new Date()
  const joined = [...current.entries()]
    .filter(([clientId]) => !existing.has(clientId))
    .map(([clientId, segmentId]) => ({ clientId, segmentId, joinedAt }))
  const left = [...existing].filter((clientId) => !current.has(clientId))

  if (left.length > 0) {
    await db.automationSegmentMember.deleteMany({ where: { automationId: automation.id, clientId: { in: left } } })
    await db.automationJob.updateMany({
      where: {
        automationId: automation.id,
        clientId: { in: left },
        status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
      },
      data: { status: "CANCELLED", cancelledAt: joinedAt, skippedReason: "Client left the segment" },
    })
  }
  let recorded = joined
  if (options.baseline) {
    if (joined.length > 0) {
      await db.automationSegmentMember.createMany({
        data: joined.map((entry) => ({
          automationId: automation.id,
          clientId: entry.clientId,
          studioId: automation.studioId,
          baseline: true,
          joinedAt,
        })),
        skipDuplicates: true,
      })
    }
  } else {
    recorded = []
    for (const entry of joined) {
      const won = await recordSegmentJoin({ automationId: automation.id, studioId: automation.studioId, ...entry })
      if (won) recorded.push(entry)
    }
  }
  await db.automation.update({ where: { id: automation.id }, data: { segmentSyncedAt: joinedAt } })

  if (options.baseline) return 0
  return createJobs(await buildSegmentJoinedSeeds(automation, recorded))
}

/** SEGMENT_JOINED, single-client pass: cheap enough to run on every sign-up and booking. */
async function syncSegmentJoinedForClient(studioId: string, clientId: string) {
  const automations = await loadSegmentJoinedAutomations({ studioId })
  let total = 0
  for (const automation of automations) {
    // Until the first whole-segment pass has recorded the baseline, a lone
    // client cannot be told apart from an existing member.
    if (!automation.segmentSyncedAt) continue
    // One automation failing (for example a group that can't be checked just now)
    // never skips this customer's other "joins a group" automations; the next
    // whole-segment pass picks up anything missed here.
    try {
      const [current, existing] = await Promise.all([
        evaluateSegmentJoinedMembers(automation, [clientId]),
        db.automationSegmentMember.findUnique({
          where: { automationId_clientId: { automationId: automation.id, clientId } },
          select: { clientId: true },
        }),
      ])
      const segmentId = current.get(clientId)
      if (segmentId && !existing) {
        const joinedAt = new Date()
        if (await recordSegmentJoin({ automationId: automation.id, studioId, clientId, joinedAt })) {
          total += await createJobs(await buildSegmentJoinedSeeds(automation, [{ clientId, segmentId, joinedAt }]))
        }
      } else if (!segmentId && existing) {
        await db.automationSegmentMember.deleteMany({ where: { automationId: automation.id, clientId } })
        // Same as the whole-segment pass: whatever was still waiting for them is cancelled.
        await db.automationJob.updateMany({
          where: {
            automationId: automation.id,
            clientId,
            status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
          },
          data: { status: "CANCELLED", cancelledAt: new Date(), skippedReason: "Client left the segment" },
        })
      }
    } catch (error) {
      console.error(`[automation] segment-joined check failed for automation ${automation.id}, client ${clientId}`, error)
    }
  }
  return total
}

/**
 * Periodic driver for SEGMENT_JOINED. Segment rules are time-based as well as
 * event-based ("no booking in 30 days"), so membership has to be re-checked on
 * a clock. Called from the automation worker run; throttled per automation.
 */
export async function syncSegmentJoinedAutomations(options: { studioId?: string; force?: boolean } = {}) {
  const threshold = new Date(Date.now() - SEGMENT_JOINED_SWEEP_INTERVAL_MS)
  const automations = await loadSegmentJoinedAutomations({
    ...(options.studioId ? { studioId: options.studioId } : {}),
    ...(options.force ? {} : { OR: [{ segmentSyncedAt: null }, { segmentSyncedAt: { lt: threshold } }] }),
  })

  let queuedJobs = 0
  for (const automation of automations) {
    try {
      queuedJobs += await sweepSegmentJoinedAutomation(automation, { baseline: !automation.segmentSyncedAt })
    } catch (error) {
      console.error(`[automation] segment-joined sweep failed for ${automation.id}`, error)
    }
  }
  return { automationCount: automations.length, queuedJobs }
}

// "Fill quiet classes" (src/lib/marketing/fill-quiet-classes*.ts). Like "joins a group" there is no
// event to hook, so the worker looks on its own clock: every run, for each switched-on automation of a
// studio with CURRENT's switch on, between 09:00 and 21:00 studio time, it finds the classes in the
// window that are running low and queues one email per regular, sent straight away. The job key is
// per class and per person (whichever automation), so nobody can get two emails about one class.
const FILL_QUIET_CLASSES_SWEEP_BUDGET_MS = 30 * 1000

export async function syncFillQuietClassesAutomations(options: { now?: Date; studioId?: string } = {}) {
  const now = options.now ?? new Date()
  const startedAt = Date.now()
  const automations = await db.automation.findMany({
    where: { status: "ACTIVE", trigger: "FILL_QUIET_CLASSES", ...(options.studioId ? { studioId: options.studioId } : {}) },
    select: { id: true, studioId: true },
    orderBy: { id: "asc" },
  })
  let queuedJobs = 0
  for (const row of automations) {
    if (Date.now() - startedAt >= FILL_QUIET_CLASSES_SWEEP_BUDGET_MS) break
    try {
      queuedJobs += await sweepFillQuietClassesAutomation(row.id, now)
    } catch (error) {
      console.error(`[automation] fill-quiet-classes sweep failed for ${row.id}`, error)
    }
  }
  return { automationCount: automations.length, queuedJobs }
}

async function sweepFillQuietClassesAutomation(automationId: string, now: Date) {
  const automation = await loadActiveAutomation(automationId)
  if (!automation || automation.status !== "ACTIVE" || automation.trigger !== "FILL_QUIET_CLASSES") return 0
  if (!(await isStudioFeatureOn(automation.studioId, FILL_QUIET_CLASSES_SWITCH))) return 0
  if (!(await getStudioModuleAccess(automation.studioId)).marketingEnabled) return 0
  const studio = await loadFillQuietClassesStudio(automation.studioId)
  if (!studio || !isWithinFillQuietClassesSendingHours(now, studio.timeZone)) return 0

  const [firstStep] = getAutomationSteps(automation)
  if (!firstStep || firstStep.channel !== "EMAIL") return 0
  const settings = normalizeFillQuietClassesSettings(automation.fillClassSettings)
  const plans = await planFillQuietClasses({
    studio,
    automation: { id: automation.id, locationId: automation.locationId },
    settings,
    now,
    baseUrl: getAppBaseUrl(),
    filterToGroups: (clientIds) => filterClientIdsByAutomationSegments(automation, clientIds),
  })

  const seeds: JobSeed[] = []
  for (const plan of plans) {
    for (const recipient of plan.recipients) {
      // One email, sent now: only the first step of the sequence is used for this trigger.
      const [seed] = buildJobSeeds({
        automation,
        client: recipient.client,
        templateVars: { ...plan.vars, timesBooked: String(recipient.visits) },
        triggeredAt: now,
        idempotencyPrefix: fillQuietClassIdempotencyKey(plan.classSessionId, recipient.client.id),
        classSessionId: plan.classSessionId,
      })
      if (!seed) continue
      seeds.push({
        ...seed,
        runAt: now,
        idempotencyKey: fillQuietClassIdempotencyKey(plan.classSessionId, recipient.client.id),
      })
    }
  }
  return createJobs(seeds)
}

/**
 * Which "joins a group" automations watch a group. Callers clear their
 * segmentSyncedAt in the SAME transaction that changes the group's rules (or an
 * automation's groups): an automation with no segmentSyncedAt is skipped by the
 * per-client check and re-baselined (nobody emailed) by the next sweep, so a
 * race or a failed re-baseline can never email everyone who suddenly fits.
 */
export function segmentJoinedWatchersWhere(studioId: string, segmentId: string): Prisma.AutomationWhereInput {
  return {
    studioId,
    trigger: "SEGMENT_JOINED",
    OR: [{ segmentId }, { targetSegments: { some: { segmentId } } }],
  }
}

/**
 * After a group edit (segmentSyncedAt already cleared in that transaction):
 * record who is in the group now without emailing anyone. Nothing is deleted
 * first: current members stay, people who now fit are recorded as a baseline,
 * and people who no longer fit are removed with their queued emails cancelled.
 * Each automation is handled on its own, so one failure never skips another,
 * and a failure leaves segmentSyncedAt empty for the worker to re-baseline.
 */
export async function rebaselineSegmentJoinedAutomationsForSegment(studioId: string, segmentId: string) {
  let automations: SegmentJoinedAutomation[] = []
  try {
    automations = await loadSegmentJoinedAutomations({ ...segmentJoinedWatchersWhere(studioId, segmentId), segmentSyncedAt: null })
  } catch (error) {
    console.error("[automation] could not load automations to re-baseline after a group edit", error)
    return 0
  }
  let rebaselined = 0
  for (const automation of automations) {
    try {
      await sweepSegmentJoinedAutomation(automation, { baseline: true })
      rebaselined += 1
    } catch (error) {
      console.error(`[automation] re-baseline after group edit failed for ${automation.id}; the worker will retry`, error)
    }
  }
  return rebaselined
}

/** Names of the live "joins a group" automations watching a group, for the group's edit screen. */
export async function listSegmentJoinedAutomationsForSegment(studioId: string, segmentId: string) {
  try {
    return await db.automation.findMany({
      where: {
        studioId,
        trigger: "SEGMENT_JOINED",
        status: "ACTIVE",
        OR: [{ segmentId }, { targetSegments: { some: { segmentId } } }],
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    })
  } catch (error) {
    console.error("[automation] could not list automations watching a segment", error)
    return []
  }
}

async function queueInactiveJobsForClient(studioId: string, clientId: string) {
  const client = await loadClientForLifecycleAutomation(clientId)
  if (!client || client.studioId !== studioId) return 0

  const automations = await db.automation.findMany({
    where: {
      studioId,
      status: "ACTIVE",
      trigger: "CLIENT_INACTIVE",
    },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
      targetSegments: {
        include: {
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
        },
      },
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  await cancelPendingJobsForTrigger({
    studioId,
    clientId,
    trigger: "CLIENT_INACTIVE",
    reason: "Inactive jobs resynced",
  })

  if (automations.length === 0) return 0

  const now = new Date()
  const seeds: JobSeed[] = []

  for (const automation of automations) {
    if (!(await automationMatchesClientSegment(automation, client.id))) {
      continue
    }

    const activity = await loadClientBookingActivity({
      studioId,
      clientIds: [clientId],
      locationId: automation.locationId,
    })
    seeds.push(...buildInactiveJobSeeds(automation, client, activity.get(clientId), now))
  }

  return createJobs(seeds)
}

type ClientBookingActivity = { lastBookedAt: Date | null; lastClassAt: Date | null }

/**
 * For each client: when they last made a booking, and the latest class they are
 * booked into and have not cancelled. One query for the whole list.
 */
async function loadClientBookingActivity(params: {
  studioId: string
  clientIds: string[]
  locationId?: string | null
}) {
  const activity = new Map<string, ClientBookingActivity>()
  if (params.clientIds.length === 0) return activity

  const rows = await db.$queryRaw<
    Array<{ clientId: string; lastBookedAt: Date | string | null; lastClassAt: Date | string | null }>
  >(Prisma.sql`
    SELECT b."clientId",
      MAX(b."createdAt") AS "lastBookedAt",
      MAX(cs."startTime") FILTER (WHERE b.status::text IN ('CONFIRMED', 'COMPLETED')) AS "lastClassAt"
    FROM "Booking" b
    INNER JOIN "ClassSession" cs ON cs.id = b."classSessionId"
    WHERE b."studioId" = ${params.studioId}
      AND b."clientId" IN (${Prisma.join(params.clientIds)})
      ${params.locationId ? Prisma.sql`AND cs."locationId" = ${params.locationId}` : Prisma.empty}
    GROUP BY b."clientId"
  `)

  for (const row of rows) {
    activity.set(row.clientId, {
      lastBookedAt: row.lastBookedAt ? new Date(row.lastBookedAt) : null,
      lastClassAt: row.lastClassAt ? new Date(row.lastClassAt) : null,
    })
  }
  return activity
}

/** Shared by the single-client path and the whole-list scan so both queue the same job. */
function buildInactiveJobSeeds(
  automation: AutomationWithSteps,
  client: Client & { studio: { name: string; timezone?: string | null } },
  activity: ClientBookingActivity | undefined,
  now: Date
) {
  // A location automation only follows people who have booked at that location.
  if (automation.locationId && !activity?.lastBookedAt) return []

  const inactivity = resolveClientInactivity({
    clientCreatedAt: client.createdAt,
    lastBookedAt: activity?.lastBookedAt ?? null,
    lastClassAt: activity?.lastClassAt ?? null,
    inactivityDays: automation.triggerDays ?? 30,
    now,
  })

  return buildJobSeeds({
    automation,
    client,
    templateVars: buildLifecycleTemplateVars(client, {
      inactiveDays: String(inactivity.inactivityDays),
      lastActivityDate: toDateLabel(inactivity.lastActivity, client.studio.timezone),
      lastBookingDate: toDateLabel(inactivity.lastActivity, client.studio.timezone),
    }),
    triggeredAt: inactivity.triggeredAt,
    idempotencyPrefix: `automation:${automation.id}:client_inactive:${client.id}:${automation.locationId || "all"}:${inactivity.periodAnchor.toISOString()}:${inactivity.inactivityDays}`,
  })
}

/** Clients on this page that the automation targets (everyone, when it has no segments). */
async function filterClientIdsByAutomationSegments(automation: AutomationWithSteps, clientIds: string[]) {
  const segments = getAutomationSegmentTargets(automation)
  if (segments.length === 0 || clientIds.length === 0) return new Set(clientIds)

  const matched = new Set<string>()
  for (const segment of segments) {
    const evaluated = await evaluateStoredSegment(segment, { clientIds })
    for (const client of evaluated.clients) matched.add(client.id)
  }
  return matched
}

function chunkList<T>(items: T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

/**
 * CLIENT_INACTIVE, whole-list scan, one page of clients. Everything is done in
 * sets: a handful of queries per page however many clients are on it. No
 * external dispatch either: thousands of jobs can fall due together, and the
 * worker drains those at its own pace instead of spending the QStash quota.
 */
async function syncInactiveAutomationPage(automation: AutomationWithSteps, cursor: string | null) {
  const clients = await db.client.findMany({
    where: { studioId: automation.studioId, ...(cursor ? { id: { gt: cursor } } : {}) },
    orderBy: { id: "asc" },
    take: INACTIVE_SYNC_PAGE_SIZE,
  })
  if (clients.length === 0) return { scheduled: 0, nextCursor: null }

  const clientIds = clients.map((client) => client.id)
  const now = new Date()
  const targeted = await filterClientIdsByAutomationSegments(automation, clientIds)
  const activity = await loadClientBookingActivity({
    studioId: automation.studioId,
    clientIds,
    locationId: automation.locationId,
  })
  const existing = await db.automationJob.findMany({
    where: { automationId: automation.id, clientId: { in: clientIds } },
    select: {
      id: true,
      idempotencyKey: true,
      status: true,
      skippedReason: true,
      sentAt: true,
      triggeredAt: true,
      runAt: true,
      templateVars: true,
    },
  })

  const seeds: JobSeed[] = []
  for (const client of clients) {
    if (!targeted.has(client.id)) continue
    seeds.push(
      ...buildInactiveJobSeeds(automation, { ...client, studio: automation.studio }, activity.get(client.id), now)
    )
  }
  const seedByKey = new Map(seeds.map((seed) => [seed.idempotencyKey, seed]))

  const plan = planBulkAutomationJobReconcile({
    desired: seeds.map((seed) => ({
      idempotencyKey: seed.idempotencyKey,
      stepId: seed.step.id,
      triggeredAt: seed.triggeredAt,
      runAt: seed.runAt,
      templateVars: JSON.stringify(seed.templateVars),
    })),
    existing,
    revivableCancelReasons: REVIVABLE_CANCEL_REASONS,
    now,
  })
  const stopOnBooking = hasStopOnBookingMarker(automation.body)

  for (const ids of chunkList(plan.cancel, BULK_JOB_WRITE_CHUNK)) {
    await db.automationJob.updateMany({
      where: { id: { in: ids }, status: "PENDING" },
      data: { status: "CANCELLED", cancelledAt: now, skippedReason: "Automation resynced" },
    })
  }

  const sortedCreates = [...plan.create].sort((left, right) =>
    left.idempotencyKey < right.idempotencyKey ? -1 : left.idempotencyKey > right.idempotencyKey ? 1 : 0
  )
  for (const chunk of chunkList(sortedCreates, BULK_JOB_WRITE_CHUNK)) {
    await withWriteConflictRetry(() => db.automationJob.createMany({
      data: chunk.map((desired) => {
        const seed = seedByKey.get(desired.idempotencyKey)!
        return {
          studioId: automation.studioId,
          automationId: automation.id,
          clientId: seed.client.id,
          trigger: automation.trigger,
          channel: seed.step.channel,
          stepId: seed.step.id,
          stepOrder: seed.step.order,
          subject: seed.step.subject,
          body: seed.step.body,
          htmlBody: seed.step.htmlBody,
          templateVars: desired.templateVars,
          idempotencyKey: seed.idempotencyKey,
          triggeredAt: seed.triggeredAt,
          runAt: seed.runAt,
          stopOnBooking,
          variant: seed.variant || null,
        }
      }),
      skipDuplicates: true,
    }), { onRetry: logAutomationWriteRetry("bulk job insert") })
  }

  // The current copy for every job still waiting, one statement per step and A/B version (each
  // person keeps their own version). The status guard is what keeps a job sent a moment ago from
  // being re-queued.
  const keyByJobId = new Map(existing.map((job) => [job.id, job.idempotencyKey]))
  const refreshGroups = new Map<string, { seed: JobSeed; ids: string[] }>()
  for (const entry of plan.refresh) {
    const seed = seedByKey.get(keyByJobId.get(entry.id) || "")
    if (!seed) continue
    const groupKey = `${entry.stepId}|${seed.variant || ""}`
    const group = refreshGroups.get(groupKey) || { seed, ids: [] }
    group.ids.push(entry.id)
    refreshGroups.set(groupKey, group)
  }
  for (const { seed, ids: groupJobIds } of refreshGroups.values()) {
    const step = seed.step
    for (const ids of chunkList(groupJobIds, BULK_JOB_WRITE_CHUNK)) {
      await db.automationJob.updateMany({
        where: {
          id: { in: ids },
          OR: [
            { status: "PENDING" },
            { status: "CANCELLED", sentAt: null, skippedReason: { in: REVIVABLE_CANCEL_REASONS } },
          ],
        },
        data: {
          status: "PENDING",
          cancelledAt: null,
          processedAt: null,
          skippedReason: null,
          channel: step.channel,
          stepOrder: step.order,
          subject: step.subject,
          body: step.body,
          htmlBody: step.htmlBody,
          stopOnBooking,
          variant: seed.variant || null,
        },
      })
    }
  }

  for (const rows of chunkList(plan.retime, BULK_JOB_WRITE_CHUNK)) {
    await db.$executeRaw(Prisma.sql`
      UPDATE "AutomationJob" AS job
      SET "triggeredAt" = moved.triggered_at,
        "runAt" = moved.run_at,
        "templateVars" = moved.template_vars,
        "updatedAt" = (NOW() AT TIME ZONE 'UTC')
      FROM (VALUES ${Prisma.join(
        rows.map(
          (row) =>
            Prisma.sql`(${row.id}, ${row.triggeredAt.toISOString()}::timestamptz AT TIME ZONE 'UTC', ${row.runAt.toISOString()}::timestamptz AT TIME ZONE 'UTC', ${row.templateVars})`
        )
      )}) AS moved(id, triggered_at, run_at, template_vars)
      WHERE job.id = moved.id AND job.status::text = 'PENDING'
    `)
  }

  return {
    scheduled: plan.create.length + plan.refresh.length,
    nextCursor: clients.length === INACTIVE_SYNC_PAGE_SIZE ? clientIds[clientIds.length - 1] : null,
  }
}

async function queueBirthdayJobsForClient(
  studioId: string,
  clientId: string,
  options?: { resetExisting?: boolean; startYear?: number; yearCount?: number }
) {
  const client = await loadClientForLifecycleAutomation(clientId)
  if (!client || client.studioId !== studioId || !client.birthday) return 0

  const automations = await db.automation.findMany({
    where: {
      studioId,
      status: "ACTIVE",
      trigger: "BIRTHDAY",
    },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
      targetSegments: {
        include: {
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
        },
      },
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  if (options?.resetExisting) {
    await cancelPendingJobsForTrigger({
      studioId,
      clientId,
      trigger: "BIRTHDAY",
      reason: "Birthday jobs resynced",
    })
  }

  if (automations.length === 0) return 0

  const now = new Date()
  const birthdayTimeZone = client.studio.timezone || "UTC"
  const currentYear = Number(formatDateInTimeZone(now, birthdayTimeZone, { year: "numeric" }))
  const firstYear = options?.startYear ?? currentYear
  const yearCount = Math.max(1, options?.yearCount ?? 2)
  const seeds: JobSeed[] = []

  for (const automation of automations) {
    if (!(await automationMatchesClientSegment(automation, client.id))) {
      continue
    }

    for (let offset = 0; offset < yearCount; offset += 1) {
      const year = firstYear + offset
      const scheduledBirthday = buildBirthdayOccurrence(client.birthday, year, birthdayTimeZone)

      if (year === currentYear && scheduledBirthday.getTime() < now.getTime() && !sameMonthAndDayInTimeZone(scheduledBirthday, now, birthdayTimeZone)) {
        continue
      }

      const triggeredAt =
        year === currentYear && sameMonthAndDayInTimeZone(scheduledBirthday, now, birthdayTimeZone) && scheduledBirthday.getTime() < now.getTime()
          ? now
          : scheduledBirthday

      seeds.push(
        ...buildJobSeeds({
          automation,
          client,
          templateVars: buildLifecycleTemplateVars(client, {
            birthdayDate: toDateLabel(scheduledBirthday, birthdayTimeZone),
          }),
          triggeredAt,
          idempotencyPrefix: `automation:${automation.id}:birthday:${client.id}:${year}`,
        })
      )
    }
  }

  return createJobs(seeds)
}

type ExpiringMembershipSource =
  | {
      kind: "booking_plan"
      id: string
      title: string
      locationName: string | null
      expiresAt: Date
    }
  | {
      kind: "vault_subscription"
      id: string
      title: string
      locationName: null
      expiresAt: Date
    }

async function loadExpiringMembershipSources(studioId: string, clientId: string) {
  const now = new Date()
  const [bookingPlans, vaultSubscriptions] = await Promise.all([
    db.clientBookingPlan.findMany({
      where: {
        studioId,
        clientId,
        kind: "RECURRING",
        status: "cancelled",
        nextChargeAt: { gt: now },
      },
      select: {
        id: true,
        title: true,
        locationName: true,
        nextChargeAt: true,
      },
    }),
    db.vaultSubscriber.findMany({
      where: {
        clientId,
        status: "cancelled",
        currentPeriodEnd: { gt: now },
      },
      include: {
        plan: {
          select: {
            name: true,
            studioId: true,
          },
        },
      },
    }),
  ])

  const sources: ExpiringMembershipSource[] = []

  for (const plan of bookingPlans) {
    if (!plan.nextChargeAt) continue
    sources.push({
      kind: "booking_plan",
      id: plan.id,
      title: plan.title,
      locationName: plan.locationName || null,
      expiresAt: plan.nextChargeAt,
    })
  }

  for (const subscription of vaultSubscriptions) {
    if (subscription.plan.studioId !== studioId) continue
    sources.push({
      kind: "vault_subscription",
      id: subscription.id,
      title: subscription.plan.name,
      locationName: null,
      expiresAt: subscription.currentPeriodEnd,
    })
  }

  return sources
}

async function queueMembershipExpiringJobsForClient(studioId: string, clientId: string) {
  const client = await loadClientForLifecycleAutomation(clientId)
  if (!client || client.studioId !== studioId) return 0

  const automations = await db.automation.findMany({
    where: {
      studioId,
      status: "ACTIVE",
      trigger: "MEMBERSHIP_EXPIRING",
    },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
      targetSegments: {
        include: {
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
        },
      },
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
      location: {
        select: { id: true, name: true },
      },
    },
  })

  await cancelPendingJobsForTrigger({
    studioId,
    clientId,
    trigger: "MEMBERSHIP_EXPIRING",
    reason: "Membership jobs resynced",
  })

  if (automations.length === 0) return 0

  const memberships = await loadExpiringMembershipSources(studioId, clientId)
  if (memberships.length === 0) return 0

  const now = Date.now()
  const seeds: JobSeed[] = []

  for (const automation of automations) {
    if (!(await automationMatchesClientSegment(automation, client.id))) {
      continue
    }

    for (const membership of memberships) {
      if (automation.location?.name && membership.locationName && automation.location.name !== membership.locationName) {
        continue
      }
      if (automation.locationId && membership.locationName === null) {
        continue
      }

      const daysBeforeExpiry = Math.max(0, automation.triggerDays ?? 7)
      const plannedRunAt = new Date(membership.expiresAt.getTime() - daysBeforeExpiry * DAY_IN_MS)
      const triggeredAt = plannedRunAt.getTime() > now ? plannedRunAt : new Date(now)

      seeds.push(
        ...buildJobSeeds({
          automation,
          client,
          templateVars: buildLifecycleTemplateVars(client, {
            membershipName: membership.title,
            membershipType: membership.kind === "booking_plan" ? "Class subscription" : "Vault subscription",
            expiryDate: toDateLabel(membership.expiresAt, client.studio.timezone),
            expiryTime: toTimeLabel(membership.expiresAt, client.studio.timezone),
            daysBeforeExpiry: String(daysBeforeExpiry),
          }),
          triggeredAt,
          idempotencyPrefix: `automation:${automation.id}:membership_expiring:${membership.kind}:${membership.id}:${membership.expiresAt.toISOString()}:${daysBeforeExpiry}`,
        })
      )
    }
  }

  return createJobs(seeds)
}

type BookingEventTrigger =
  | "BOOKING_CONFIRMED"
  | "BOOKING_CANCELLED"
  | "CLASS_REMINDER"
  | "CLASS_FOLLOWUP"

async function buildBookingEventJobSeeds(
  booking: BookingRecord,
  trigger: BookingEventTrigger,
  automations: AutomationWithSteps[],
  segmentMatchCache = new Map<string, boolean>()
) {
  const vars = buildBookingTemplateVars(booking)
  const now = new Date()
  const seeds: JobSeed[] = []

  for (const automation of automations) {
    const segmentCacheKey = `${automation.id}:${booking.client.id}`
    let matchesSegment = segmentMatchCache.get(segmentCacheKey)
    if (matchesSegment === undefined) {
      matchesSegment = await automationMatchesClientSegment(automation, booking.client.id)
      segmentMatchCache.set(segmentCacheKey, matchesSegment)
    }
    if (!matchesSegment) {
      continue
    }

    if (automation.locationId && automation.locationId !== booking.classSession.locationId) {
      continue
    }

    let triggeredAt: Date | null = null
    let idempotencyPrefix = `automation:${automation.id}:${trigger.toLowerCase()}:${booking.id}`

    if (trigger === "BOOKING_CONFIRMED") {
      triggeredAt = new Date(booking.createdAt)
    } else if (trigger === "BOOKING_CANCELLED") {
      triggeredAt = booking.cancelledAt ? new Date(booking.cancelledAt) : now
    } else if (trigger === "CLASS_REMINDER") {
      const reminderHours = automation.reminderHours ?? 24
      triggeredAt = new Date(new Date(booking.classSession.startTime).getTime() - reminderHours * 60 * 60 * 1000)
      if (triggeredAt <= now) {
        continue
      }
      idempotencyPrefix = `automation:${automation.id}:class_reminder:${booking.id}:${reminderHours}`
    } else if (trigger === "CLASS_FOLLOWUP") {
      triggeredAt = new Date(booking.classSession.endTime)
    }

    if (!triggeredAt) continue

    seeds.push(
      ...buildJobSeeds({
        automation,
        client: booking.client,
        templateVars: vars,
        triggeredAt,
        idempotencyPrefix,
        bookingId: booking.id,
        classSessionId: booking.classSessionId,
      })
    )
  }

  return seeds
}

async function queueBookingEventJobs(bookingId: string, trigger: BookingEventTrigger) {
  const booking = await loadBookingForAutomation(bookingId)
  if (!booking) return 0

  const automations = await db.automation.findMany({
    where: {
      studioId: booking.studioId,
      status: "ACTIVE",
      trigger,
    },
    include: bookingEventAutomationInclude,
  })

  return createJobs(
    await buildBookingEventJobSeeds(
      booking,
      trigger,
      automations as AutomationWithSteps[]
    )
  )
}

async function resyncReviewJobsForClient(studioId: string, clientId: string) {
  const automations = await db.automation.findMany({
    where: {
      studioId,
      status: "ACTIVE",
      trigger: "REVIEW_REQUEST",
    },
    include: {
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
      targetSegments: {
        include: {
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
        },
      },
      segment: {
        select: { id: true, studioId: true, rules: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  if (automations.length === 0) return 0

  const bookings = await db.booking.findMany({
    where: {
      studioId,
      clientId,
      status: "COMPLETED",
      classSession: {
        endTime: { lte: new Date() },
      },
    },
    include: {
      teacherReview: true,
      client: true,
      classSession: {
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      },
      studio: {
        select: { id: true, name: true, timezone: true, country: true },
      },
    },
    orderBy: [
      { classSession: { endTime: "asc" } },
      { createdAt: "asc" },
    ],
  })

  const seeds: JobSeed[] = []

  for (const automation of automations) {
    if (!(await automationMatchesClientSegment(automation, clientId))) {
      continue
    }

    const frequency = Math.max(1, automation.reviewRequestFrequency ?? 5)
    // Each booking keeps the job key it was first asked with (any status), so a later change in
    // how classes are counted never asks the same customer about the same class twice.
    const existingJobs = await db.automationJob.findMany({
      where: { automationId: automation.id, clientId, trigger: "REVIEW_REQUEST", bookingId: { not: null } },
      select: { bookingId: true, idempotencyKey: true },
      orderBy: { createdAt: "asc" },
    })
    const existingPrefixByBooking = new Map<string, string>()
    for (const job of existingJobs) {
      if (job.bookingId && !existingPrefixByBooking.has(job.bookingId)) {
        existingPrefixByBooking.set(job.bookingId, job.idempotencyKey.replace(/:step:[^:]+$/, ""))
      }
    }

    for (const booking of bookings) {
      const milestoneCount = getReviewRequestMilestoneCount({ bookings, booking, locationId: automation.locationId })
      if (milestoneCount === 0 || milestoneCount % frequency !== 0) continue

      if (booking.teacherReview && booking.teacherReview.status !== "REQUESTED") {
        continue
      }
      // Only a class that ended in the last few days starts a request. One this automation has
      // already queued stays in the list under its own key, so it is kept (or comes back after an
      // attendance correction) rather than cancelled. A review opened by a class follow-up email
      // doesn't count as queued here, so switching this on never emails about old classes.
      const existingPrefix = existingPrefixByBooking.get(booking.id)
      if (!existingPrefix && !isRecentForReviewRequest(new Date(booking.classSession.endTime))) {
        continue
      }

      const review = await createTeacherReviewForBooking(booking)
      const vars = {
        ...buildBookingTemplateVars(booking),
        reviewLink: buildTeacherReviewLink(review.reviewToken),
      }
      const triggeredAt = new Date(booking.classSession.endTime)

      seeds.push(
        ...buildJobSeeds({
          automation,
          client: booking.client,
          templateVars: vars,
          triggeredAt,
          idempotencyPrefix:
            existingPrefix || `automation:${automation.id}:review_request:${booking.id}:completed_milestone:${milestoneCount}`,
          bookingId: booking.id,
          classSessionId: booking.classSessionId,
          teacherReviewId: review.id,
        })
      )
    }
  }

  const desiredIdempotencyKeys = seeds.map((seed) => seed.idempotencyKey)
  await db.automationJob.updateMany({
    where: {
      studioId,
      clientId,
      trigger: "REVIEW_REQUEST",
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
      ...(desiredIdempotencyKeys.length > 0
        ? {
            idempotencyKey: { notIn: desiredIdempotencyKeys },
          }
        : {}),
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: "Review jobs resynced",
    },
  })

  return createJobs(seeds)
}

export async function resyncReviewRequestAutomationJobsForClient(studioId: string, clientId: string) {
  return resyncReviewJobsForClient(studioId, clientId)
}

export async function scheduleAutomationJobsForClientSignup(clientId: string) {
  const client = await db.client.findUnique({
    where: { id: clientId },
    select: { studioId: true },
  })
  if (!client) return 0

  const [welcome, inactive, birthday, signupNoBooking, segmentJoined] = await Promise.all([
    queueWelcomeJobsForClient(clientId),
    queueInactiveJobsForClient(client.studioId, clientId),
    queueBirthdayJobsForClient(client.studioId, clientId, { resetExisting: true }),
    runNewTriggerSafely("signup-no-booking queue", () => queueSignupNoBookingJobsForClient(client.studioId, clientId)),
    runNewTriggerSafely("segment-joined sync", () => syncSegmentJoinedForClient(client.studioId, clientId)),
  ])

  return welcome + inactive + birthday + signupNoBooking + segmentJoined
}

const BOOKING_CREATED_AUTOMATION_TRIGGERS: BookingEventTrigger[] = [
  "BOOKING_CONFIRMED",
  "CLASS_REMINDER",
  "CLASS_FOLLOWUP",
]

/** Everything the customer can still book with, across all their credits (the same total the app shows). */
async function loadClientCreditsLeft(studioId: string, clientId: string) {
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { locationScopedCreditsEnabled: true } })
  if (!studio) return null
  const summaries = await getClientCreditSummaries(db, { studio, studioId, clientIds: [clientId] })
  return summaries.get(clientId)?.total ?? 0
}

/**
 * "Class pack running low": after a booking uses a class pack credit, email the customer when the
 * credits they have left are at or below the automation's threshold. Once per pack: the job key is
 * the pack's credit grant. Credits from a membership are not a class pack, so they never trigger it.
 */
async function queueCreditsLowJobsForClient(studioId: string, clientId: string, bookingIds: string[]) {
  if (bookingIds.length === 0) return 0
  const automations = (await db.automation.findMany({
    where: { studioId, status: "ACTIVE", trigger: "CREDITS_LOW" },
    include: bookingEventAutomationInclude,
  })) as AutomationWithSteps[]
  if (automations.length === 0) return 0

  const debit = await db.clientCreditLedger.findFirst({
    where: {
      studioId,
      clientId,
      bookingId: { in: bookingIds },
      delta: { lt: 0 },
      clientCreditGrant: { kind: "PACK" },
    },
    orderBy: { createdAt: "desc" },
    select: { clientCreditGrant: { select: { id: true, title: true, expiresAt: true } } },
  })
  const pack = debit?.clientCreditGrant
  if (!pack) return 0

  const [creditsLeft, client] = await Promise.all([
    loadClientCreditsLeft(studioId, clientId),
    db.client.findFirst({
      where: { id: clientId, studioId },
      include: { studio: { select: { id: true, name: true, timezone: true, country: true } } },
    }),
  ])
  if (creditsLeft === null || !client) return 0

  const now = new Date()
  const seeds: JobSeed[] = []
  for (const automation of automations) {
    if (!isCreditsLow(creditsLeft, automation.creditsThreshold)) continue
    if (!(await automationMatchesClientSegment(automation, clientId))) continue
    seeds.push(
      ...buildJobSeeds({
        automation,
        client,
        templateVars: buildLifecycleTemplateVars(client, {
          creditsLeft: describeCreditsLeft(creditsLeft),
          packName: pack.title,
          packExpiryDate: pack.expiresAt ? toDateLabel(pack.expiresAt, client.studio.timezone) : "",
        }),
        triggeredAt: now,
        idempotencyPrefix: `automation:${automation.id}:credits_low:${pack.id}`,
      })
    )
  }
  return createJobs(seeds)
}

let bookingCreatedAutomationQueue: Promise<void> = Promise.resolve()

async function scheduleAutomationJobsForBookingsCreatedNow(bookingIds: string[]) {
  const uniqueBookingIds = [...new Set(bookingIds.filter(Boolean))]
  if (uniqueBookingIds.length === 0) return 0

  const bookings = await loadBookingsForAutomation(uniqueBookingIds)
  if (bookings.length === 0) return 0

  const latestBookingByClient = new Map<string, BookingRecord>()
  for (const booking of bookings) {
    const key = `${booking.studioId}:${booking.clientId}`
    const current = latestBookingByClient.get(key)
    if (!current || current.createdAt < booking.createdAt) {
      latestBookingByClient.set(key, booking)
    }
  }

  for (const booking of latestBookingByClient.values()) {
    await cancelPendingAutomationJobsForClientBooking({
      studioId: booking.studioId,
      clientId: booking.clientId,
      bookingCreatedAt: booking.createdAt,
      reason: "Stopped because client booked",
    })
    // "Signed up, no booking" is over the moment they book, whatever the stop switches say.
    await runNewTriggerSafely("signup-no-booking cancel", () =>
      cancelPendingJobsForTrigger({
        studioId: booking.studioId,
        clientId: booking.clientId,
        trigger: "SIGNUP_NO_BOOKING",
        reason: "Client booked",
      })
    )
  }

  const activeEventAutomations = await db.automation.findMany({
    where: {
      studioId: { in: [...new Set(bookings.map((booking) => booking.studioId))] },
      status: "ACTIVE",
      trigger: { in: BOOKING_CREATED_AUTOMATION_TRIGGERS },
    },
    include: bookingEventAutomationInclude,
  })

  const automationsByStudioAndTrigger = new Map<string, AutomationWithSteps[]>()
  for (const automation of activeEventAutomations as AutomationWithSteps[]) {
    const key = `${automation.studioId}:${automation.trigger}`
    const grouped = automationsByStudioAndTrigger.get(key) || []
    grouped.push(automation)
    automationsByStudioAndTrigger.set(key, grouped)
  }

  const segmentMatchCache = new Map<string, boolean>()
  const seeds: JobSeed[] = []
  for (const booking of bookings) {
    for (const trigger of BOOKING_CREATED_AUTOMATION_TRIGGERS) {
      const automations =
        automationsByStudioAndTrigger.get(`${booking.studioId}:${trigger}`) || []
      if (automations.length === 0) continue
      seeds.push(
        ...(await buildBookingEventJobSeeds(
          booking,
          trigger,
          automations,
          segmentMatchCache
        ))
      )
    }
  }

  let scheduled = await createJobs(seeds)
  for (const booking of latestBookingByClient.values()) {
    const clientBookingIds = bookings
      .filter((row) => row.studioId === booking.studioId && row.clientId === booking.clientId)
      .map((row) => row.id)
    scheduled += await runNewTriggerSafely("credits-low queue", () =>
      queueCreditsLowJobsForClient(booking.studioId, booking.clientId, clientBookingIds)
    )
    scheduled += await resyncReviewJobsForClient(booking.studioId, booking.clientId)
    scheduled += await queueInactiveJobsForClient(booking.studioId, booking.clientId)
    scheduled += await runNewTriggerSafely("segment-joined sync", () =>
      syncSegmentJoinedForClient(booking.studioId, booking.clientId)
    )
  }

  return scheduled
}

/**
 * Schedule grouped checkouts as one batched workload. A module-level queue also
 * keeps overlapping requests in the same serverless instance from competing
 * for its deliberately small Prisma pool after the response has been sent.
 */
export function scheduleAutomationJobsForBookingsCreated(bookingIds: string[]) {
  // Every step of the run is keyed and idempotent, so a run that loses a
  // deadlock anywhere (cancel or insert) is simply run again.
  const task = bookingCreatedAutomationQueue.then(() =>
    withWriteConflictRetry(() => scheduleAutomationJobsForBookingsCreatedNow(bookingIds), {
      attempts: 3,
      baseDelayMs: 150,
      onRetry: logAutomationWriteRetry("booking follow-up scheduling"),
    })
  )
  bookingCreatedAutomationQueue = task.then(
    () => undefined,
    () => undefined
  )
  return task
}

export function scheduleAutomationJobsForBookingCreated(bookingId: string) {
  return scheduleAutomationJobsForBookingsCreated([bookingId])
}

export async function scheduleAutomationJobsForBookingCancelled(bookingId: string) {
  const booking = await db.booking.findUnique({ where: { id: bookingId }, select: { studioId: true, clientId: true } })
  if (!booking) return 0

  await cancelPendingAutomationJobsForBooking(bookingId, "Booking cancelled")
  const [cancelled, reviews, inactive, segmentJoined] = await Promise.all([
    queueBookingEventJobs(bookingId, "BOOKING_CANCELLED"),
    resyncReviewJobsForClient(booking.studioId, booking.clientId),
    queueInactiveJobsForClient(booking.studioId, booking.clientId),
    runNewTriggerSafely("segment-joined sync", () => syncSegmentJoinedForClient(booking.studioId, booking.clientId)),
  ])
  return cancelled + reviews + inactive + segmentJoined
}

export async function resyncClientLifecycleAutomationJobs(studioId: string, clientId: string) {
  const [inactive, birthday, membership] = await Promise.all([
    queueInactiveJobsForClient(studioId, clientId),
    queueBirthdayJobsForClient(studioId, clientId, { resetExisting: true }),
    queueMembershipExpiringJobsForClient(studioId, clientId),
  ])

  return inactive + birthday + membership
}

export async function resyncClientBirthdayAutomationJobs(studioId: string, clientId: string) {
  return queueBirthdayJobsForClient(studioId, clientId, { resetExisting: true })
}

export async function resyncMembershipExpiringAutomationJobsForClient(studioId: string, clientId: string) {
  return queueMembershipExpiringJobsForClient(studioId, clientId)
}

export async function cancelPendingAutomationJobsForBooking(bookingId: string, reason = "Booking changed") {
  const result = await db.automationJob.updateMany({
    where: {
      bookingId,
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
      trigger: { in: ["BOOKING_CONFIRMED", "CLASS_REMINDER", "CLASS_FOLLOWUP", "REVIEW_REQUEST"] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: reason,
    },
  })

  return result.count
}

export async function cancelPendingAutomationJobsForAutomation(automationId: string, reason = "Automation paused") {
  const result = await db.automationJob.updateMany({
    where: {
      automationId,
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: reason,
    },
  })

  if (reason !== "Automation resynced") {
    // Paused, archived or edited while off: drop the SEGMENT_JOINED baseline so
    // switching it back on re-records who is already in the segment.
    await runNewTriggerSafely("segment-joined reset", async () => {
      await db.automationSegmentMember.deleteMany({ where: { automationId } })
      await db.automation.updateMany({
        where: { id: automationId, segmentSyncedAt: { not: null } },
        data: { segmentSyncedAt: null },
      })
      return 0
    })
  }

  return result.count
}

export async function cancelPendingAutomationJobsForClientBooking(params: {
  studioId: string
  clientId: string
  bookingCreatedAt: Date
  reason?: string
}) {
  const now = new Date()
  const candidates = await db.automationJob.findMany({
    where: {
      studioId: params.studioId,
      clientId: params.clientId,
      stopOnBooking: true,
      trigger: { in: STOP_ON_BOOKING_TRIGGERS },
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
      triggeredAt: { lt: params.bookingCreatedAt },
    },
    select: {
      id: true,
      status: true,
      studioId: true,
      clientId: true,
      triggeredAt: true,
      stopOnBooking: true,
    },
  })

  const cancellableIds = candidates
    .filter((candidate) =>
      shouldCancelPendingAutomationJobForBooking({
        candidate,
        booking: {
          studioId: params.studioId,
          clientId: params.clientId,
          createdAt: params.bookingCreatedAt,
        },
      })
    )
    .map((job) => job.id)

  if (cancellableIds.length === 0) return 0

  const result = await db.automationJob.updateMany({
    where: {
      id: { in: cancellableIds },
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: now,
      processedAt: now,
      skippedReason: params.reason || "Stopped because client booked",
    },
  })

  return result.count
}

export async function cancelPendingAutomationJobsForReply(params: {
  studioId: string
  clientId: string
  replyToJobId?: string | null
  reason?: string
}) {
  const now = new Date()
  const reason = params.reason || "Stopped because client replied"

  const repliedJobs = params.replyToJobId
    ? await db.automationJob.findMany({
        where: {
          id: params.replyToJobId,
          studioId: params.studioId,
          clientId: params.clientId,
          sentAt: { not: null },
        },
        include: {
          automation: {
            select: { body: true },
          },
        },
      })
    : await db.automationJob.findMany({
        where: {
          studioId: params.studioId,
          clientId: params.clientId,
          sentAt: { not: null, lte: now },
        },
        include: {
          automation: {
            select: { body: true },
          },
        },
        orderBy: { sentAt: "desc" },
        take: 25,
      })

  if (repliedJobs.length === 0) return 0

  const candidates = await db.automationJob.findMany({
    where: {
      studioId: params.studioId,
      clientId: params.clientId,
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
    },
    include: {
      automation: {
        select: { body: true },
      },
    },
  })

  const cancellableIds = candidates
    .filter((candidate) =>
      repliedJobs.some((repliedJob) =>
        shouldCancelPendingAutomationJobForReply({
          candidate,
          repliedJob,
        })
      )
    )
    .map((job) => job.id)

  if (cancellableIds.length === 0) return 0

  const result = await db.automationJob.updateMany({
    where: {
      id: { in: cancellableIds },
      status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: now,
      processedAt: now,
      skippedReason: reason,
    },
  })

  return result.count
}

type AutomationSyncChunk = { scheduled: number; nextCursor: string | null }

/**
 * Work through a sorted id list until the deadline, then report where to pick
 * up. At least one id is always handled so every hand-off makes progress.
 */
async function forEachIdWithinBudget(
  ids: string[],
  options: { cursor: string | null; deadline: number },
  handle: (id: string) => Promise<number>
): Promise<AutomationSyncChunk> {
  const remaining = [...new Set(ids)].sort().filter((id) => !options.cursor || id > options.cursor)
  let scheduled = 0
  for (let index = 0; index < remaining.length; index += 1) {
    if (index > 0 && Date.now() >= options.deadline) {
      return { scheduled, nextCursor: remaining[index - 1] }
    }
    scheduled += await handle(remaining[index])
  }
  return { scheduled, nextCursor: null }
}

async function runAutomationSyncChunk(
  automationId: string,
  options: { cursor: string | null; deadline: number }
): Promise<AutomationSyncChunk> {
  const done: AutomationSyncChunk = { scheduled: 0, nextCursor: null }
  const automation = await loadActiveAutomation(automationId)
  if (!automation || automation.status !== "ACTIVE") return done

  if (!SUPPORTED_EVENT_TRIGGERS.includes(automation.trigger)) {
    return done
  }

  // Event triggers only: switching them on never emails anyone about the past. "Class pack running
  // low" starts with the next booking that uses a pack.
  if (
    automation.trigger === "WELCOME" ||
    automation.trigger === "BOOKING_CONFIRMED" ||
    automation.trigger === "BOOKING_CANCELLED" ||
    automation.trigger === "CREDITS_LOW"
  ) {
    return done
  }

  if (automation.trigger === "SEGMENT_JOINED") {
    // First switch-on records who is already in the segment (no emails). A later
    // save of a live automation just runs a normal pass.
    const scheduled = await sweepSegmentJoinedAutomation(automation as SegmentJoinedAutomation, {
      baseline: !automation.segmentSyncedAt,
    })
    return { scheduled, nextCursor: null }
  }

  if (automation.trigger === "CLIENT_INACTIVE") {
    // Page by page, each page reconciled on its own (see syncInactiveAutomationPage),
    // so there is no cancel-everything step to leave half undone.
    let cursor = options.cursor
    let scheduled = 0
    for (;;) {
      const page = await syncInactiveAutomationPage(automation, cursor)
      scheduled += page.scheduled
      if (!page.nextCursor) return { scheduled, nextCursor: null }
      cursor = page.nextCursor
      if (Date.now() >= options.deadline) return { scheduled, nextCursor: cursor }
    }
  }

  if (automation.trigger === "REVIEW_REQUEST") {
    // Only customers with a class that ended in the last few days can be asked (see
    // isRecentForReviewRequest), so switching this on never emails about old classes.
    const recentClassEnd = {
      lte: new Date(),
      gte: new Date(Date.now() - REVIEW_REQUEST_RECENT_CLASS_DAYS * DAY_IN_MS),
    }
    const [completedClientRows, pendingClientRows] = await Promise.all([
      db.booking.findMany({
        where: {
          studioId: automation.studioId,
          status: "COMPLETED",
          classSession: {
            endTime: recentClassEnd,
            ...(automation.locationId ? { locationId: automation.locationId } : {}),
          },
        },
        select: { clientId: true },
        distinct: ["clientId"],
      }),
      db.automationJob.findMany({
        where: {
          automationId,
          trigger: "REVIEW_REQUEST",
          status: { in: [...CANCELLABLE_AUTOMATION_JOB_STATUSES] },
        },
        select: { clientId: true },
        distinct: ["clientId"],
      }),
    ])

    const clientIds = [...completedClientRows, ...pendingClientRows].map((row) => row.clientId)
    return forEachIdWithinBudget(clientIds, options, (clientId) =>
      resyncReviewJobsForClient(automation.studioId, clientId)
    )
  }

  // Only the first pass clears the queue; a hand-off carries on from its cursor
  // and must not cancel what the earlier passes just queued.
  if (!options.cursor) {
    await cancelPendingAutomationJobsForAutomation(automationId, "Automation resynced")
  }

  if (automation.trigger === "SIGNUP_NO_BOOKING") {
    // Only sign-ups still inside their waiting period: switching this on never
    // emails everyone who signed up long ago and never booked.
    const waitDays = Math.max(0, automation.triggerDays ?? SIGNUP_NO_BOOKING_DEFAULT_DAYS)
    const clientRows = await db.client.findMany({
      where: {
        studioId: automation.studioId,
        createdAt: { gte: new Date(Date.now() - waitDays * DAY_IN_MS - SIGNUP_NO_BOOKING_PAST_DUE_GRACE_MS) },
        bookings: { none: { status: { not: "CANCELLED" } } },
      },
      select: { id: true },
    })

    return forEachIdWithinBudget(
      clientRows.map((row) => row.id),
      options,
      (clientId) => queueSignupNoBookingJobsForClient(automation.studioId, clientId, { automationId })
    )
  }

  if (automation.trigger === "BIRTHDAY") {
    const clientRows = await db.client.findMany({
      where: {
        studioId: automation.studioId,
        birthday: { not: null },
      },
      select: { id: true },
    })

    return forEachIdWithinBudget(
      clientRows.map((row) => row.id),
      options,
      (clientId) => queueBirthdayJobsForClient(automation.studioId, clientId, { resetExisting: true })
    )
  }

  if (automation.trigger === "MEMBERSHIP_EXPIRING") {
    const [planClients, vaultClients] = await Promise.all([
      db.clientBookingPlan.findMany({
        where: {
          studioId: automation.studioId,
          kind: "RECURRING",
          status: "cancelled",
          nextChargeAt: { gt: new Date() },
        },
        select: { clientId: true },
        distinct: ["clientId"],
      }),
      db.vaultSubscriber.findMany({
        where: {
          clientId: { not: null },
          status: "cancelled",
          currentPeriodEnd: { gt: new Date() },
          plan: {
            studioId: automation.studioId,
          },
        },
        select: { clientId: true },
        distinct: ["clientId"],
      }),
    ])

    const clientIds: string[] = []
    for (const row of planClients) clientIds.push(row.clientId)
    for (const row of vaultClients) {
      if (row.clientId) clientIds.push(row.clientId)
    }

    return forEachIdWithinBudget(clientIds, options, (clientId) =>
      queueMembershipExpiringJobsForClient(automation.studioId, clientId)
    )
  }

  const bookings = await db.booking.findMany({
    where: {
      studioId: automation.studioId,
      status: { in: ACTIVE_BOOKING_STATUSES },
      classSession:
        automation.trigger === "CLASS_REMINDER"
          ? {
              startTime: { gt: new Date() },
              ...(automation.locationId ? { locationId: automation.locationId } : {}),
            }
          : {
              endTime: { gt: new Date() },
              ...(automation.locationId ? { locationId: automation.locationId } : {}),
            },
    },
    select: { id: true },
  })

  const bookingTrigger = automation.trigger
  if (bookingTrigger !== "CLASS_REMINDER" && bookingTrigger !== "CLASS_FOLLOWUP") return done
  return forEachIdWithinBudget(
    bookings.map((booking) => booking.id),
    options,
    (bookingId) => queueBookingEventJobs(bookingId, bookingTrigger)
  )
}

/**
 * Hand the rest of a scan to the background: QStash calls the internal sync
 * route with the cursor, and that run hands on again if it also runs out of
 * time. Returns false when there is no queue to hand to.
 */
async function scheduleAutomationSyncContinuation(automationId: string, cursor: string) {
  const config = getQstashConfig()
  if (!config) return false

  try {
    const destination = `${config.baseUrl}/api/internal/automations/sync`
    const response = await fetch(`${config.qstashUrl}/v2/publish/${destination}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
        "Upstash-Method": "POST",
        "Upstash-Retries": "5",
        "Upstash-Retry-Delay": "pow(2, retried) * 1000",
        "Upstash-Forward-x-automation-secret": config.workerSecret,
        "Upstash-Label": "automation-sync",
      },
      body: JSON.stringify({ automationId, cursor }),
    })
    if (!response.ok) {
      const text = await response.text().catch(() => "")
      console.error("Failed to hand off automation sync:", text || response.status, automationId)
      return false
    }
    return true
  } catch (error) {
    console.error("Failed to hand off automation sync:", error, automationId)
    return false
  }
}

/**
 * Queue (or re-queue) jobs for everyone an automation applies to. Runs when an
 * automation is switched on or a live one is saved. It works for a bounded time
 * and hands the remainder to the background, so a large client list can never
 * be cut off half-scanned by the request time limit.
 */
export async function syncAutomationJobsForAutomation(
  automationId: string,
  options: { cursor?: string | null; budgetMs?: number } = {}
) {
  const budgetMs = options.budgetMs ?? AUTOMATION_SYNC_REQUEST_BUDGET_MS
  let cursor = options.cursor ?? null
  let scheduled = 0

  for (;;) {
    const chunk = await runAutomationSyncChunk(automationId, { cursor, deadline: Date.now() + budgetMs })
    scheduled += chunk.scheduled
    if (!chunk.nextCursor) return scheduled

    cursor = chunk.nextCursor
    if (await scheduleAutomationSyncContinuation(automationId, cursor)) return scheduled
    // Nowhere to hand off to (local run, or the queue is unavailable): carry on here.
  }
}

export async function resyncReviewRequestAutomationJobs(options: {
  studioId?: string | null
  limit?: number
} = {}) {
  const limit = Math.min(Math.max(Math.round(options.limit ?? 50), 1), 200)
  const automations = await db.automation.findMany({
    where: {
      status: "ACTIVE",
      trigger: "REVIEW_REQUEST",
      ...(options.studioId ? { studioId: options.studioId } : {}),
    },
    select: {
      id: true,
      studioId: true,
      name: true,
    },
    orderBy: {
      updatedAt: "desc",
    },
    take: limit,
  })

  let queuedJobs = 0
  const results: Array<{ automationId: string; studioId: string; name: string; queuedJobs: number }> = []

  for (const automation of automations) {
    const count = await syncAutomationJobsForAutomation(automation.id)
    queuedJobs += count
    results.push({
      automationId: automation.id,
      studioId: automation.studioId,
      name: automation.name,
      queuedJobs: count,
    })
  }

  return {
    automationCount: automations.length,
    queuedJobs,
    results,
  }
}

async function shouldSkipForBooking(job: AutomationJob) {
  if (!job.stopOnBooking || !supportsStopOnBooking(job.trigger)) {
    return false
  }

  const booking = await db.booking.findFirst({
    where: {
      studioId: job.studioId,
      clientId: job.clientId,
      status: { in: ["CONFIRMED", "COMPLETED"] },
      createdAt: { gt: job.triggeredAt },
    },
    select: { id: true },
  })

  return Boolean(booking)
}

async function shouldSkipForReply(job: AutomationJob & { automation: Automation }) {
  if (!hasStopOnReplyMarker(job.automation.body)) {
    return false
  }

  const priorSentJobs = await db.automationJob.findMany({
    where: {
      automationId: job.automationId,
      clientId: job.clientId,
      triggeredAt: job.triggeredAt,
      sentAt: { not: null },
      runAt: { lt: job.runAt },
    },
    select: { id: true },
  })

  if (priorSentJobs.length === 0) {
    return false
  }

  const reply = await db.message.findFirst({
    where: {
      studioId: job.studioId,
      clientId: job.clientId,
      channel: "EMAIL",
      direction: "INBOUND",
      createdAt: { gte: job.triggeredAt },
      replyToId: { in: priorSentJobs.map((sentJob) => sentJob.id) },
    },
    select: { id: true },
  })

  return Boolean(reply)
}

async function markJob(jobId: string, data: Partial<AutomationJob>) {
  return db.automationJob.update({
    where: { id: jobId },
    data,
  })
}

/**
 * A claimed job that failed before its message was sent goes back to PENDING
 * for the next run, or FAILED once it has used all its attempts: the same as a
 * failed send. Jobs this run no longer holds are left alone.
 */
async function releaseAutomationJobAfterError(jobId: string, error: unknown) {
  const message = error instanceof Error ? error.message : "Automation job failed"
  const job = await db.automationJob.findUnique({ where: { id: jobId }, select: { attempts: true } })
  const shouldRetry = (job?.attempts ?? MAX_AUTOMATION_JOB_ATTEMPTS) < MAX_AUTOMATION_JOB_ATTEMPTS
  const released = await db.automationJob.updateMany({
    where: { id: jobId, status: "PROCESSING" },
    data: shouldRetry
      ? { status: "PENDING", error: message, processedAt: null }
      : { status: "FAILED", error: message, processedAt: new Date() },
  })
  if (released.count === 0) return { handled: false, status: "not-held" as const }
  return shouldRetry ? { handled: true, status: "retry" as const } : { handled: true, status: "failed" as const }
}

async function sendAutomationJob(jobId: string) {
  const claim = await db.automationJob.updateMany({
    where: { id: jobId, status: "PENDING" },
    data: {
      status: "PROCESSING",
      attempts: { increment: 1 },
      lastAttemptAt: new Date(),
    },
  })

  if (claim.count === 0) {
    return { handled: false, status: "already-claimed" as const }
  }

  const job = await db.automationJob.findUnique({
    where: { id: jobId },
    include: {
      studio: {
        select: {
          id: true,
          name: true,
          subdomain: true,
          primaryColor: true,
          logoUrl: true,
          owner: {
            select: {
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          appConfig: {
            select: {
              supportEmail: true,
            },
          },
          emailConfig: {
            select: {
              replyToEmail: true,
            },
          },
        },
      },
      automation: {
        include: {
          targetSegments: {
            include: {
              segment: {
                select: { id: true, studioId: true, rules: true },
              },
            },
          },
          segment: {
            select: { id: true, studioId: true, rules: true },
          },
          formTemplate: {
            select: {
              id: true,
              title: true,
              description: true,
              content: true,
              type: true,
              status: true,
              deletedAt: true,
              schemaJson: true,
              isRequired: true,
              profileVisible: true,
              contactName: true,
              contactEmail: true,
              contactPhone: true,
            },
          },
        },
      },
      client: true,
      booking: true,
      teacherReview: true,
    },
  })

  if (!job) {
    return { handled: false, status: "missing" as const }
  }

  const moduleAccess = await getStudioModuleAccess(job.studioId)
  if (!moduleAccess.marketingEnabled) {
    await markJob(job.id, {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: "Marketing is disabled",
      processedAt: new Date(),
    })
    return { handled: true, status: "cancelled" as const }
  }

  if (job.automation.status !== "ACTIVE") {
    await markJob(job.id, {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: "Automation is not active",
      processedAt: new Date(),
    })
    return { handled: true, status: "cancelled" as const }
  }

  if (job.bookingId && job.trigger !== "BOOKING_CANCELLED") {
    const booking = await db.booking.findUnique({ where: { id: job.bookingId }, select: { status: true } })
    if (!booking || !ACTIVE_BOOKING_STATUSES.includes(booking.status)) {
      await markJob(job.id, {
        status: "CANCELLED",
        cancelledAt: new Date(),
        skippedReason: "Booking is no longer active",
        processedAt: new Date(),
      })
      return { handled: true, status: "cancelled" as const }
    }
  }

  if (job.teacherReviewId) {
    const review = await db.teacherReview.findUnique({ where: { id: job.teacherReviewId }, select: { status: true } })
    if (!review || review.status !== "REQUESTED") {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: "Review already handled",
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }
  }

  // "Joins a group": someone who has left the group (for example by buying the
  // pack a group was waiting for) is not sent the rest of the sequence. If the
  // group can't be checked right now, the job is retried like a failed send.
  if (job.trigger === "SEGMENT_JOINED") {
    let stillInGroup: boolean
    try {
      stillInGroup = await clientIsInAnyAutomationSegment(job.automation, job.clientId)
    } catch (error) {
      console.error(`[automation] group check failed for job ${job.id}`, error)
      return releaseAutomationJobAfterError(job.id, error)
    }
    if (!stillInGroup) {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: "Client left the segment",
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }
  }

  // "Class pack running low": not sent to someone who has bought more credits since.
  let creditsLeftNow: number | null = null
  if (job.trigger === "CREDITS_LOW") {
    creditsLeftNow = await loadClientCreditsLeft(job.studioId, job.clientId)
    if (!isCreditsLow(creditsLeftNow, job.automation.creditsThreshold)) {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: "Client has more credits now",
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }
  }

  // "Fill quiet classes": checked again at the moment of sending. Not sent once the class is full,
  // cancelled or about to start, once they have booked it or joined its waiting list, or when they
  // had another of these emails within the cool-down. Outside 09:00-21:00 studio time it waits for
  // the next morning (when the class is still far enough away), so nobody is emailed at night.
  let fillQuietClassRefresh: { classDay: string; spotsLeft: string } | null = null
  if (job.trigger === "FILL_QUIET_CLASSES") {
    const now = new Date()
    if (!(await isStudioFeatureOn(job.studioId, FILL_QUIET_CLASSES_SWITCH))) {
      await markJob(job.id, {
        status: "CANCELLED",
        cancelledAt: now,
        skippedReason: "Fill quiet classes is switched off for this studio",
        processedAt: now,
      })
      return { handled: true, status: "cancelled" as const }
    }
    const settings = normalizeFillQuietClassesSettings(job.automation.fillClassSettings)
    const check = await fillQuietClassStopReason({
      classSessionId: job.classSessionId,
      clientId: job.clientId,
      jobId: job.id,
      studioId: job.studioId,
      cooldownDays: settings.cooldownDays,
      now,
    })
    if (check.reason !== null) {
      await markJob(job.id, { status: "SKIPPED", skippedReason: check.reason, processedAt: now })
      return { handled: true, status: "skipped" as const }
    }
    const studio = await loadFillQuietClassesStudio(job.studioId)
    const timeZone = studio?.timeZone || "UTC"
    if (!isWithinFillQuietClassesSendingHours(now, timeZone)) {
      const nextStart = nextFillQuietClassesSendingStart(now, timeZone)
      if (check.startTime.getTime() - nextStart.getTime() < 2 * 60 * 60000) {
        await markJob(job.id, { status: "SKIPPED", skippedReason: "Outside sending hours, too close to the class", processedAt: now })
        return { handled: true, status: "skipped" as const }
      }
      // Back in the queue (not a used attempt) for 09:00.
      await markJob(job.id, {
        status: "PENDING",
        runAt: nextStart,
        attempts: Math.max(0, job.attempts - 1),
        processedAt: null,
        dispatchScheduledAt: null,
      })
      return { handled: true, status: "retry" as const }
    }
    fillQuietClassRefresh = {
      classDay: describeClassDay(check.startTime, now, check.timeZone),
      spotsLeft: describeSpotsLeft(check.spotsLeft),
    }
  }

  if (job.trigger === "SIGNUP_NO_BOOKING" && (await clientHasAnyBooking(job.studioId, job.clientId))) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "Client has booked",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  if (await shouldSkipForBooking(job)) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "Stopped because client booked",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  if (await shouldSkipForReply(job)) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "Stopped because client replied",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  const vars = JSON.parse(job.templateVars || "{}") as TemplateVars
  if (creditsLeftNow !== null) vars.creditsLeft = describeCreditsLeft(creditsLeftNow)
  if (fillQuietClassRefresh) Object.assign(vars, fillQuietClassRefresh)
  const formsBaseUrl = getAppBaseUrl()
  const existingMessage = await db.message.findFirst({
    where: {
      studioId: job.studioId,
      automationId: job.automationId,
      replyToId: job.id,
      status: { in: [...AUTOMATION_MESSAGE_SUCCESS_STATUSES] },
    },
    select: { id: true, status: true },
  })

  if (existingMessage) {
    await markJob(job.id, {
      status: "SENT",
      sentAt: new Date(),
      processedAt: new Date(),
      skippedReason: "Message already exists",
    })
    return { handled: true, status: "sent" as const }
  }

  const targetEmail = job.client.email?.trim()
  const targetPhone = job.client.phone?.trim()
  const conversationThreadId = `s_${job.studioId}_c_${job.clientId}`

  if (job.channel === "EMAIL" && !targetEmail) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "No email address",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  if (job.channel === "SMS" && !targetPhone) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "No phone number",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  if ((job.channel === "EMAIL" || job.channel === "SMS") && !canReachMarketingClient(job.channel, job.client)) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "Marketing consent not recorded",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  // A personal refer a friend link: this person's own link, made now if they don't have one. While
  // refer a friend is off for members the message is skipped (with the reason), never sent with a
  // blank or dead link. A lookup that fails is retried like a failed send.
  if (usesReferralLinkVariable(job.subject, job.body, job.htmlBody)) {
    let referralLink: string | null
    try {
      const program = await loadLiveReferralProgram(job.studioId).catch((error) => {
        if (isMissingReferralTable(error)) return null
        throw error
      })
      referralLink = program ? referralShareUrl((await getOrCreateReferralLink(job.studioId, job.client)).code) : null
    } catch (error) {
      console.error(`[automation] refer a friend link failed for job ${job.id}`, error)
      return releaseAutomationJobAfterError(job.id, error)
    }
    if (!referralLink) {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: REFERRAL_LINK_OFF_SKIP_REASON,
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }
    vars.referralLink = referralLink
  }

  const optOutUrl =
    job.channel === "EMAIL" || job.channel === "SMS"
      ? buildMarketingOptOutUrl({
          studioId: job.studioId,
          clientId: job.clientId,
          channel: job.channel,
          email: job.client.email,
        })
      : null

  if (job.automation.formTemplate) {
    if (!moduleAccess.formsEnabled) {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: "Forms & Waivers are disabled",
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }

    if (job.automation.formTemplate.deletedAt || job.automation.formTemplate.status !== "PUBLISHED") {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: "Form template is not available",
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }

    if (job.automation.formTemplate.type === "WAIVER" && job.channel !== "EMAIL") {
      await markJob(job.id, {
        status: "SKIPPED",
        skippedReason: "Waivers must be sent by email",
        processedAt: new Date(),
      })
      return { handled: true, status: "skipped" as const }
    }

    const existingFormRequest = await db.clientFormRequest.findFirst({
      where: {
        studioId: job.studioId,
        clientId: job.clientId,
        templateId: job.automation.formTemplate.id,
        status: { in: ["SENT", "OPENED"] },
      },
      orderBy: { createdAt: "desc" },
    })

    const formLink =
      existingFormRequest?.token
        ? buildPublicFormUrl(formsBaseUrl, existingFormRequest.token)
        : (
            await createClientFormRequest({
              studio: job.studio,
              client: {
                id: job.client.id,
                firstName: job.client.firstName,
                lastName: job.client.lastName,
                email: job.client.email,
                phone: job.client.phone,
              },
              template: job.automation.formTemplate,
              deliveryChannel: job.channel === "EMAIL" ? "EMAIL" : job.channel === "SMS" ? "SMS" : "MANUAL",
              baseUrl: formsBaseUrl,
              sendNotification: false,
            })
          ).publicUrl

    vars.formLink = formLink
    vars.formTitle = job.automation.formTemplate.title
  }

  // Filled in for every automation, whatever was stored when the job was queued.
  vars.firstName = vars.firstName || job.client.firstName
  vars.lastName = vars.lastName || job.client.lastName
  vars.studioName = vars.studioName || job.studio.name
  if (!vars.bookingLink && job.studio.subdomain) {
    try {
      vars.bookingLink = buildCampaignBookingLink({ baseUrl: formsBaseUrl, subdomain: job.studio.subdomain })
    } catch (error) {
      console.error(`[automation] could not build booking link for job ${job.id}`, error)
    }
  }
  // The builder offers {date} and {time}; older copy used {{classDate}} / {{classTime}}.
  if (vars.classDate && !vars.date) vars.date = vars.classDate
  if (vars.classTime && !vars.time) vars.time = vars.classTime

  // A follow-up can carry a review link too. The review row is only created
  // here, once the class is over and only when the copy actually uses the link.
  const usesReviewLink = [job.subject, job.body, job.htmlBody].some((text) => text?.includes("reviewLink"))
  if (job.trigger === "CLASS_FOLLOWUP" && usesReviewLink && !vars.reviewLink && job.bookingId) {
    const followUpBooking = await loadBookingForAutomation(job.bookingId)
    if (followUpBooking) {
      const review = await createTeacherReviewForBooking(followUpBooking)
      if (review?.reviewToken && review.status === "REQUESTED") {
        vars.reviewLink = buildTeacherReviewLink(review.reviewToken)
      }
    }
  }

  // Same renderer as the builder's "Send a test": {name} and {{name}} both fill in.
  // Marketing texts end with the studio's own opt-out line (src/lib/texts).
  const rendered = renderAutomationMessage({
    channel: job.channel === "SMS" ? "SMS" : "EMAIL",
    subject: job.subject,
    body: job.body,
    htmlBody: job.htmlBody,
    vars,
    optOutUrl,
    smsFooter: job.channel === "SMS" ? (await loadMarketingTextFooter(job.studioId))(job.clientId) : undefined,
    addReviewLink: job.trigger === "REVIEW_REQUEST",
  })
  const renderedSubject = rendered.subject
  const renderedBody = rendered.body
  const renderedHtmlBody = rendered.htmlBody

  const studioEmailConfig = job.channel === "EMAIL" ? await getStudioFromAddress(job.studioId) : null

  const queued = await db.message.create({
    data: {
      channel: job.channel,
      direction: "OUTBOUND",
      status: "QUEUED",
      subject: renderedSubject,
      body: renderedBody,
      htmlBody: renderedHtmlBody,
      fromAddress: job.channel === "EMAIL" ? studioEmailConfig?.from || `automation@${job.studioId}.local` : "automation",
      toAddress: job.channel === "EMAIL" ? targetEmail! : targetPhone!,
      fromName: `${job.studio.name} Automations`,
      toName: `${job.client.firstName} ${job.client.lastName}`.trim(),
      threadId: conversationThreadId,
      replyToId: job.id,
      studioId: job.studioId,
      clientId: job.clientId,
      automationId: job.automationId,
    },
  })

  try {
    if (job.channel === "EMAIL") {
      const emailResult = await sendEmail({
        studioId: job.studioId,
        to: targetEmail!,
        subject: renderedSubject || job.automation.name,
        html: renderedHtmlBody || `<p>${renderedBody.replace(/\n/g, "<br>")}</p>`,
        text: renderedBody,
        replyTo: generateAutomationJobReplyAddress(job.id, studioEmailConfig?.replyDomain),
        // Same as campaigns: the inbox's own "Unsubscribe" button opts them out in one click.
        ...(optOutUrl
          ? {
              headers: {
                "List-Unsubscribe": `<${optOutUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }
          : {}),
      })

      if (!emailResult.success) {
        throw new Error(emailResult.error || "Email send failed")
      }

      await db.message.update({
        where: { id: queued.id },
        data: {
          status: "SENT",
          sentAt: new Date(),
          externalId: emailResult.messageId || null,
          threadId: conversationThreadId,
          replyToId: job.id,
        },
      })
    }

    if (job.channel === "SMS") {
      // From the studio's own Twilio account, only with texts and marketing texts switched on.
      const smsResult = await sendSMS(job.studioId, {
        to: targetPhone!,
        body: renderedBody,
        clientId: job.clientId,
        kind: "MARKETING",
        dedupeKey: `automation:${job.id}`,
        messageId: queued.id,
      })

      if (smsResult.skipped) {
        const reason = smsResult.error || "Text not sent"
        await db.message.update({ where: { id: queued.id }, data: { status: "FAILED", failedReason: reason } })
        await markJob(job.id, { status: "SKIPPED", skippedReason: reason, processedAt: new Date() })
        return { handled: true, status: "skipped" as const }
      }

      if (!smsResult.success) {
        // Like campaign texts, a failed text is final: Twilio has no idempotency key, so a retry
        // could text the customer twice, and a repeat must never be recorded as sent.
        const reason = smsResult.error || "SMS send failed"
        await db.message.update({ where: { id: queued.id }, data: { status: "FAILED", failedReason: reason } })
        await markJob(job.id, { status: "FAILED", error: reason, processedAt: new Date() })
        return { handled: true, status: "failed" as const }
      }

      await db.message.update({
        where: { id: queued.id },
        data: {
          status: "SENT",
          sentAt: new Date(),
          externalId: smsResult.messageId || null,
        },
      })
    }

    await db.automation.update({
      where: { id: job.automationId },
      data: {
        totalSent: { increment: 1 },
        totalDelivered: { increment: 1 },
      },
    })

    await markJob(job.id, {
      status: "SENT",
      sentAt: new Date(),
      processedAt: new Date(),
      error: null,
    })

    if (job.trigger === "BIRTHDAY") {
      void queueBirthdayJobsForClient(job.studioId, job.clientId, {
        startYear: job.runAt.getUTCFullYear() + 2,
        yearCount: 1,
      }).catch((birthdayError) => {
        console.error("Failed to top up birthday automation jobs:", birthdayError)
      })
    }

    return { handled: true, status: "sent" as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Automation job failed"

    const shouldRetry = job.attempts < MAX_AUTOMATION_JOB_ATTEMPTS

    await db.message.update({
      where: { id: queued.id },
      data: {
        status: "FAILED",
        failedReason: message,
      },
    })

    if (shouldRetry) {
      await markJob(job.id, {
        status: "PENDING",
        error: message,
        processedAt: null,
      })
      return { handled: true, status: "retry" as const }
    }

    await markJob(job.id, {
      status: "FAILED",
      error: message,
      processedAt: new Date(),
    })

    return { handled: true, status: "failed" as const }
  }
}

export async function processAutomationJobById(jobId: string) {
  return sendAutomationJob(jobId)
}

export async function recoverStaleProcessingAutomationJobs(now = new Date()) {
  const staleBefore = new Date(now.getTime() - STALE_PROCESSING_JOB_MS)
  const result = await db.automationJob.updateMany({
    where: {
      status: "PROCESSING",
      attempts: { lt: MAX_AUTOMATION_JOB_ATTEMPTS },
      OR: [
        { lastAttemptAt: null },
        { lastAttemptAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "PENDING",
      error: "Recovered stale processing job",
      processedAt: null,
    },
  })

  return result.count
}

export async function processDueAutomationJobs(limit = 100) {
  const startedAt = Date.now()
  const recovered = await recoverStaleProcessingAutomationJobs()
  // "Joins a segment" has no event to hook, so segment membership is re-checked
  // here on the worker's clock (throttled per automation) before sending.
  await syncSegmentJoinedAutomations().catch((error) => {
    console.error("[automation] segment-joined sync failed", error)
  })
  // "Fill quiet classes" looks for classes running low on the same clock.
  await syncFillQuietClassesAutomations().catch((error) => {
    console.error("[automation] fill-quiet-classes sync failed", error)
  })
  const dueNow = { status: "PENDING" as const, runAt: { lte: new Date() } }
  const urgentJobs = await db.automationJob.findMany({
    where: { ...dueNow, trigger: { notIn: BULK_BACKLOG_TRIGGERS } },
    orderBy: { runAt: "asc" },
    take: limit,
    select: { id: true },
  })
  const backlogJobs = await db.automationJob.findMany({
    where: { ...dueNow, trigger: { in: BULK_BACKLOG_TRIGGERS } },
    orderBy: { runAt: "asc" },
    take: limit,
    select: { id: true },
  })
  const dueJobIds = pickDueAutomationJobIds({
    urgent: urgentJobs.map((job) => job.id),
    backlog: backlogJobs.map((job) => job.id),
    limit,
  })

  const counts = await runDueAutomationJobs({
    jobIds: dueJobIds,
    send: sendAutomationJob,
    onError: (jobId, error) => {
      console.error(`[automation] job ${jobId} failed before sending`, error)
      return releaseAutomationJobAfterError(jobId, error)
    },
    outOfTime: () => Date.now() - startedAt >= DUE_JOBS_RUN_BUDGET_MS,
  })

  return { recovered, ...counts }
}
