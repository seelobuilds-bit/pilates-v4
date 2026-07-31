import { Resend } from "resend"
import { db } from "@/lib/db"
import { SystemEmailType } from "@prisma/client"
import { sendSMS } from "@/lib/communications"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"
import { resolveEmbedFontFamily } from "@/lib/embed-fonts"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"
import {
  REPLY_EMAIL_DOMAIN,
  formatFromAddress,
  getStudioEmailRouting,
} from "@/lib/studio-email-routing"
import {
  createBlockedOutboundMessageId,
  getStudioOutboundCommunicationLock,
  isLockedStudioEmailRecipientAllowed,
} from "@/lib/studio-outbound-communications"
import { formatCurrency } from "@/lib/utils"

// Initialize Resend client
const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null

// Platform email config (for emails TO studio owners/teachers)
const PLATFORM_FROM_EMAIL = process.env.PLATFORM_FROM_EMAIL || "hello@notify.thecurrent.app"
const PLATFORM_FROM_NAME = process.env.PLATFORM_FROM_NAME || "Current"
const PLATFORM_REPLY_TO = process.env.PLATFORM_REPLY_TO || "support@notify.thecurrent.app"

/**
 * Generate a trackable reply-to address
 * Uses studio's verified domain if available, otherwise falls back to platform domain
 */
export function generateReplyAddress(threadId: string, customDomain?: string): string {
  const domain = customDomain || REPLY_EMAIL_DOMAIN
  return `reply+${threadId}@${domain}`
}

export function generateAutomationJobReplyAddress(jobId: string, customDomain?: string): string {
  const domain = customDomain || REPLY_EMAIL_DOMAIN
  return `reply+j_${jobId}@${domain}`
}

export function generateMessageReplyAddress(messageId: string, customDomain?: string): string {
  const domain = customDomain || REPLY_EMAIL_DOMAIN
  return `reply+m_${messageId}@${domain}`
}

export interface SendEmailParams {
  to: string | string[]
  subject: string
  html: string
  text?: string
  /**
   * A pre-resolved sender used to keep provider retries byte-for-byte stable.
   * It is accepted only when it exactly matches the current verified studio
   * routing address (or the configured platform address without a studioId).
   */
  from?: string
  replyTo?: string
  headers?: Record<string, string>
  tags?: EmailTag[]
  idempotencyKey?: string
  bypassOutboundCommunicationLock?: boolean
  // For studio emails - pass studioId to use their config
  studioId?: string
}

export interface EmailTag {
  name: string
  value: string
}

export interface SendEmailResult {
  success: boolean
  messageId?: string
  error?: string
}

const EMAIL_HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const EMAIL_TAG_VALUE = /^[A-Za-z0-9_-]{1,256}$/

function validateProviderMetadata(params: SendEmailParams): string | null {
  if (params.idempotencyKey !== undefined) {
    if (
      typeof params.idempotencyKey !== "string" ||
      !params.idempotencyKey ||
      params.idempotencyKey.length > 256 ||
      params.idempotencyKey !== params.idempotencyKey.trim() ||
      /[\u0000-\u001f\u007f]/.test(params.idempotencyKey)
    ) {
      return "Email idempotency key must be between 1 and 256 safe characters"
    }
  }

  if (params.headers) {
    for (const [name, value] of Object.entries(params.headers)) {
      if (
        !EMAIL_HEADER_NAME.test(name) ||
        typeof value !== "string" ||
        /[\u0000-\u001f\u007f]/.test(value)
      ) {
        return "Email contains an invalid custom header"
      }
    }
  }

  if (params.tags) {
    if (!Array.isArray(params.tags)) return "Email tags must be an array"
    if (params.tags.length > 75) return "Email cannot contain more than 75 tags"
    for (const tag of params.tags) {
      if (
        !tag ||
        typeof tag.name !== "string" ||
        typeof tag.value !== "string" ||
        !EMAIL_TAG_VALUE.test(tag.name) ||
        !EMAIL_TAG_VALUE.test(tag.value)
      ) {
        return "Email tags may only contain letters, numbers, underscores, and hyphens"
      }
    }
  }

  return null
}

/**
 * Get the from address for a studio
 * Uses verified domain if available, otherwise fallback
 */
export async function getStudioFromAddress(studioId: string): Promise<{
  from: string
  replyDomain?: string  // Domain to use for trackable reply-to
  staticReplyTo?: string  // Static reply-to (fallback if no inbound configured)
}> {
  const routing = await getStudioEmailRouting(studioId)
  return {
    from: routing.from,
    replyDomain: routing.replyDomain,
    staticReplyTo: routing.staticReplyTo,
  }
}

/**
 * Send an email
 * - If studioId provided: sends from studio's email (white-labeled)
 * - If no studioId: sends from platform email
 */
