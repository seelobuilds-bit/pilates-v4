import { randomBytes } from "crypto"
import {
  LaunchEmailRecipientStatus,
  LaunchEmailRunStatus,
  Prisma,
} from "@prisma/client"
import { db } from "@/lib/db"
import { sendStudioEmail, sendStudioEmailToClient } from "@/lib/email"

export const REFORMED_LAUNCH_SUBDOMAIN = "reformed"
export const LAUNCH_LINK_TTL_HOURS = 30 * 24
export const PROVIDER_SEND_ENV = "REFORMED_LAUNCH_EMAILS_PROVIDER_SEND_ENABLED"

export type LaunchAudience = "CLIENT" | "TEACHER"

type RecipientSeed = {
  targetId: string
  email: string
  name: string
}

type LaunchMessage = {
  subject: string
  body: string
}

export function isProviderSendEnabled() {
  return process.env[PROVIDER_SEND_ENV] === "true"
}

export function getConfirmationPhrase(audience: LaunchAudience) {
  return audience === "CLIENT" ? "CONFIRM REFORMED CLIENT LAUNCH" : "CONFIRM REFORMED TEACHER LAUNCH"
}

export function getResendConfirmationPhrase(audience: LaunchAudience) {
  return audience === "CLIENT" ? "RESEND REFORMED CLIENT" : "RESEND REFORMED TEACHER"
}

export function normalizeLaunchAudience(value: unknown): LaunchAudience | null {
  const normalized = String(value || "").trim().toUpperCase()
  return normalized === "CLIENT" || normalized === "TEACHER" ? normalized : null
}

export function defaultLaunchMessage(audience: LaunchAudience, studioName = "Reformed") {
  if (audience === "TEACHER") {
    return {
      subject: "Your Reformed teacher dashboard is ready",
      body: [
        "Hi {{firstName}},",
        "",
        "Your Reformed teacher dashboard is ready on Current.",
        "",
        "Set your password using this secure link within 30 days:",
        "{{setupUrl}}",
        "",
        "Once complete, you will be taken straight to your teacher dashboard.",
        "",
        `${studioName}`,
      ].join("\n"),
    }
  }

  return {
    subject: "Your Reformed account is ready",
    body: [
      "Hi {{firstName}},",
      "",
      "Your Reformed account is ready on Current.",
      "",
      "Set your password using this secure link within 30 days:",
      "{{setupUrl}}",
      "",
      "Once complete, you will be taken straight to your account dashboard.",
      "",
      `${studioName}`,
    ].join("\n"),
  }
}

