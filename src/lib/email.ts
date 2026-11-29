import { Resend } from "resend"
import { db } from "@/lib/db"
import { SystemEmailType } from "@prisma/client"
import { isWaitlistTextReady, sendWaitlistPlaceText } from "@/lib/texts/automatic"
import { sendWaitlistPlacePush } from "@/lib/waitlist-place-push"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"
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
import {
  PLATFORM_EMAIL_BRANDING,
  emailButton,
  emailDetails,
  emailEyebrow,
  emailHeading,
  emailHtmlToText,
  emailLinkFallback,
  emailMuted,
  emailNotice,
  emailParagraph,
  emailParagraphHtml,
  emailTextBlock,
  ensureBrandedEmailHtml,
  escapeEmailHtml,
  isFullHtmlDocument,
  renderEmailShell,
  resolveEmailTheme,
  type EmailBranding,
  type EmailNoticeTone,
} from "@/lib/email-layout"
import { loadStudioEmailBranding, studioEmailBrandingSelect, toEmailBranding } from "@/lib/studio-email-branding"
import { getDefaultSystemEmailTemplate, upgradeLegacySystemEmailTemplate } from "@/lib/system-email-templates"
import { getAppBaseUrl } from "@/lib/studio-links"
import { hidePasswordLinkTokens } from "./password-link-redaction"
import { describeCancellationType, formatFriendlyDate, formatFriendlyTime } from "./plain-words"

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
  /**
   * Files attached to the email. A string is the file's text (UTF-8), a Buffer its bytes; both
   * are sent to the provider as base64. Keep the whole email under about 30 MB.
   */
  attachments?: EmailAttachment[]
}

export interface EmailAttachment {
  filename: string
  content: Buffer | string
  contentType?: string
}