export async function sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
  const {
    to,
    subject,
    html,
    text,
    from,
    replyTo,
    headers,
    tags,
    idempotencyKey,
    studioId,
    bypassOutboundCommunicationLock,
  } = params

  if (studioId && !bypassOutboundCommunicationLock) {
    const communicationLock = await getStudioOutboundCommunicationLock(studioId)

    if (communicationLock.locked && !isLockedStudioEmailRecipientAllowed(to)) {
      console.warn("[EMAIL BLOCKED BY STUDIO OUTBOUND COMMUNICATION LOCK]", {
        studioId,
        subdomain: communicationLock.subdomain,
        reason: communicationLock.reason,
        to,
        subject,
      })
      return { success: true, messageId: createBlockedOutboundMessageId("email") }
    }
  }

  const metadataError = validateProviderMetadata(params)
  if (metadataError) {
    return { success: false, error: metadataError }
  }

  try {
    let fromAddress: string
    let finalReplyTo: string | undefined

    if (studioId) {
      // Studio email - use their config
      const studioFrom = await getStudioFromAddress(studioId)
      if (from && from.trim() !== studioFrom.from) {
        return { success: false, error: "Explicit From address does not match the studio's verified sender" }
      }
      fromAddress = studioFrom.from
      finalReplyTo = replyTo || studioFrom.staticReplyTo
    } else {
      // Platform email
      const platformFrom = formatFromAddress(PLATFORM_FROM_NAME, PLATFORM_FROM_EMAIL)
      if (from && from.trim() !== platformFrom) {
        return { success: false, error: "Explicit From address does not match the platform sender" }
      }
      fromAddress = platformFrom
      finalReplyTo = replyTo || PLATFORM_REPLY_TO
    }

    // If Resend is not configured, simulate only after validating the complete
    // sender/provider request so non-production behaviour mirrors production.
    if (!resend) {
      if (process.env.NODE_ENV === "production") {
        return { success: false, error: "Email provider is not configured" }
      }
      console.log("[EMAIL SIMULATION]", { to, subject, studioId, from: fromAddress })
      return { success: true, messageId: `sim_${Date.now()}` }
    }

    const { data, error } = await resend.emails.send(
      {
        from: fromAddress,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        text: text || html.replace(/<[^>]*>/g, ""), // Strip HTML for text version
        replyTo: finalReplyTo,
        headers,
        tags,
      },
      idempotencyKey ? { idempotencyKey } : undefined
    )

    if (error) {
      console.error("Resend error:", error)
      return { success: false, error: error.message }
    }

    return { success: true, messageId: data?.id }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    console.error("Email send error:", errorMessage)
    return { success: false, error: errorMessage }
  }
}

/**
 * Send platform email (to owners, teachers, HQ)
 * Always comes from Current
 */
export async function sendPlatformEmail(params: Omit<SendEmailParams, "studioId">): Promise<SendEmailResult> {
  return sendEmail(params)
}

/**
 * Send studio email (to clients)
 * Uses studio's white-labeled email config
 */
export async function sendStudioEmail(
  studioId: string,
  params: Omit<SendEmailParams, "studioId">
): Promise<SendEmailResult> {
  return sendEmail({ ...params, studioId })
}

/**
 * Send studio email to client AND store in inbox
 * This enables two-way communication with trackable replies
 */
export async function sendStudioEmailToClient(params: {
  studioId: string
  clientId: string
  clientEmail: string
  clientName?: string
  subject: string
  body: string
  htmlBody?: string
  bypassOutboundCommunicationLock?: boolean
}): Promise<SendEmailResult & { messageId?: string; dbMessageId?: string }> {
  const { studioId, clientId, clientEmail, clientName, subject, body, htmlBody, bypassOutboundCommunicationLock } = params

  // Get studio config for from address
  const studioFrom = await getStudioFromAddress(studioId)

  const dbMessage = await db.message.create({
    data: {
      channel: "EMAIL",
      direction: "OUTBOUND",
      status: "QUEUED",
      subject,
      body,
      htmlBody: htmlBody || null,
      fromAddress: studioFrom.from,
      toAddress: clientEmail,
      toName: clientName || null,
      threadId: `s_${studioId}_c_${clientId}`,
      studioId,
      clientId
    }
  })

  const replyTo = generateMessageReplyAddress(dbMessage.id, studioFrom.replyDomain)

  // Send the email
  const result = await sendEmail({
    studioId,
    to: clientEmail,
    subject,
    html: htmlBody || `<p>${body.replace(/\n/g, "<br>")}</p>`,
    text: body,
    replyTo,
    bypassOutboundCommunicationLock
  })

  if (!result.success) {
    await db.message.update({
      where: { id: dbMessage.id },
      data: {
        status: "FAILED",
        failedReason: result.error || "Email provider send failed",
      },
    }).catch((error) => {
      console.error("Failed to mark message as failed:", error)
    })

    return result
  }

  try {
    const sentMessage = await db.message.update({
      where: { id: dbMessage.id },
      data: {
        status: "SENT",
        externalId: result.messageId,
        sentAt: new Date(),
      }
    })

    return { ...result, dbMessageId: sentMessage.id }
  } catch (error) {
    console.error("Failed to update sent message in database:", error)
    return { ...result, dbMessageId: dbMessage.id }
  }
}

/**
 * Send HQ email to studio owner AND store in inbox
 * This enables two-way communication between HQ and studios
 */