export async function getReformedStudio() {
  return db.studio.findUnique({
    where: { subdomain: REFORMED_LAUNCH_SUBDOMAIN },
    select: {
      id: true,
      name: true,
      subdomain: true,
      clients: {
        where: {
          isActive: true,
          email: { not: "" },
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          resetTokenExpiry: true,
          password: true,
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      },
      teachers: {
        where: { isActive: true },
        select: {
          id: true,
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              resetTokenExpiry: true,
              password: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  })
}

export function recipientsForAudience(
  studio: NonNullable<Awaited<ReturnType<typeof getReformedStudio>>>,
  audience: LaunchAudience
): RecipientSeed[] {
  if (audience === "TEACHER") {
    return studio.teachers
      .map((teacher) => ({
        targetId: teacher.user.id,
        email: teacher.user.email,
        name: `${teacher.user.firstName} ${teacher.user.lastName}`.trim(),
      }))
      .filter((recipient) => recipient.email.trim().length > 0)
  }

  return studio.clients
    .map((client) => ({
      targetId: client.id,
      email: client.email,
      name: `${client.firstName} ${client.lastName}`.trim(),
    }))
    .filter((recipient) => recipient.email.trim().length > 0)
}

export function buildSetupUrl(args: {
  baseUrl: string
  subdomain: string
  audience: LaunchAudience
  token: string
}) {
  const baseUrl = args.baseUrl.replace(/\/$/, "")
  if (args.audience === "TEACHER") {
    return `${baseUrl}/reset-password?token=${args.token}&mode=setup&launch=reformed`
  }
  return `${baseUrl}/${args.subdomain}/reset-password?token=${args.token}&mode=setup&launch=reformed`
}

export function renderLaunchMessage(
  message: LaunchMessage,
  variables: Record<string, string>,
  options: { buttonColor?: string | null } = {}
) {
  const replace = (value: string) =>
    Object.entries(variables).reduce(
      (next, [key, replacement]) => next.replace(new RegExp(`{{${key}}}`, "g"), replacement),
      value
    )

  const subject = replace(message.subject)
  const text = replace(message.body)
  const setupUrl = variables.setupUrl || ""
  const htmlLines = text
    .split("\n")
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed) return "<div style=\"height:12px;line-height:12px;\">&nbsp;</div>"
      if (setupUrl && (trimmed === setupUrl || trimmed === "[ Set My Password ]")) {
        return renderSetupButton(setupUrl, options.buttonColor)
      }
      if (setupUrl && trimmed.toLowerCase().includes("[password link]")) {
        return `<p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:#4b5563;">or copy this link into your browser:<br><a href="${escapeAttribute(setupUrl)}" style="color:#111827;text-decoration:underline;word-break:break-all;">${escapeHtml(setupUrl)}</a></p>`
      }
      return `<p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:#111827;">${escapeHtml(trimmed)}</p>`
    })
    .join("")
  // Content only. The sender puts it inside the studio's branded card (logo,
  // colours, footer), the same as every other email.
  const html = `<div style="color:#111827;">${htmlLines}</div>`

  return { subject, text, html }
}

function renderSetupButton(setupUrl: string, buttonColor?: string | null) {
  const color = /^#[0-9a-fA-F]{6}$/.test(buttonColor || "") ? buttonColor : null
  const background = color ? `background:${color}` : "background:#111111"
  return `<div style="margin:22px 0 10px;"><a href="${escapeAttribute(setupUrl)}" style="display:inline-block;${background};color:#ffffff;text-decoration:none;border-radius:999px;padding:14px 26px;font-size:15px;font-weight:700;line-height:1.2;">Set My Password</a></div>`
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function escapeAttribute(value: string) {
  return escapeHtml(value).replace(/`/g, "&#96;")
}

export async function createLaunchRun(args: {
  audience: LaunchAudience
  subject?: string
  body?: string
  testRecipientEmail?: string | null
  status: LaunchEmailRunStatus
  createdByUserId?: string | null
}) {
  const studio = await getReformedStudio()
  if (!studio) throw new Error("Reformed studio was not found")

  const defaults = defaultLaunchMessage(args.audience, studio.name)
  const recipients = recipientsForAudience(studio, args.audience)
  const run = await db.launchEmailAuditRun.create({
    data: {
      studioId: studio.id,
      studioSubdomain: studio.subdomain,
      audience: args.audience,
      status: args.status,
      subject: args.subject?.trim() || defaults.subject,
      body: args.body?.trim() || defaults.body,
      testRecipientEmail: args.testRecipientEmail?.trim() || null,
      confirmationPhrase: getConfirmationPhrase(args.audience),
      providerSend: isProviderSendEnabled(),
      totalRecipients: recipients.length,
      createdByUserId: args.createdByUserId || null,
      metadata: {
        providerSendEnv: PROVIDER_SEND_ENV,
        linkTtlHours: LAUNCH_LINK_TTL_HOURS,
      },
      recipients: {
        create: recipients.map((recipient) => ({
          audience: args.audience,
          targetId: recipient.targetId,
          email: recipient.email,
          name: recipient.name,
          status: LaunchEmailRecipientStatus.DRY_RUN,
        })),
      },
    },
    include: { recipients: { orderBy: { name: "asc" } } },
  })

  return run
}

export async function recordTestSend(args: {
  runId: string
  testRecipientEmail: string
  createdByUserId?: string | null
}) {
  const run = await db.launchEmailAuditRun.findUnique({
    where: { id: args.runId },
    include: { recipients: { take: 1, orderBy: { name: "asc" } } },
  })
  if (!run) throw new Error("Launch run was not found")

  const audience = run.audience as LaunchAudience
  const token = randomBytes(32).toString("hex")
  const setupUrl = buildSetupUrl({
    baseUrl: process.env.NEXTAUTH_URL || "http://localhost:3000",
    subdomain: run.studioSubdomain,
    audience,
    token,
  })
  const sample = run.recipients[0]
  const rendered = renderLaunchMessage(
    { subject: `[Test] ${run.subject}`, body: run.body },
    {
      firstName: sample?.name.split(" ")[0] || "there",
      fullName: sample?.name || "Test recipient",
      email: args.testRecipientEmail,
      setupUrl,
      studioName: "Reformed",
      dashboardUrl:
        audience === "CLIENT"
          ? `${(process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "")}/${run.studioSubdomain}/account`
          : `${(process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "")}/teacher`,
    }
  )

  const result = await maybeSendStudioEmail({
    studioId: run.studioId,
    to: args.testRecipientEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  })

  return db.launchEmailAuditRun.update({
    where: { id: run.id },
    data: {
      status: LaunchEmailRunStatus.TEST_SENT,
      testRecipientEmail: args.testRecipientEmail,
      providerSend: isProviderSendEnabled(),
      metadata: {
        ...(isObject(run.metadata) ? run.metadata : {}),
        testSend: {
          messageId: result.messageId || null,
          error: result.error || null,
          providerSend: isProviderSendEnabled(),
          sentAt: new Date().toISOString(),
          requestedByUserId: args.createdByUserId || null,
        },
      },
    },
    include: { recipients: { orderBy: { name: "asc" } } },
  })
}

export async function confirmLaunchRun(args: {
  runId: string
  confirmationPhrase: string
  confirmedByUserId?: string | null
}) {
  const run = await db.launchEmailAuditRun.findUnique({
    where: { id: args.runId },
    include: { recipients: { orderBy: { name: "asc" } } },
  })
  if (!run) throw new Error("Launch run was not found")
  if (run.status !== LaunchEmailRunStatus.TEST_SENT) {
    throw new Error("A test-send must be recorded before final confirmation")
  }
  if (args.confirmationPhrase.trim() !== run.confirmationPhrase) {
    throw new Error(`Type ${run.confirmationPhrase} to confirm`)
  }

  const audience = run.audience as LaunchAudience
  let sentCount = 0
  let blockedCount = 0
  let failedCount = 0

  for (const recipient of run.recipients) {
    const result = await issueSetupLinkAndMaybeSend({
      run,
      recipient,
      audience,
    })
    if (result.status === LaunchEmailRecipientStatus.SENT) sentCount += 1
    if (result.status === LaunchEmailRecipientStatus.BLOCKED) blockedCount += 1
    if (result.status === LaunchEmailRecipientStatus.FAILED) failedCount += 1
  }

  return db.launchEmailAuditRun.update({
    where: { id: run.id },
    data: {
      status: LaunchEmailRunStatus.CONFIRMED,
      providerSend: isProviderSendEnabled(),
      confirmedByUserId: args.confirmedByUserId || null,
      confirmedAt: new Date(),
      sentCount,
      blockedCount,
      failedCount,
    },
    include: { recipients: { orderBy: { name: "asc" } } },
  })
}

export async function resendLaunchRecipient(args: {
  recipientId: string
  confirmationPhrase: string
}) {
  const recipient = await db.launchEmailAuditRecipient.findUnique({
    where: { id: args.recipientId },
    include: { run: true },
  })
  if (!recipient) throw new Error("Launch recipient was not found")
  const audience = recipient.audience as LaunchAudience
  const expectedPhrase = getResendConfirmationPhrase(audience)
  if (args.confirmationPhrase.trim() !== expectedPhrase) {
    throw new Error(`Type ${expectedPhrase} to resend`)
  }

  const result = await issueSetupLinkAndMaybeSend({
    run: recipient.run,
    recipient,
    audience,
    resend: true,
  })

  await refreshRunCounts(recipient.runId)
  return result
}

async function issueSetupLinkAndMaybeSend(args: {
  run: {
    id: string
    studioId: string
    studioSubdomain: string
    subject: string
    body: string
  }
  recipient: {
    id: string
    targetId: string
    email: string
    name: string
    resendCount: number
  }
  audience: LaunchAudience
  resend?: boolean
}) {
  const token = randomBytes(32).toString("hex")
  const expiresAt = new Date(Date.now() + LAUNCH_LINK_TTL_HOURS * 60 * 60 * 1000)
  const setupUrl = buildSetupUrl({
    baseUrl: process.env.NEXTAUTH_URL || "http://localhost:3000",
    subdomain: args.run.studioSubdomain,
    audience: args.audience,
    token,
  })

  if (args.audience === "CLIENT") {
    await db.client.update({
      where: { id: args.recipient.targetId },
      data: { resetToken: token, resetTokenExpiry: expiresAt },
    })
  } else {
    await db.user.update({
      where: { id: args.recipient.targetId },
      data: { resetToken: token, resetTokenExpiry: expiresAt },
    })
  }

  const [firstName] = args.recipient.name.split(" ")
  const rendered = renderLaunchMessage(
    { subject: args.resend ? `[Resend] ${args.run.subject}` : args.run.subject, body: args.run.body },
    {
      firstName: firstName || "there",
      fullName: args.recipient.name,
      email: args.recipient.email,
      setupUrl,
      studioName: "Reformed",
      dashboardUrl:
        args.audience === "CLIENT"
          ? `${(process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "")}/${args.run.studioSubdomain}/account`
          : `${(process.env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "")}/teacher`,
    }
  )

  const sendResult = await maybeSendStudioEmail({
    studioId: args.run.studioId,
    clientId: args.audience === "CLIENT" ? args.recipient.targetId : undefined,
    clientName: args.audience === "CLIENT" ? args.recipient.name : undefined,
    to: args.recipient.email,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  })
  const status = resolveRecipientStatus(sendResult)

  return db.launchEmailAuditRecipient.update({
    where: { id: args.recipient.id },
    data: {
      status,
      messageId: sendResult.messageId || null,
      error: sendResult.error || null,
      sentAt: status === LaunchEmailRecipientStatus.SENT ? new Date() : null,
      setupTokenExpiry: expiresAt,
      resendCount: args.resend ? { increment: 1 } : args.recipient.resendCount,
      metadata: {
        providerSend: isProviderSendEnabled(),
        lastAttemptAt: new Date().toISOString(),
      },
    },
  })
}

async function maybeSendStudioEmail(args: {
  studioId: string
  clientId?: string
  clientName?: string
  to: string
  subject: string
  html: string
  text: string
}) {
  if (!isProviderSendEnabled()) {
    return {
      success: true,
      messageId: `dry_run_provider_disabled_${Date.now()}`,
    }
  }

  if (args.clientId) {
    return sendStudioEmailToClient({
      studioId: args.studioId,
      clientId: args.clientId,
      clientEmail: args.to,
      clientName: args.clientName,
      subject: args.subject,
      body: args.text,
      htmlBody: args.html,
    })
  }

  return sendStudioEmail(args.studioId, {
    to: args.to,
    subject: args.subject,
    html: args.html,
    text: args.text,
  })
}

function resolveRecipientStatus(result: { success: boolean; messageId?: string; error?: string }) {
  if (!result.success) return LaunchEmailRecipientStatus.FAILED
  if (!result.messageId || result.messageId.startsWith("blocked_") || result.messageId.startsWith("dry_run_")) {
    return LaunchEmailRecipientStatus.BLOCKED
  }
  return LaunchEmailRecipientStatus.SENT
}

export async function markLaunchSetupCompleted(args: {
  audience: LaunchAudience
  targetId: string
}) {
  const recipient = await db.launchEmailAuditRecipient.findFirst({
    where: {
      audience: args.audience,
      targetId: args.targetId,
      setupCompletedAt: null,
    },
    orderBy: { createdAt: "desc" },
  })
  if (!recipient) return

  await db.launchEmailAuditRecipient.update({
    where: { id: recipient.id },
    data: { setupCompletedAt: new Date() },
  })
  await refreshRunCounts(recipient.runId)
}

export async function refreshRunCounts(runId: string) {
  const [sentCount, blockedCount, failedCount, setupCompletedCount] = await Promise.all([
    db.launchEmailAuditRecipient.count({ where: { runId, status: LaunchEmailRecipientStatus.SENT } }),
    db.launchEmailAuditRecipient.count({ where: { runId, status: LaunchEmailRecipientStatus.BLOCKED } }),
    db.launchEmailAuditRecipient.count({ where: { runId, status: LaunchEmailRecipientStatus.FAILED } }),
    db.launchEmailAuditRecipient.count({ where: { runId, setupCompletedAt: { not: null } } }),
  ])

  await db.launchEmailAuditRun.update({
    where: { id: runId },
    data: { sentCount, blockedCount, failedCount, setupCompletedCount },
  })
}

export async function getLaunchAuditReport() {
  const studio = await getReformedStudio()
  const runs = await db.launchEmailAuditRun.findMany({
    where: { studioSubdomain: REFORMED_LAUNCH_SUBDOMAIN },
    orderBy: { createdAt: "desc" },
    take: 10,
    include: {
      recipients: {
        orderBy: [{ setupCompletedAt: "desc" }, { name: "asc" }],
      },
    },
  })

  return {
    studio,
    providerSendEnabled: isProviderSendEnabled(),
    providerSendEnv: PROVIDER_SEND_ENV,
    linkTtlHours: LAUNCH_LINK_TTL_HOURS,
    runs,
  }
}

function isObject(value: Prisma.JsonValue | null): value is Prisma.JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