function toProviderAttachments(attachments: EmailAttachment[] | undefined) {
  if (!attachments || attachments.length === 0) return undefined
  return attachments.map((attachment) => ({
    filename: attachment.filename,
    content: (typeof attachment.content === "string" ? Buffer.from(attachment.content, "utf8") : attachment.content).toString("base64"),
    ...(attachment.contentType ? { contentType: attachment.contentType } : {}),
  }))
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
    attachments,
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
      console.log("[EMAIL SIMULATION]", {
        to,
        subject,
        studioId,
        from: fromAddress,
        ...(attachments?.length ? { attachments: attachments.map((attachment) => attachment.filename) } : {}),
      })
      return { success: true, messageId: `sim_${Date.now()}` }
    }

    // Every email leaves in the sender's look. A complete HTML document (a
    // builder campaign, a studio's own custom template) is sent as written;
    // anything else (a typed message, a bare fragment) gets the branded card.
    const brandedHtml = isFullHtmlDocument(html)
      ? html
      : ensureBrandedEmailHtml(html, await loadStudioEmailBranding(studioId), { title: subject })

    const { data, error } = await resend.emails.send(
      {
        from: fromAddress,
        to: Array.isArray(to) ? to : [to],
        subject,
        html: brandedHtml,
        text: text || emailHtmlToText(brandedHtml),
        replyTo: finalReplyTo,
        headers,
        tags,
        attachments: toProviderAttachments(attachments),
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

  // The copy kept in the studio's shared conversation never holds a working password link: staff
  // (instructors included) can read it there and could take over the member's account (Nov 2026).
  const dbMessage = await db.message.create({
    data: {
      channel: "EMAIL",
      direction: "OUTBOUND",
      status: "QUEUED",
      subject,
      body: hidePasswordLinkTokens(body),
      htmlBody: htmlBody ? hidePasswordLinkTokens(htmlBody) : null,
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
    html: htmlBody || emailTextBlock(body, resolveEmailTheme(await loadStudioEmailBranding(studioId))),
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
    html: htmlBody || emailTextBlock(body, resolveEmailTheme(PLATFORM_EMAIL_BRANDING)),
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

function buildStudioEmailBranding(primaryColor: string | null | undefined) {
  const resolvedPrimary = resolveStudioPrimaryColor(primaryColor)
  const shades = buildShades(resolvedPrimary)
  return {
    primaryColor: resolvedPrimary,
    primaryColorStrong: shades[800],
  }
}

// A studio's own customised template may still carry the original red; it has
// always been swapped for the studio colour, and still is.
function applyStudioEmailBranding(html: string, branding: ReturnType<typeof buildStudioEmailBranding>) {
  return html
    .replace(/#e3120b/gi, branding.primaryColor)
    .replace(/#b10e08/gi, branding.primaryColorStrong)
}

function emailBaseUrl() {
  return getAppBaseUrl()
}

/** The class's own time zone, else the studio's, so an email never shows a UTC time. */
async function resolveEmailTimeZone(studioId: string, timeZone: string | null | undefined) {
  if (timeZone) return timeZone
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { timezone: true } }).catch(() => null)
  return studio?.timezone || "Europe/Dublin"
}

/** Branding + theme + links for one studio, loaded once per email. */
async function loadStudioEmailContext(studioId: string) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { ...studioEmailBrandingSelect, subdomain: true },
  })
  const branding: EmailBranding = studio ? toEmailBranding(studio) : { studioName: "" }
  return {
    branding,
    theme: resolveEmailTheme(branding),
    studioName: studio?.name || "",
    bookingUrl: studio?.subdomain ? `${emailBaseUrl()}/${studio.subdomain}/book` : emailBaseUrl(),
    primaryColor: buildStudioEmailBranding(branding.primaryColor),
  }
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
  const { branding, theme } = await loadStudioEmailContext(studioId)
  const html = renderEmailShell({
    branding,
    title: `Reset your password - ${studioName}`,
    preheader: "This link works for 1 hour.",
    contentHtml: [
      emailHeading("Reset your password", theme),
      emailParagraph(`Hi ${clientName},`, theme),
      emailParagraph(`We got a request to reset the password for your ${studioName} account.`, theme),
      emailButton("Reset password", resetUrl, theme),
      emailMuted("This link works for 1 hour. If you didn't ask for this, you can ignore this email.", theme),
      emailLinkFallback(resetUrl, theme),
    ].join(""),
  })

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `Reset your password - ${studioName}`,
    html,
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
  const theme = resolveEmailTheme(PLATFORM_EMAIL_BRANDING)
  const html = renderEmailShell({
    branding: PLATFORM_EMAIL_BRANDING,
    title: "Reset your password - Current",
    preheader: "This link works for 1 hour.",
    contentHtml: [
      emailHeading("Reset your password", theme),
      emailParagraph(`Hi ${userName},`, theme),
      emailParagraph("We got a request to reset your Current password.", theme),
      emailButton("Reset password", resetUrl, theme),
      emailMuted("This link works for 1 hour. If you didn't ask for this, you can ignore this email.", theme),
      emailLinkFallback(resetUrl, theme),
    ].join(""),
  })

  return sendPlatformEmail({
    to: userEmail,
    subject: "Reset your password - Current",
    html,
  })
}

/**
 * Send welcome email to new studio owner with password setup link
 */
export async function sendStudioWelcomeEmail(params: {
  ownerEmail: string
  ownerName: string
  studioName: string
  setupUrl: string
}): Promise<SendEmailResult> {
  const { ownerEmail, ownerName, studioName, setupUrl } = params
  const theme = resolveEmailTheme(PLATFORM_EMAIL_BRANDING)
  const html = renderEmailShell({
    branding: PLATFORM_EMAIL_BRANDING,
    title: `Welcome to Current - Set up your ${studioName} account`,
    preheader: `${studioName} is ready. Set your password to get started.`,
    contentHtml: [
      emailHeading("Welcome to Current", theme),
      emailParagraph(`Hi ${ownerName},`, theme),
      emailParagraphHtml(`Your studio <strong>${escapeEmailHtml(studioName)}</strong> is set up and ready for you.`, theme),
      emailParagraph("Set your password to open your dashboard.", theme),
      emailButton("Set up my account", setupUrl, theme),
      emailParagraph("Once you're in you can build your class schedule, add your teachers, set up your booking page and start taking bookings.", theme),
      emailMuted("This link works for 7 days. If you need a new one, just reply to this email.", theme),
      emailLinkFallback(setupUrl, theme),
    ].join(""),
  })

  return sendPlatformEmail({
    to: ownerEmail,
    subject: `Welcome to Current - Set up your ${studioName} account`,
    html,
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
 * Uses the studio's Booking Confirmation template; falls back to a built-in
 * version in the same look if that template is switched off or missing.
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

  const timeZone = await resolveEmailTimeZone(studioId, booking.timeZone)
  const dateStr = formatFriendlyDate(booking.startTime, timeZone)
  const timeStr = formatFriendlyTime(booking.startTime, timeZone)
  const endTimeStr = formatFriendlyTime(booking.endTime, timeZone)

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

  if (templateResult.success) {
    console.log("[EMAIL] Booking confirmation sent via system template")
    return templateResult
  }

  console.log("[EMAIL] Falling back to built-in booking confirmation email")
  const { branding, theme } = await loadStudioEmailContext(studioId)
  const html = renderEmailShell({
    branding,
    title: `You're booked: ${booking.className}`,
    preheader: `${dateStr}, ${timeStr}`,
    contentHtml: [
      emailHeading("You're booked in", theme),
      emailParagraph(`Hi ${clientName},`, theme),
      emailParagraph("Your spot is confirmed. Here are the details.", theme),
      emailDetails(
        [
          { label: "Date", value: dateStr },
          { label: "Time", value: `${timeStr} - ${endTimeStr}` },
          { label: "Teacher", value: booking.teacherName },
          { label: "Location", value: booking.locationName },
          { label: "Address", value: booking.locationAddress || "" },
        ],
        theme,
        { title: booking.className }
      ),
      emailButton("View or manage booking", manageBookingUrl, theme),
      emailMuted("Can't make it? Cancel from your account so someone else can take the spot.", theme),
      emailParagraph("See you in class,", theme),
      emailParagraph(studioName, theme),
    ].join(""),
  })

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `You're booked: ${booking.className} on ${dateStr}`,
    html
  })
}

/**
 * Send waitlist notification when a spot opens up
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
  /** The class, so the phone notification can say which one it is about. */
  classSessionId?: string | null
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

  // Members with the studio's app are also told on their phone. It starts now and runs beside the
  // email and text below; it never throws, and it never changes what this function reports.
  const appNotification = sendWaitlistPlacePush({
    studioId,
    clientId,
    className,
    startTime,
    timeZone: params.timeZone || "UTC",
    classSessionId: params.classSessionId,
  })

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      ...studioEmailBrandingSelect,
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
  // Texts now follow CURRENT's "Waitlist place texts" switch and the studio's own Twilio account;
  // the old studio setting still counts so a studio with texts off behaves exactly as before.
  const waitlistTextReady = normalizedClientPhone ? await isWaitlistTextReady(studioId).catch(() => false) : false
  const shouldSendSms = (waitlistSmsEnabled || waitlistTextReady) && Boolean(normalizedClientPhone)
  const shouldSendChat = waitlistChatEnabled && Boolean(clientId)
  const branding: EmailBranding = studio ? toEmailBranding(studio) : { studioName }
  const theme = resolveEmailTheme(branding)
  const effectiveStudioName = studio?.name || studioName

  const timeZone = await resolveEmailTimeZone(studioId, params.timeZone)
  const dateStr = formatFriendlyDate(startTime, timeZone)
  const timeStr = formatFriendlyTime(startTime, timeZone)
  const claimMessage = `A spot opened for ${className} on ${dateStr} at ${timeStr} with ${teacherName} in ${locationName}. Spots are first come, first served: ${claimUrl}`

  const html = renderEmailShell({
    branding,
    title: `Spot available: ${className}`,
    preheader: `${className}, ${dateStr} at ${timeStr}. First come, first served.`,
    contentHtml: [
      emailEyebrow("Waitlist", theme),
      emailHeading("A spot just opened", theme),
      emailParagraph(`Hi ${clientName},`, theme),
      emailParagraph("A spot is now free in the class you were waiting for.", theme),
      emailDetails(
        [
          { label: "Date", value: dateStr },
          { label: "Time", value: timeStr },
          { label: "Teacher", value: teacherName },
          { label: "Location", value: locationName },
        ],
        theme,
        { title: className }
      ),
      emailButton("Claim my spot", claimUrl, theme),
      emailNotice(
        `You were number ${position} on the waitlist. Everyone on it has been told, and the spot goes to whoever claims it first.`,
        theme,
        "warning"
      ),
      emailMuted("If the class is full by the time you open the link, you stay on the waitlist for the next opening.", theme),
      emailParagraph(effectiveStudioName, theme),
    ].join(""),
  })

  if (!shouldSendEmail && !shouldSendSms && !shouldSendChat) {
    await appNotification
    return { success: false, error: "No enabled waitlist notification channel is reachable" }
  }

  let emailResult: SendEmailResult = { success: !shouldSendEmail }

  if (shouldSendEmail) {
    // The studio's own Waitlist Spot Available template, as edited under Message
    // Templates. A template without the claim link can't do the job, so the
    // built-in version below goes instead (as it does when the template is off).
    emailResult = await sendSystemTemplateEmail({
      studioId,
      templateType: "WAITLIST_NOTIFICATION",
      to: normalizedClientEmail,
      requiredVariables: ["claimUrl"],
      variables: {
        firstName: clientName,
        lastName: "",
        className,
        date: dateStr,
        time: timeStr,
        locationName,
        teacherName,
        claimUrl,
        position: String(position),
        studioName: effectiveStudioName,
      },
    })

    if (!emailResult.success) {
      emailResult = await sendStudioEmail(studioId, {
        to: normalizedClientEmail,
        subject: `Spot available: ${className} on ${dateStr}`,
        html,
        text: claimMessage,
      })
    }
  }

  if (shouldSendSms && normalizedClientPhone) {
    await sendWaitlistPlaceText({
      studioId,
      studioName: effectiveStudioName,
      clientId,
      phone: normalizedClientPhone,
      firstName: clientName,
      className,
      locationName,
      startTime,
      timeZone,
      claimUrl,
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

  await appNotification

  if (!shouldSendEmail && (shouldSendSms || shouldSendChat)) {
    return { success: true }
  }

  return emailResult
}

/**
 * Send booking cancellation confirmation email
 * Uses the studio's template when it can say what happened to the money or
 * credit; otherwise a built-in version in the same look.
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

  const timeZone = await resolveEmailTimeZone(studioId, booking.timeZone)
  const dateStr = formatFriendlyDate(booking.startTime, timeZone)
  const timeStr = formatFriendlyTime(booking.startTime, timeZone)

  const formattedRefundAmount = refundAmount ? formatCurrency(refundAmount, refundCurrency || "usd") : null
  let refundMessage = ""
  let refundTone: EmailNoticeTone = "info"
  if (creditReturned) {
    refundMessage = "One class credit has been added back to your account for a future booking. No cash refund has been issued."
    refundTone = "success"
  } else if (cancellationType === 'FREE' && refundAmount && refundAmount > 0) {
    refundMessage = `A full refund of ${formattedRefundAmount} will reach you within 5 to 10 working days.`
    refundTone = "success"
  } else if (cancellationType === 'LATE' && refundAmount && refundAmount > 0) {
    refundMessage = `Because this was a late cancellation, a partial refund of ${formattedRefundAmount} will be processed.`
    refundTone = "warning"
  } else if (cancellationType === 'NO_REFUND') {
    refundMessage = "This was cancelled too close to the class start, so there's no refund or credit back this time."
    refundTone = "warning"
  } else if (cancellationType === 'FREE') {
    refundMessage = "This booking didn't use a class credit or a payment, so there's nothing to give back."
  }

  // Templates written before class credits existed can promise a cash refund.
  // Only a template that prints {{refundMessage}} is trusted to describe a
  // returned credit; any other one is skipped when a credit was returned.
  const templateResult = await sendSystemTemplateEmail({
    studioId,
    templateType: "CLASS_CANCELLED_BY_CLIENT",
    to: clientEmail,
    requiredVariables: creditReturned ? ["refundMessage"] : [],
    variables: {
      firstName: clientName,
      lastName: "",
      className: booking.className,
      date: dateStr,
      time: timeStr,
      locationName: booking.locationName,
      teacherName: booking.teacherName,
      studioName,
      refundAmount: refundAmount ? formatCurrency(refundAmount, refundCurrency || "usd") : "No refund",
      refundMessage,
      // A studio template may print this: plain words, never the stored code.
      cancellationType: describeCancellationType(cancellationType),
    }
  })

  if (templateResult.success) {
    console.log("[EMAIL] Cancellation email sent via system template")
    return templateResult
  }

  console.log("[EMAIL] Falling back to built-in cancellation email")
  const { branding, theme, bookingUrl } = await loadStudioEmailContext(studioId)
  const html = renderEmailShell({
    branding,
    title: `Booking cancelled: ${booking.className}`,
    preheader: refundMessage || `${booking.className}, ${dateStr}`,
    contentHtml: [
      emailHeading("Your booking is cancelled", theme),
      emailParagraph(`Hi ${clientName},`, theme),
      emailParagraph("We've cancelled this booking for you.", theme),
      emailDetails(
        [
          { label: "Date", value: dateStr },
          { label: "Time", value: timeStr },
          { label: "Teacher", value: booking.teacherName },
          { label: "Location", value: booking.locationName },
        ],
        theme,
        { title: booking.className, struck: true }
      ),
      refundMessage ? emailNotice(refundMessage, theme, refundTone) : "",
      emailButton("Book another class", bookingUrl, theme),
      emailParagraph("We hope to see you again soon,", theme),
      emailParagraph(studioName, theme),
    ].join(""),
  })

  return sendStudioEmail(studioId, {
    to: clientEmail,
    subject: `Booking cancelled: ${booking.className} on ${dateStr}`,
    html
  })
}

/**
 * Send one of the studio's everyday emails (Settings, Email Templates).
 * Fetches the template, fills in the variables, puts it in the studio's look
 * and sends it. An untouched original design is upgraded to the new look.
 */
export async function sendSystemTemplateEmail(params: {
  studioId: string
  templateType: string
  to: string
  variables: Record<string, string>
  idempotencyKey?: string
  /** Skip the template (so the caller's built-in version is used) unless it prints all of these. */
  requiredVariables?: string[]
}): Promise<SendEmailResult> {
  const { studioId, templateType, to, variables, idempotencyKey, requiredVariables = [] } = params
  const systemTemplateType = templateType as SystemEmailType

  try {
    let template = await db.systemEmailTemplate.findFirst({
      where: {
        studioId,
        type: systemTemplateType,
        isEnabled: true
      }
    })

    // No row yet for this studio: create it from the shared defaults.
    const defaultTemplate = getDefaultSystemEmailTemplate(templateType)
    if (!template && defaultTemplate) {
      const disabled = await db.systemEmailTemplate.findFirst({
        where: { studioId, type: systemTemplateType },
        select: { id: true },
      })
      if (!disabled) {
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
    }

    if (!template) {
      console.log(`[EMAIL] Template ${templateType} not found or disabled for studio ${studioId}`)
      return { success: false, error: "Template not found or disabled" }
    }

    const { template: effective } = upgradeLegacySystemEmailTemplate(template)

    const printsAll = requiredVariables.every(
      (key) => effective.htmlBody.includes(`{{${key}}}`) && effective.body.includes(`{{${key}}}`)
    )
    if (!printsAll) {
      return { success: false, error: "Template cannot describe this event" }
    }

    const context = await loadStudioEmailContext(studioId)
    let subject = effective.subject
    let htmlBody = applyStudioEmailBranding(effective.htmlBody, context.primaryColor)
    let textBody = effective.body

    const brandedVariables: Record<string, string> = {
      primaryColor: context.primaryColor.primaryColor,
      primaryColorStrong: context.primaryColor.primaryColorStrong,
      studioName: context.studioName,
      bookingUrl: context.bookingUrl,
      ...variables,
    }

    for (const [key, value] of Object.entries(brandedVariables)) {
      const placeholder = new RegExp(`\\{\\{${key}\\}\\}`, 'g')
      subject = subject.replace(placeholder, value)
      htmlBody = htmlBody.replace(placeholder, escapeEmailHtml(value))
      textBody = textBody.replace(placeholder, value)
    }

    // A variable this event has no value for must never reach the person as raw braces.
    const leftover = /\{\{[a-zA-Z][a-zA-Z0-9]*\}\}/g
    subject = subject.replace(leftover, "").trim()
    htmlBody = htmlBody.replace(leftover, "")
    textBody = textBody.replace(leftover, "")

    return sendStudioEmail(studioId, {
      to,
      subject,
      // Content-only templates get the studio's card, logo and footer here. A
      // complete document of the studio's own is sent exactly as written.
      html: ensureBrandedEmailHtml(htmlBody, context.branding, { title: subject }),
      text: textBody,
      idempotencyKey,
    })
  } catch (error) {
    console.error(`[EMAIL] Failed to send template ${templateType}:`, error)
    return { success: false, error: "Failed to send email" }
  }
}