export async function sendHQEmailToStudio(params: {
  studioId: string
  subject: string
  body: string
  htmlBody?: string
  senderId?: string // HQ admin user ID
}): Promise<SendEmailResult & { dbMessageId?: string }> {
  const { studioId, subject, body, htmlBody, senderId } = params

  // Get studio with owner info
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    include: { owner: true }
  })

  if (!studio) {
    return { success: false, error: "Studio not found" }
  }

  // Generate unique message ID for thread tracking
  const messageId = `msg_${Date.now()}_${Math.random().toString(36).substring(7)}`
  const threadId = `hq_${studioId}_${messageId}`
  
  // Create trackable reply-to address
  const replyTo = generateReplyAddress(threadId)

  // Send the email from platform
  const result = await sendPlatformEmail({
    to: studio.owner.email,
    subject,
    html: htmlBody || `<p>${body.replace(/\n/g, "<br>")}</p>`,
    text: body,
    replyTo
  })

  if (!result.success) {
    return result
  }

  // Store in HQ messages
  try {
    const dbMessage = await db.hQMessage.create({
      data: {
        channel: "EMAIL",
        direction: "OUTBOUND",
        status: "SENT",
        subject,
        body,
        htmlBody: htmlBody || null,
        fromAddress: PLATFORM_FROM_EMAIL,
        fromName: PLATFORM_FROM_NAME,
        toAddress: studio.owner.email,
        toName: `${studio.owner.firstName} ${studio.owner.lastName}`,
        threadId: `hq_${studioId}`,
        externalId: result.messageId,
        sentAt: new Date(),
        studioId,
        senderId
      }
    })

    return { ...result, dbMessageId: dbMessage.id }
  } catch (error) {
    console.error("Failed to store HQ message in database:", error)
    return result
  }
}

// ======================
// Domain Verification
// ======================

export interface DomainRecord {
  type: string
  name: string
  value: string
  priority?: number
  status: "pending" | "verified" | "failed"
}

export interface DomainVerificationResult {
  success: boolean
  domainId?: string
  status?: string
  records?: DomainRecord[]
  error?: string
}

/**
 * Create a domain in Resend for verification
 */
export async function createDomain(domain: string): Promise<DomainVerificationResult> {
  if (!resend) {
    // Simulation mode
    return {
      success: true,
      domainId: `sim_domain_${Date.now()}`,
      status: "pending",
      records: [
        { type: "TXT", name: `_resend.${domain}`, value: "simulated-verification-key", status: "pending" },
        { type: "TXT", name: `resend._domainkey.${domain}`, value: "simulated-dkim-key", status: "pending" },
      ]
    }
  }

  try {
    const { data, error } = await resend.domains.create({ name: domain })

    if (error) {
      return { success: false, error: error.message }
    }

    // Get the DNS records
    const records: DomainRecord[] = data?.records?.map((r: { type: string; name: string; value: string; priority?: number; status: string }) => ({
      type: r.type,
      name: r.name,
      value: r.value,
      priority: r.priority,
      status: r.status as "pending" | "verified" | "failed"
    })) || []

    return {
      success: true,
      domainId: data?.id,
      status: data?.status,
      records
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    return { success: false, error: errorMessage }
  }
}

/**
 * Check domain verification status
 */
export async function checkDomainStatus(domainId: string): Promise<DomainVerificationResult> {
  if (!resend) {
    return {
      success: true,
      domainId,
      status: "verified",
      records: []
    }
  }

  try {
    const { data, error } = await resend.domains.get(domainId)

    if (error) {
      return { success: false, error: error.message }
    }

    const records: DomainRecord[] = data?.records?.map((r: { type: string; name: string; value: string; priority?: number; status: string }) => ({
      type: r.type,
      name: r.name,
      value: r.value,
      priority: r.priority,
      status: r.status as "pending" | "verified" | "failed"
    })) || []

    return {
      success: true,
      domainId: data?.id,
      status: data?.status,
      records
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    return { success: false, error: errorMessage }
  }
}

/**
 * Verify a domain (trigger verification check)
 */
export async function verifyDomain(domainId: string): Promise<DomainVerificationResult> {
  if (!resend) {
    return {
      success: true,
      domainId,
      status: "verified",
      records: []
    }
  }

  try {
    const { error } = await resend.domains.verify(domainId)

    if (error) {
      return { success: false, error: error.message }
    }

    // Fetch fresh status after verify trigger for consistent typing.
    return checkDomainStatus(domainId)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    return { success: false, error: errorMessage }
  }
}

/**
 * Delete a domain from Resend
 */
export async function deleteDomain(domainId: string): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    return { success: true }
  }

  try {
    const { error } = await resend.domains.remove(domainId)

    if (error) {
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    return { success: false, error: errorMessage }
  }
}

// ======================
// Email Templates
// ======================

interface TemplateVariables {
  [key: string]: string | number | undefined
}

function buildStudioEmailBranding(primaryColor: string | null | undefined) {
  const resolvedPrimary = resolveStudioPrimaryColor(primaryColor)
  const shades = buildShades(resolvedPrimary)
  return {
    primaryColor: resolvedPrimary,
    primaryColorStrong: shades[800],
  }
}

async function getStudioEmailBranding(studioId: string) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { primaryColor: true },
  })

  return buildStudioEmailBranding(studio?.primaryColor)
}

