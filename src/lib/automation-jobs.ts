import {
  Automation,
  AutomationJob,
  AutomationStep,
  AutomationTrigger,
  BookingStatus,
  Client,
  MessageChannel,
} from "@prisma/client"
import { db } from "@/lib/db"
import { sendSMS } from "@/lib/communications"
import { sendStudioEmail } from "@/lib/email"
import { fallbackAutomationStep, type AutomationChainStep } from "@/lib/automation-chain"
import { hasStopOnBookingMarker, stripAutomationBodyMarkers } from "@/lib/automation-metadata"
import { buildTeacherReviewLink, createTeacherReviewToken } from "@/lib/teacher-reviews"

const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ["CONFIRMED", "COMPLETED"]
const CANCELLABLE_JOB_STATUSES = ["PENDING", "PROCESSING"] as const
const SUPPORTED_EVENT_TRIGGERS: AutomationTrigger[] = [
  "WELCOME",
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "CLASS_REMINDER",
  "CLASS_FOLLOWUP",
  "REVIEW_REQUEST",
]

type AutomationWithSteps = Automation & {
  steps: AutomationStep[]
  studio: {
    id: string
    name: string
  }
}

type BookingRecord = Awaited<ReturnType<typeof loadBookingForAutomation>>
type WelcomeClientRecord = Awaited<ReturnType<typeof loadClientForWelcomeAutomation>>

type TemplateVars = Record<string, string>

type JobSeed = {
  automation: AutomationWithSteps
  step: AutomationChainStep
  client: Client
  templateVars: TemplateVars
  triggeredAt: Date
  runAt: Date
  idempotencyKey: string
  bookingId?: string | null
  classSessionId?: string | null
  teacherReviewId?: string | null
}

function renderTemplate(template: string, vars: TemplateVars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_full, key: string) => vars[key] ?? "")
}

function toDateLabel(date: Date) {
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  })
}

function toTimeLabel(date: Date) {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  })
}

function supportsStopOnBooking(trigger: AutomationTrigger) {
  return (
    trigger === "WELCOME" ||
    trigger === "CLIENT_INACTIVE" ||
    trigger === "BIRTHDAY" ||
    trigger === "MEMBERSHIP_EXPIRING" ||
    trigger === "BOOKING_CANCELLED"
  )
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
        select: { id: true, name: true },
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
        select: { id: true, name: true },
      },
    },
  })
}

async function loadBookingForAutomation(bookingId: string) {
  return db.booking.findUnique({
    where: { id: bookingId },
    include: {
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
        select: { id: true, name: true },
      },
    },
  })
}

async function createTeacherReviewForBooking(booking: NonNullable<BookingRecord>) {
  if (booking.teacherReview) {
    return booking.teacherReview
  }

  return db.teacherReview.create({
    data: {
      reviewToken: createTeacherReviewToken(),
      studioId: booking.studioId,
      teacherId: booking.classSession.teacherId,
      clientId: booking.clientId,
      classSessionId: booking.classSessionId,
      bookingId: booking.id,
    },
  })
}