function applyStudioEmailBranding(html: string, branding: ReturnType<typeof buildStudioEmailBranding>) {
  return html
    .replace(/#e3120b/gi, branding.primaryColor)
    .replace(/#b10e08/gi, branding.primaryColorStrong)
}

/**
 * Replace template variables in a string
 */
export function replaceVariables(template: string, variables: TemplateVariables): string {
  let result = template
  for (const [key, value] of Object.entries(variables)) {
    result = result.replace(new RegExp(`{{${key}}}`, "g"), String(value ?? ""))
  }
  return result
}

/**
 * Send a password reset email (for studio clients)
 */
export async function sendClientPasswordResetEmail(
  studioId: string,
  clientEmail: string,
  resetUrl: string,
  clientName: string,
  studioName: string
): Promise<SendEmailResult> {
  const branding = await getStudioEmailBranding(studioId)
  const html = applyStudioEmailBranding(`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Reset Your Password</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${clientName},</p>
    <p style="color: #374151; font-size: 16px;">We received a request to reset your password for your account at ${studioName}.</p>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${resetUrl}" style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); color: white; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Reset Password</a>
    </div>
    <p style="color: #6b7280; font-size: 14px;">This link will expire in 1 hour.</p>
    <p style="color: #6b7280; font-size: 14px;">If you didn't request this, you can safely ignore this email.</p>
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">
    <p style="color: #9ca3af; font-size: 12px;">Can't click the button? Copy and paste this link into your browser:</p>
    <p style="color: #e3120b; font-size: 12px; word-break: break-all;">${resetUrl}</p>
  </div>
</body>
</html>
`, branding)

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `Reset your password - ${studioName}`,
    html
  })
}

/**
 * Send a password reset email (for platform users - owners/teachers)
 */
export async function sendPlatformPasswordResetEmail(
  userEmail: string,
  resetUrl: string,
  userName: string
): Promise<SendEmailResult> {
  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Reset Your Password</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${userName},</p>
    <p style="color: #374151; font-size: 16px;">We received a request to reset your Current platform password.</p>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${resetUrl}" style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); color: white; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Reset Password</a>
    </div>
    <p style="color: #6b7280; font-size: 14px;">This link will expire in 1 hour.</p>
    <p style="color: #6b7280; font-size: 14px;">If you didn't request this, you can safely ignore this email.</p>
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">
    <p style="color: #9ca3af; font-size: 12px;">Can't click the button? Copy and paste this link into your browser:</p>
    <p style="color: #e3120b; font-size: 12px; word-break: break-all;">${resetUrl}</p>
  </div>
</body>
</html>
`

  return sendPlatformEmail({
    to: userEmail,
    subject: "Reset your password - Current",
    html
  })
}

/**
 * Send a welcome email to new client
 */
export async function sendClientWelcomeEmail(
  studioId: string,
  clientEmail: string,
  clientName: string,
  studioName: string,
  bookingUrl: string
): Promise<SendEmailResult> {
  const branding = await getStudioEmailBranding(studioId)
  const html = applyStudioEmailBranding(`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome to ${studioName}! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${clientName},</p>
    <p style="color: #374151; font-size: 16px;">Thanks for creating an account with us! We're excited to have you.</p>
    <p style="color: #374151; font-size: 16px;">You can now:</p>
    <ul style="color: #374151; font-size: 16px;">
      <li>Book classes easily</li>
      <li>Manage your memberships</li>
      <li>View your class history</li>
    </ul>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${bookingUrl}" style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); color: white; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Book Your First Class</a>
    </div>
    <p style="color: #374151; font-size: 16px;">See you in the studio!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">${studioName}</p>
  </div>
</body>
</html>
`, branding)

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `Welcome to ${studioName}!`,
    html
  })
}

/**
 * Send welcome email to new studio owner (from HQ)
 * Includes link to set up their account/password
 */
export async function sendStudioWelcomeEmail(params: {
  ownerEmail: string
  ownerName: string
  studioName: string
  setupUrl: string
}): Promise<SendEmailResult> {
  const { ownerEmail, ownerName, studioName, setupUrl } = params

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome to Current! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${ownerName},</p>
    <p style="color: #374151; font-size: 16px;">Great news! Your studio <strong>${studioName}</strong> has been set up on Current.</p>
    <p style="color: #374151; font-size: 16px;">To get started, click the button below to set up your password and access your dashboard:</p>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${setupUrl}" style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); color: white; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Set Up My Account</a>
    </div>
    <p style="color: #374151; font-size: 16px;">Once you're in, you can:</p>
    <ul style="color: #374151; font-size: 16px;">
      <li>Set up your class schedule</li>
      <li>Add your teachers</li>
      <li>Configure your booking page</li>
      <li>Start accepting clients!</li>
    </ul>
    <p style="color: #6b7280; font-size: 14px; margin-top: 30px;">This link will expire in 7 days. If you need a new link, please contact support.</p>
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 30px 0;">
    <p style="color: #9ca3af; font-size: 12px;">Can't click the button? Copy and paste this link into your browser:</p>
    <p style="color: #e3120b; font-size: 12px; word-break: break-all;">${setupUrl}</p>
  </div>
</body>
</html>
`

  return sendPlatformEmail({
    to: ownerEmail,
    subject: `Welcome to Current - Set up your ${studioName} account`,
    html
  })
}

// ======================
// Booking & Class Emails
// ======================

interface BookingDetails {
  bookingId: string
  className: string
  teacherName: string
  locationName: string
  locationAddress?: string
  startTime: Date
  endTime: Date
  timeZone?: string
  amount?: number
  status: string
}

/**
 * Send booking confirmation email to client
 * Uses system template if enabled, falls back to hardcoded HTML
 */
export async function sendBookingConfirmationEmail(params: {
  studioId: string
  studioName: string
  clientEmail: string
  clientName: string
  booking: BookingDetails
  manageBookingUrl: string
}): Promise<SendEmailResult> {
  const { studioId, studioName, clientEmail, clientName, booking, manageBookingUrl } = params

  const timeZone = booking.timeZone || "UTC"
  const dateStr = formatDateInTimeZone(booking.startTime, timeZone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  })
  const timeStr = formatTimeInTimeZone(booking.startTime, timeZone, { hour12: true })
  const endTimeStr = formatTimeInTimeZone(booking.endTime, timeZone, { hour12: true })

  // Try using system template first
  const templateResult = await sendSystemTemplateEmail({
    studioId,
    templateType: "BOOKING_CONFIRMATION",
    to: clientEmail,
    variables: {
      firstName: clientName,
      lastName: "",
      className: booking.className,
      date: dateStr,
      time: `${timeStr} - ${endTimeStr}`,
      locationName: booking.locationName,
      locationAddress: booking.locationAddress || "",
      teacherName: booking.teacherName,
      studioName,
      manageUrl: manageBookingUrl
    }
  })

  // If template was sent successfully, return
  if (templateResult.success) {
    console.log("[EMAIL] Booking confirmation sent via system template")
    return templateResult
  }

  // Fall back to hardcoded HTML if template not available
  console.log("[EMAIL] Falling back to hardcoded booking confirmation email")
  const branding = await getStudioEmailBranding(studioId)
  const html = applyStudioEmailBranding(`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Booking Confirmed! ✓</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${clientName},</p>
    <p style="color: #374151; font-size: 16px;">Your class has been booked at <strong>${studioName}</strong>!</p>
    
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <h2 style="color: #e3120b; margin: 0 0 15px 0; font-size: 20px;">${booking.className}</h2>
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">📅 Date</td>
          <td style="padding: 8px 0; color: #374151; font-size: 14px; font-weight: 600;">${dateStr}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">⏰ Time</td>
          <td style="padding: 8px 0; color: #374151; font-size: 14px; font-weight: 600;">${timeStr} - ${endTimeStr}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">👤 Teacher</td>
          <td style="padding: 8px 0; color: #374151; font-size: 14px; font-weight: 600;">${booking.teacherName}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">📍 Location</td>
          <td style="padding: 8px 0; color: #374151; font-size: 14px; font-weight: 600;">${booking.locationName}</td>
        </tr>
        ${booking.locationAddress ? `<tr>
          <td style="padding: 8px 0;"></td>
          <td style="padding: 0 0 8px 0; color: #6b7280; font-size: 12px;">${booking.locationAddress}</td>
        </tr>` : ''}
        ${booking.amount ? `<tr>
          <td style="padding: 8px 0; color: #6b7280; font-size: 14px;">💳 Amount</td>
          <td style="padding: 8px 0; color: #374151; font-size: 14px; font-weight: 600;">$${booking.amount.toFixed(2)}</td>
        </tr>` : ''}
      </table>
    </div>

    <div style="text-align: center; margin: 30px 0;">
      <a href="${manageBookingUrl}" style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); color: white; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">View or Manage Booking</a>
    </div>

    <div style="background: #fef3c7; border-radius: 8px; padding: 15px; margin-top: 20px;">
      <p style="color: #92400e; font-size: 14px; margin: 0;">
        <strong>Cancellation Policy:</strong> If you cancel, the class value is returned to your account as a class credit rather than a cash refund.
      </p>
    </div>

    <p style="color: #374151; font-size: 16px; margin-top: 30px;">See you in class! 🧘</p>
    <p style="color: #374151; font-size: 16px;">${studioName}</p>
  </div>
</body>
</html>
`, branding)

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `Booking Confirmed: ${booking.className} - ${dateStr}`,
    html
  })
}

/**
 * Send class reminder email (typically 24hr or 1hr before)
 */
export async function sendClassReminderEmail(params: {
  studioId: string
  studioName: string
  clientEmail: string
  clientName: string
  booking: BookingDetails
  reminderType: '24hr' | '1hr'
  manageBookingUrl: string
}): Promise<SendEmailResult> {
  const { studioId, studioName, clientEmail, clientName, booking, reminderType, manageBookingUrl } = params

  const timeZone = booking.timeZone || "UTC"
  const dateStr = formatDateInTimeZone(booking.startTime, timeZone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  })
  const timeStr = formatTimeInTimeZone(booking.startTime, timeZone, { hour12: true })

  const reminderText = reminderType === '24hr' 
    ? "Your class is coming up tomorrow!"
    : "Your class starts in 1 hour!"

  const emoji = reminderType === '24hr' ? '📅' : '⏰'

  const branding = await getStudioEmailBranding(studioId)
  const html = applyStudioEmailBranding(`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">${emoji} Class Reminder</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${clientName},</p>
    <p style="color: #374151; font-size: 18px; font-weight: 600;">${reminderText}</p>
    
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <h2 style="color: #e3120b; margin: 0 0 15px 0; font-size: 20px;">${booking.className}</h2>
      <p style="color: #374151; font-size: 16px; margin: 5px 0;"><strong>${dateStr}</strong></p>
      <p style="color: #374151; font-size: 16px; margin: 5px 0;">${timeStr} with ${booking.teacherName}</p>
      <p style="color: #6b7280; font-size: 14px; margin: 5px 0;">📍 ${booking.locationName}</p>
    </div>

    <div style="background: #ecfdf5; border-radius: 8px; padding: 15px; margin: 20px 0;">
      <p style="color: #065f46; font-size: 14px; margin: 0;">
        <strong>What to bring:</strong> Water bottle, towel, comfortable clothing. Please arrive 5-10 minutes early.
      </p>
    </div>

    <div style="text-align: center; margin: 30px 0;">
      <a href="${manageBookingUrl}" style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); color: white; padding: 14px 32px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">View Booking Details</a>
    </div>

    ${reminderType === '24hr' ? `
    <p style="color: #6b7280; font-size: 14px;">
      Need to cancel? You can still cancel for free until ${formatTimeInTimeZone(new Date(booking.startTime.getTime() - 24*60*60*1000), timeZone, { hour12: true })} today.
    </p>
    ` : ''}

    <p style="color: #374151; font-size: 16px; margin-top: 30px;">See you soon! 🧘</p>
    <p style="color: #374151; font-size: 16px;">${studioName}</p>
  </div>
</body>
</html>
`, branding)

  const subjectPrefix = reminderType === '24hr' ? 'Tomorrow' : 'Starting Soon'

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `${subjectPrefix}: ${booking.className} at ${timeStr}`,
    html
  })
}