function buildBookingTemplateVars(booking: NonNullable<BookingRecord>): TemplateVars {
  return {
    firstName: booking.client.firstName,
    lastName: booking.client.lastName,
    className: booking.classSession.classType.name,
    classDate: toDateLabel(new Date(booking.classSession.startTime)),
    classTime: toTimeLabel(new Date(booking.classSession.startTime)),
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

async function createJobs(seeds: JobSeed[]) {
  if (seeds.length === 0) return 0

  const created = await db.automationJob.createMany({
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
      stopOnBooking: hasStopOnBookingMarker(seed.automation.body),
    })),
    skipDuplicates: true,
  })

  return created.count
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
  return steps
    .map((step) => {
      const runAt = new Date(triggeredAt.getTime() + step.delayMinutes * 60 * 1000)
      return {
        automation,
        step,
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
        select: { id: true, name: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  const vars = buildWelcomeTemplateVars(client)
  const seeds = automations.flatMap((automation) =>
    buildJobSeeds({
      automation,
      client,
      templateVars: vars,
      triggeredAt: client.createdAt,
      idempotencyPrefix: `automation:${automation.id}:welcome:${client.id}`,
    })
  )

  return createJobs(seeds)
}

async function queueBookingEventJobs(bookingId: string, trigger: "BOOKING_CONFIRMED" | "BOOKING_CANCELLED" | "CLASS_REMINDER" | "CLASS_FOLLOWUP") {
  const booking = await loadBookingForAutomation(bookingId)
  if (!booking) return 0

  const automations = await db.automation.findMany({
    where: {
      studioId: booking.studioId,
      status: "ACTIVE",
      trigger,
    },
    include: {
      studio: {
        select: { id: true, name: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  const vars = buildBookingTemplateVars(booking)
  const now = new Date()
  const seeds: JobSeed[] = []

  for (const automation of automations) {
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

  return createJobs(seeds)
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
        select: { id: true, name: true },
      },
      steps: {
        orderBy: { stepOrder: "asc" },
      },
    },
  })

  if (automations.length === 0) return 0

  await db.automationJob.updateMany({
    where: {
      studioId,
      clientId,
      trigger: "REVIEW_REQUEST",
      status: { in: [...CANCELLABLE_JOB_STATUSES] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: "Review jobs resynced",
    },
  })

  const bookings = await db.booking.findMany({
    where: {
      studioId,
      clientId,
      status: { in: ACTIVE_BOOKING_STATUSES },
      classSession: {
        endTime: { gt: new Date() },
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
        select: { id: true, name: true },
      },
    },
    orderBy: [
      { classSession: { endTime: "asc" } },
      { createdAt: "asc" },
    ],
  })

  const now = Date.now()
  const seeds: JobSeed[] = []

  for (const automation of automations) {
    const frequency = Math.max(1, automation.reviewRequestFrequency ?? 5)
    let count = 0

    for (const booking of bookings) {
      if (automation.locationId && automation.locationId !== booking.classSession.locationId) {
        continue
      }

      count += 1
      if (count % frequency !== 0) continue

      if (booking.teacherReview && booking.teacherReview.status !== "REQUESTED") {
        continue
      }

      const review = await createTeacherReviewForBooking(booking)
      const vars = {
        ...buildBookingTemplateVars(booking),
        reviewLink: buildTeacherReviewLink(review.reviewToken),
      }
      const triggeredAt = new Date(booking.classSession.endTime)
      if (triggeredAt.getTime() <= now) {
        continue
      }

      seeds.push(
        ...buildJobSeeds({
          automation,
          client: booking.client,
          templateVars: vars,
          triggeredAt,
          idempotencyPrefix: `automation:${automation.id}:review_request:${booking.id}`,
          bookingId: booking.id,
          classSessionId: booking.classSessionId,
          teacherReviewId: review.id,
        })
      )
    }
  }

  return createJobs(seeds)
}

export async function scheduleAutomationJobsForClientSignup(clientId: string) {
  return queueWelcomeJobsForClient(clientId)
}

export async function scheduleAutomationJobsForBookingCreated(bookingId: string) {
  const [confirmed, reminders, followUps, reviews] = await Promise.all([
    queueBookingEventJobs(bookingId, "BOOKING_CONFIRMED"),
    queueBookingEventJobs(bookingId, "CLASS_REMINDER"),
    queueBookingEventJobs(bookingId, "CLASS_FOLLOWUP"),
    (async () => {
      const booking = await db.booking.findUnique({ where: { id: bookingId }, select: { studioId: true, clientId: true } })
      if (!booking) return 0
      return resyncReviewJobsForClient(booking.studioId, booking.clientId)
    })(),
  ])

  return confirmed + reminders + followUps + reviews
}

export async function scheduleAutomationJobsForBookingCancelled(bookingId: string) {
  const booking = await db.booking.findUnique({ where: { id: bookingId }, select: { studioId: true, clientId: true } })
  if (!booking) return 0

  await cancelPendingAutomationJobsForBooking(bookingId, "Booking cancelled")
  const [cancelled, reviews] = await Promise.all([
    queueBookingEventJobs(bookingId, "BOOKING_CANCELLED"),
    resyncReviewJobsForClient(booking.studioId, booking.clientId),
  ])
  return cancelled + reviews
}

export async function cancelPendingAutomationJobsForBooking(bookingId: string, reason = "Booking changed") {
  const result = await db.automationJob.updateMany({
    where: {
      bookingId,
      status: { in: [...CANCELLABLE_JOB_STATUSES] },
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
      status: { in: [...CANCELLABLE_JOB_STATUSES] },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      skippedReason: reason,
    },
  })

  return result.count
}

export async function syncAutomationJobsForAutomation(automationId: string) {
  const automation = await loadActiveAutomation(automationId)
  if (!automation || automation.status !== "ACTIVE") return 0

  if (!SUPPORTED_EVENT_TRIGGERS.includes(automation.trigger)) {
    return 0
  }

  if (automation.trigger === "WELCOME" || automation.trigger === "BOOKING_CONFIRMED" || automation.trigger === "BOOKING_CANCELLED") {
    return 0
  }

  await cancelPendingAutomationJobsForAutomation(automationId, "Automation resynced")

  if (automation.trigger === "REVIEW_REQUEST") {
    const clientRows = await db.booking.findMany({
      where: {
        studioId: automation.studioId,
        status: { in: ACTIVE_BOOKING_STATUSES },
        classSession: {
          endTime: { gt: new Date() },
        },
        ...(automation.locationId
          ? { classSession: { endTime: { gt: new Date() }, locationId: automation.locationId } }
          : {}),
      },
      select: { clientId: true },
      distinct: ["clientId"],
    })

    let total = 0
    for (const row of clientRows) {
      total += await resyncReviewJobsForClient(automation.studioId, row.clientId)
    }
    return total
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

  let total = 0
  for (const booking of bookings) {
    if (automation.trigger === "CLASS_REMINDER") {
      total += await queueBookingEventJobs(booking.id, "CLASS_REMINDER")
    }
    if (automation.trigger === "CLASS_FOLLOWUP") {
      total += await queueBookingEventJobs(booking.id, "CLASS_FOLLOWUP")
    }
  }
  return total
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

async function markJob(jobId: string, data: Partial<AutomationJob>) {
  return db.automationJob.update({
    where: { id: jobId },
    data,
  })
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
      studio: { select: { id: true, name: true } },
      automation: true,
      client: true,
      booking: true,
      teacherReview: true,
    },
  })

  if (!job) {
    return { handled: false, status: "missing" as const }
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

  if (await shouldSkipForBooking(job)) {
    await markJob(job.id, {
      status: "SKIPPED",
      skippedReason: "Stopped because client booked",
      processedAt: new Date(),
    })
    return { handled: true, status: "skipped" as const }
  }

  const vars = JSON.parse(job.templateVars || "{}") as TemplateVars
  const existingMessage = await db.message.findFirst({
    where: {
      studioId: job.studioId,
      automationId: job.automationId,
      threadId: job.idempotencyKey,
    },
    select: { id: true },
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

  const renderedSubject = job.subject ? renderTemplate(job.subject, vars) : null
  const renderedBody = renderTemplate(job.body, vars)
  const renderedHtmlBody = job.htmlBody ? renderTemplate(job.htmlBody, vars) : null

  const targetEmail = job.client.email?.trim()
  const targetPhone = job.client.phone?.trim()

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

  const queued = await db.message.create({
    data: {
      channel: job.channel,
      direction: "OUTBOUND",
      status: "QUEUED",
      subject: renderedSubject,
      body: renderedBody,
      htmlBody: renderedHtmlBody,
      fromAddress: job.channel === "EMAIL" ? `automation@${job.studioId}.local` : "automation",
      toAddress: job.channel === "EMAIL" ? targetEmail! : targetPhone!,
      fromName: `${job.studio.name} Automations`,
      toName: `${job.client.firstName} ${job.client.lastName}`.trim(),
      threadId: job.idempotencyKey,
      studioId: job.studioId,
      clientId: job.clientId,
      automationId: job.automationId,
    },
  })

  try {
    if (job.channel === "EMAIL") {
      const emailResult = await sendStudioEmail(job.studioId, {
        to: targetEmail!,
        subject: renderedSubject || job.automation.name,
        html: renderedHtmlBody || `<p>${renderedBody.replace(/\n/g, "<br>")}</p>`,
        text: renderedBody,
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
        },
      })
    }

    if (job.channel === "SMS") {
      const smsResult = await sendSMS({
        to: targetPhone!,
        body: renderedBody,
      })

      if (!smsResult.success) {
        throw new Error(smsResult.error || "SMS send failed")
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

    return { handled: true, status: "sent" as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Automation job failed"

    await db.message.update({
      where: { id: queued.id },
      data: {
        status: "FAILED",
        failedReason: message,
      },
    })

    await markJob(job.id, {
      status: "FAILED",
      error: message,
      processedAt: new Date(),
    })

    return { handled: true, status: "failed" as const }
  }
}

export async function processDueAutomationJobs(limit = 100) {
  const dueJobs = await db.automationJob.findMany({
    where: {
      status: "PENDING",
      runAt: { lte: new Date() },
    },
    orderBy: { runAt: "asc" },
    take: limit,
    select: { id: true },
  })

  let sent = 0
  let skipped = 0
  let failed = 0

  for (const job of dueJobs) {
    const result = await sendAutomationJob(job.id)
    if (!result.handled) continue
    if (result.status === "sent") sent += 1
    else if (result.status === "failed") failed += 1
    else skipped += 1
  }

  return {
    processed: dueJobs.length,
    sent,
    skipped,
    failed,
  }
}