/**
 * Send waitlist notification email when a spot opens up
 */
export async function sendWaitlistNotificationEmail(params: {
  studioId: string
  studioName: string
  clientId?: string
  clientEmail: string
  clientPhone?: string | null
  clientName: string
  className: string
  teacherName: string
  locationName: string
  startTime: Date
  timeZone?: string
  position: number
  claimUrl: string
  expiresAt?: Date | null
}): Promise<SendEmailResult> {
  const {
    studioId,
    studioName,
    clientId,
    clientEmail,
    clientPhone,
    clientName,
    className,
    teacherName,
    locationName,
    startTime,
    position,
    claimUrl,
  } = params

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      name: true,
      subdomain: true,
      primaryColor: true,
      typographyConfig: {
        select: {
          bodyFontKey: true,
        },
      },
      appConfig: {
        select: {
          waitlistEmailEnabled: true,
          waitlistSmsEnabled: true,
          waitlistChatEnabled: true,
        },
      },
      smsConfig: {
        select: {
          fromNumber: true,
        },
      },
    },
  })

  const waitlistEmailEnabled = studio?.appConfig?.waitlistEmailEnabled !== false
  const waitlistSmsEnabled = studio?.appConfig?.waitlistSmsEnabled === true
  const waitlistChatEnabled = studio?.appConfig?.waitlistChatEnabled === true
  const normalizedClientEmail = clientEmail.trim()
  const normalizedClientPhone = clientPhone?.trim() || null
  const shouldSendEmail = waitlistEmailEnabled && normalizedClientEmail.length > 0
  const shouldSendSms = waitlistSmsEnabled && Boolean(normalizedClientPhone)
  const shouldSendChat = waitlistChatEnabled && Boolean(clientId)
  const { primaryColor: studioPrimaryColor } = buildStudioEmailBranding(studio?.primaryColor)
  const bodyFontFamily = resolveEmbedFontFamily(studio?.typographyConfig?.bodyFontKey)
  const effectiveStudioName = studio?.name || studioName

  const timeZone = params.timeZone || "UTC"
  const dateStr = formatDateInTimeZone(startTime, timeZone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  })
  const timeStr = formatTimeInTimeZone(startTime, timeZone, { hour12: true })
  const claimMessage = `A spot opened for ${className} on ${dateStr} at ${timeStr} with ${teacherName} in ${locationName}. Spots are first come, first served: ${claimUrl}`

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: ${bodyFontFamily}; background: #f9f9f9; color: #0d0d0d; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: ${studioPrimaryColor}; padding: 30px; border-radius: 16px 16px 0 0;">
    <p style="color: rgba(255,255,255,0.82); letter-spacing: 0.22em; text-transform: uppercase; font-size: 11px; margin: 0 0 10px 0;">Waitlist Spot Opened</p>
    <h1 style="color: white; margin: 0; font-size: 28px; line-height: 1.1;">A class spot just opened.</h1>
  </div>
  <div style="background: #ffffff; padding: 30px; border-radius: 0 0 16px 16px; border: 1px solid #ebebeb; border-top: 0;">
    <p style="color: #374151; font-size: 16px;">Hi ${clientName},</p>
    <p style="color: #374151; font-size: 18px; font-weight: 600;">A spot is now available in the class you were waiting for.</p>
    
    <div style="background: #ffffff; border-radius: 12px; padding: 20px; margin: 20px 0; border: 1px solid #ebebeb;">
      <div style="width: 28px; height: 2px; background: ${studioPrimaryColor}; margin-bottom: 14px;"></div>
      <h2 style="color: #0d0d0d; margin: 0 0 15px 0; font-size: 22px;">${className}</h2>
      <p style="color: #374151; font-size: 16px; margin: 5px 0;"><strong>${dateStr}</strong></p>
      <p style="color: #374151; font-size: 16px; margin: 5px 0;">${timeStr} with ${teacherName}</p>
      <p style="color: #6b7280; font-size: 14px; margin: 5px 0;">📍 ${locationName}</p>
    </div>

    <div style="background: #f2f2f2; border-radius: 12px; padding: 15px; margin: 20px 0;">
      <p style="color: #92400e; font-size: 14px; margin: 0;">
        <strong>Act fast.</strong> You were #${position} on the waitlist. Everyone on the waitlist has been notified, and the open spot is first come, first served.
      </p>
    </div>

    <div style="text-align: center; margin: 30px 0;">
      <a href="${claimUrl}" style="background: ${studioPrimaryColor}; color: white; padding: 16px 40px; border-radius: 999px; text-decoration: none; font-weight: 600; display: inline-block; font-size: 18px;">Claim My Spot</a>
    </div>

    <p style="color: #6b7280; font-size: 14px;">If the class is full by the time you open this link, you will stay on the waitlist for the next opening.</p>

    <p style="color: #374151; font-size: 16px; margin-top: 30px;">Hope to see you there! 🧘</p>
    <p style="color: #374151; font-size: 16px;">${effectiveStudioName}</p>
  </div>
</body>
</html>
`

  if (!shouldSendEmail && !shouldSendSms && !shouldSendChat) {
    return { success: false, error: "No enabled waitlist notification channel is reachable" }
  }

  let emailResult: SendEmailResult = { success: !shouldSendEmail }

  if (shouldSendEmail) {
    emailResult = await sendStudioEmail(studioId, {
      to: normalizedClientEmail,
      subject: `Spot Available: ${className} - ${dateStr}`,
      html,
      text: claimMessage,
    })
  }

  if (shouldSendSms && normalizedClientPhone) {
    await sendSMS(studioId, {
      to: normalizedClientPhone,
      from: studio?.smsConfig?.fromNumber || undefined,
      body: claimMessage,
      clientId,
      toName: clientName,
    }).catch((error) => {
      console.error("Failed to send waitlist SMS:", error)
    })
  }

  if (shouldSendChat && clientId) {
    await db.message.create({
      data: {
        channel: "CHAT",
        direction: "OUTBOUND",
        status: "SENT",
        body: claimMessage,
        fromAddress: `${effectiveStudioName} waitlist`,
        toAddress: clientEmail || clientId,
        fromName: effectiveStudioName,
        toName: clientName,
        threadId: `s_${studioId}_c_${clientId}`,
        sentAt: new Date(),
        studioId,
        clientId,
      },
    }).catch((error) => {
      console.error("Failed to create waitlist chat notification:", error)
    })
  }

  if (!shouldSendEmail && (shouldSendSms || shouldSendChat)) {
    return { success: true }
  }

  return emailResult
}

/**
 * Send booking cancellation confirmation email
 * Uses system template if enabled, falls back to hardcoded HTML
 */
export async function sendBookingCancellationEmail(params: {
  studioId: string
  studioName: string
  clientEmail: string
  clientName: string
  booking: BookingDetails
  refundAmount?: number
  refundCurrency?: string | null
  cancellationType: 'FREE' | 'LATE' | 'NO_REFUND'
  creditReturned?: boolean
}): Promise<SendEmailResult> {
  const { studioId, studioName, clientEmail, clientName, booking, refundAmount, refundCurrency, cancellationType, creditReturned = false } = params

  const timeZone = booking.timeZone || "UTC"
  const dateStr = formatDateInTimeZone(booking.startTime, timeZone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  })
  const timeStr = formatTimeInTimeZone(booking.startTime, timeZone, {
    hour12: true
  })

  // Historical studio templates predate account-credit cancellations and may
  // still promise a cash refund. Use the explicit credit-aware fallback until
  // studios have migrated their customized cancellation templates.
  if (!creditReturned) {
    const templateResult = await sendSystemTemplateEmail({
      studioId,
      templateType: "CLASS_CANCELLED_BY_CLIENT",
      to: clientEmail,
      variables: {
        firstName: clientName,
        lastName: "",
        className: booking.className,
        date: dateStr,
        time: timeStr,
        locationName: booking.locationName,
        teacherName: booking.teacherName,
        studioName,
        refundAmount: refundAmount ? formatCurrency(refundAmount, refundCurrency || "usd") : "N/A",
        cancellationType,
      }
    })

    if (templateResult.success) {
      console.log("[EMAIL] Cancellation email sent via system template")
      return templateResult
    }
  }

  // Fall back to hardcoded HTML if template not available
  console.log("[EMAIL] Falling back to hardcoded cancellation email")
  let refundMessage = ''
  const formattedRefundAmount = refundAmount ? formatCurrency(refundAmount, refundCurrency || "usd") : null
  if (creditReturned) {
    refundMessage = `<p style="color: #059669; font-size: 16px; font-weight: 600;">One class credit has been added to your account for a future booking. No cash refund has been issued.</p>`
  } else if (cancellationType === 'FREE' && refundAmount && refundAmount > 0) {
    refundMessage = `<p style="color: #059669; font-size: 16px; font-weight: 600;">A full refund of ${formattedRefundAmount} will be processed within 5-10 business days.</p>`
  } else if (cancellationType === 'LATE' && refundAmount && refundAmount > 0) {
    refundMessage = `<p style="color: #d97706; font-size: 16px;">Due to late cancellation, a partial refund of ${formattedRefundAmount} will be processed.</p>`
  } else if (cancellationType === 'NO_REFUND') {
    refundMessage = `<p style="color: #dc2626; font-size: 16px;">This cancellation is inside the studio cancellation window, so no refund is available per policy.</p>`
  }

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: #f3f4f6; padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: #374151; margin: 0; font-size: 24px;">Booking Cancelled</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi ${clientName},</p>
    <p style="color: #374151; font-size: 16px;">Your booking has been cancelled:</p>
    
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #9ca3af; opacity: 0.8;">
      <h2 style="color: #6b7280; margin: 0 0 15px 0; font-size: 20px; text-decoration: line-through;">${booking.className}</h2>
      <p style="color: #6b7280; font-size: 16px; margin: 5px 0;">${dateStr}</p>
      <p style="color: #6b7280; font-size: 16px; margin: 5px 0;">${timeStr} with ${booking.teacherName}</p>
      <p style="color: #9ca3af; font-size: 14px; margin: 5px 0;">📍 ${booking.locationName}</p>
    </div>

    ${refundMessage}

    <p style="color: #374151; font-size: 16px; margin-top: 20px;">We hope to see you in another class soon!</p>
    <p style="color: #374151; font-size: 16px;">${studioName}</p>
  </div>
</body>
</html>
`

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `Booking Cancelled: ${booking.className} - ${dateStr}`,
    html
  })
}

/**
 * Send a system email using a template
 * Fetches the template from the database, substitutes variables, and sends
 */
// Default templates for auto-creation
const DEFAULT_EMAIL_TEMPLATES: Record<string, {
  name: string
  subject: string
  body: string
  htmlBody: string
}> = {
  TEACHER_INVITE: {
    name: "Teacher Invitation",
    subject: "You're invited to teach at {{studioName}}!",
    body: `Hi {{firstName}},

You've been invited to join {{studioName}} as a teacher!

To get started, please set up your account by clicking the link below:

{{inviteLink}}

Once you've set your password, you'll be able to:
- View your class schedule
- Track your bookings
- Access teaching resources

We're excited to have you on the team!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome to the Team! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">You've been invited to join <strong>{{studioName}}</strong> as a teacher!</p>
    <p style="color: #374151; font-size: 16px;">To get started, please set up your account:</p>
    <a href="{{inviteLink}}" style="display: inline-block; background: #e3120b; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 20px 0; font-weight: 600;">Set Up Your Account</a>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 0 0 10px 0; color: #374151; font-weight: 600;">Once you're set up, you'll be able to:</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ View your class schedule</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Track your bookings</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Access teaching resources</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We're excited to have you on the team!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`
  },
  CLIENT_WELCOME: {
    name: "Client Welcome",
    subject: "Welcome to {{studioName}}!",
    body: `Hi {{firstName}},

Welcome to {{studioName}}! We're thrilled to have you join us.

Your account is all set up and ready to go. You can now:
- Browse and book classes
- View your booking history
- Manage your profile

Ready to book your first class? Visit: {{bookingUrl}}

We can't wait to see you in the studio!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Welcome to <strong>{{studioName}}</strong>! We're thrilled to have you join us.</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 0 0 10px 0; color: #374151; font-weight: 600;">Your account is ready! You can now:</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Browse and book classes</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ View your booking history</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Manage your profile</p>
    </div>
    <a href="{{bookingUrl}}" style="display: inline-block; background: #e3120b; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 10px 0; font-weight: 600;">Book Your First Class</a>
    <p style="color: #6b7280; font-size: 14px; margin-top: 20px;">We can't wait to see you in the studio!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`
  }
}

export async function sendSystemTemplateEmail(params: {
  studioId: string
  templateType: string
  to: string
  variables: Record<string, string>
  idempotencyKey?: string
}): Promise<SendEmailResult> {
  const { studioId, templateType, to, variables, idempotencyKey } = params
  const systemTemplateType = templateType as SystemEmailType

  try {
    // Fetch the template for this studio
    let template = await db.systemEmailTemplate.findFirst({
      where: {
        studioId,
        type: systemTemplateType,
        isEnabled: true
      }
    })

    // If template doesn't exist, try to create it from defaults
    if (!template && DEFAULT_EMAIL_TEMPLATES[templateType]) {
      const defaultTemplate = DEFAULT_EMAIL_TEMPLATES[templateType]
      console.log(`[EMAIL] Template ${templateType} not found, creating from defaults`)
      
      try {
        template = await db.systemEmailTemplate.create({
          data: {
            studioId,
            type: systemTemplateType,
            name: defaultTemplate.name,
            subject: defaultTemplate.subject,
            body: defaultTemplate.body,
            htmlBody: defaultTemplate.htmlBody,
            isEnabled: true
          }
        })
      } catch (createError) {
        // If creation fails (e.g., race condition), try to fetch again
        console.log(`[EMAIL] Failed to create template, trying to fetch again:`, createError)
        template = await db.systemEmailTemplate.findFirst({
          where: {
            studioId,
            type: systemTemplateType,
            isEnabled: true
          }
        })
      }
    }

    if (!template) {
      console.log(`[EMAIL] Template ${templateType} not found or disabled for studio ${studioId}`)
      return { success: false, error: "Template not found or disabled" }
    }

    // Substitute variables in subject and body
    let subject = template.subject
    let htmlBody = template.htmlBody
    let textBody = template.body
    const branding = await getStudioEmailBranding(studioId)

    htmlBody = applyStudioEmailBranding(htmlBody, branding)

    const brandedVariables: Record<string, string> = {
      primaryColor: branding.primaryColor,
      primaryColorStrong: branding.primaryColorStrong,
      ...variables,
    }

    for (const [key, value] of Object.entries(brandedVariables)) {
      const placeholder = new RegExp(`\\{\\{${key}\\}\\}`, 'g')
      subject = subject.replace(placeholder, value)
      htmlBody = htmlBody.replace(placeholder, value)
      textBody = textBody.replace(placeholder, value)
    }

    // Send the email
    return sendStudioEmail(studioId, {
      to,
      subject,
      html: htmlBody,
      text: textBody,
      idempotencyKey,
    })
  } catch (error) {
    console.error(`[EMAIL] Failed to send template ${templateType}:`, error)
    return { success: false, error: "Failed to send email" }
  }
}
