import twilio from "twilio"
import { Resend } from "resend"
import { db } from "@/lib/db"
import { emailTextBlock, ensureBrandedEmailHtml, resolveEmailTheme } from "@/lib/email-layout"
import { loadStudioEmailBranding } from "@/lib/studio-email-branding"
import {
  FALLBACK_EMAIL_DOMAIN,
  formatFromAddress,
  getStudioEmailRouting,
} from "@/lib/studio-email-routing"
import {
  createBlockedOutboundMessageId,
  getStudioOutboundCommunicationLock,
  isLockedStudioEmailRecipientAllowed,
} from "@/lib/studio-outbound-communications"

/**
 * Communications Service
 * 
 * Configure multiple Twilio numbers in .env:
 * - TWILIO_PHONE_NUMBER (default)
 * - NEXT_PUBLIC_TWILIO_UK_NUMBER (UK number)
 * - NEXT_PUBLIC_TWILIO_IE_NUMBER (Ireland number)
 * - NEXT_PUBLIC_TWILIO_US_NUMBER (US number)
 */

// Twilio client
const twilioClient = process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
  ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
  : null

// Resend client for emails
const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null

export interface SendSMSParams {
  to: string
  toName?: string
  body: string
  from?: string
  clientId?: string
}

export interface SendEmailParams {
  to: string
  toName?: string
  subject: string
  body: string
  htmlBody?: string
  from?: string
  replyTo?: string
  clientId?: string
}

export interface MakeCallParams {
  to: string
  from?: string
  recordCall?: boolean
  callbackUrl?: string
}

// Check if services are configured
export function getServiceStatus() {
  return {
    sms: !!twilioClient,
    voice: !!twilioClient,
    email: !!resend,
    twilioConfigured: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
    emailConfigured: !!process.env.RESEND_API_KEY,
  }
}

// Send SMS - supports both HQ/sales (no studioId) and studio-to-client (with studioId)
export async function sendSMS(
  studioIdOrParams: string | (SendSMSParams & { message?: string }),
  params?: SendSMSParams
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  // Handle both calling patterns
  let studioId: string | undefined
  let smsParams: SendSMSParams & { message?: string }
  
  if (typeof studioIdOrParams === "string") {
    studioId = studioIdOrParams
    smsParams = params!
  } else {
    smsParams = studioIdOrParams
  }

  // Support legacy 'message' field
  const messageBody = smsParams.body || smsParams.message || ""

  if (studioId) {
    const communicationLock = await getStudioOutboundCommunicationLock(studioId)

    if (communicationLock.locked) {
      console.warn("[SMS BLOCKED BY STUDIO OUTBOUND COMMUNICATION LOCK]", {
        studioId,
        subdomain: communicationLock.subdomain,
        reason: communicationLock.reason,
        to: smsParams.to,
      })
      return { success: true, messageId: createBlockedOutboundMessageId("sms") }
    }
  }

  if (!twilioClient) {
    if (process.env.NODE_ENV === "production") {
      return { success: false, error: "SMS provider is not configured" }
    }
    // Log instead of actually sending when not configured
    console.log("[SMS SIMULATION]", { studioId, ...smsParams })
    return { success: true, messageId: "simulated-" + Date.now() }
  }

  try {
    const message = await twilioClient.messages.create({
      to: smsParams.to,
      from: smsParams.from || process.env.TWILIO_PHONE_NUMBER,
      body: messageBody,
    })

    // Store message in database if studio context
    if (studioId && smsParams.clientId) {
      await db.message.create({
        data: {
          channel: "SMS",
          direction: "OUTBOUND",
          status: "SENT",
          body: messageBody,
          fromAddress: smsParams.from || process.env.TWILIO_PHONE_NUMBER || "unknown",
          toAddress: smsParams.to,
          toName: smsParams.toName || null,
          externalId: message.sid,
          sentAt: new Date(),
          studioId,
          clientId: smsParams.clientId
        }
      })
    }

    return { success: true, messageId: message.sid }
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    console.error("SMS Error:", errorMessage)
    return { success: false, error: errorMessage }
  }
}

// Platform email settings (for HQ/sales communications)
const PLATFORM_FROM_EMAIL = process.env.PLATFORM_FROM_EMAIL || "hello@notify.thecurrent.app"
const PLATFORM_FROM_NAME = process.env.PLATFORM_FROM_NAME || "Current"

// Send Email - supports both HQ/sales (no studioId) and studio-to-client (with studioId)
export async function sendEmail(
  studioIdOrParams: string | SendEmailParams,
  params?: SendEmailParams
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  // Handle both calling patterns
  let studioId: string | undefined
  let emailParams: SendEmailParams
  
  if (typeof studioIdOrParams === "string") {
    studioId = studioIdOrParams
    emailParams = params!
  } else {
    emailParams = studioIdOrParams
  }

  if (studioId) {
    const communicationLock = await getStudioOutboundCommunicationLock(studioId)

    if (communicationLock.locked && !isLockedStudioEmailRecipientAllowed(emailParams.to)) {
      console.warn("[EMAIL BLOCKED BY STUDIO OUTBOUND COMMUNICATION LOCK]", {
        studioId,
        subdomain: communicationLock.subdomain,
        reason: communicationLock.reason,
        to: emailParams.to,
        subject: emailParams.subject,
      })
      return { success: true, messageId: createBlockedOutboundMessageId("email") }
    }
  }

  if (!resend) {
    if (process.env.NODE_ENV === "production") {
      return { success: false, error: "Email provider is not configured" }
    }
    // Log instead of actually sending when not configured
    console.log("[EMAIL SIMULATION]", { studioId, ...emailParams })
    return { success: true, messageId: "simulated-" + Date.now() }
  }

  try {
    let fromAddress: string
    let replyDomain = FALLBACK_EMAIL_DOMAIN
    let replyTo: string
    let trackingMessageId: string | null = null

    if (studioId) {
      const routing = await getStudioEmailRouting(studioId)
      fromAddress = routing.from
      replyDomain = routing.replyDomain || FALLBACK_EMAIL_DOMAIN

      trackingMessageId = `msg_${Date.now()}_${Math.random().toString(36).substring(7)}`
      const threadId = emailParams.clientId
        ? `m_${trackingMessageId}`
        : `s_${studioId}_${trackingMessageId}`

      // Create trackable reply-to address
      replyTo = emailParams.replyTo || `reply+${threadId}@${replyDomain}`
    } else {
      // HQ/Sales email - use platform from address
      fromAddress = emailParams.from || formatFromAddress(PLATFORM_FROM_NAME, PLATFORM_FROM_EMAIL)
      replyTo = emailParams.replyTo || PLATFORM_FROM_EMAIL
    }

    // Same look as every other email: a typed message or a bare fragment gets
    // the sender's branded card; a complete HTML document is sent as written.
    const emailBranding = await loadStudioEmailBranding(studioId)
    const htmlContent = ensureBrandedEmailHtml(
      emailParams.htmlBody || emailTextBlock(emailParams.body, resolveEmailTheme(emailBranding)),
      emailBranding,
      { title: emailParams.subject }
    )

    const { data, error } = await resend.emails.send({
      from: fromAddress,
      to: [emailParams.to],
      subject: emailParams.subject,
      html: htmlContent,
      text: emailParams.body,
      replyTo
    })

    if (error) {
      console.error("Resend error:", error)
      return { success: false, error: error.message }
    }

    // Store message in database if studio context
    if (studioId && emailParams.clientId) {
      await db.message.create({
        data: {
          ...(trackingMessageId ? { id: trackingMessageId } : {}),
          channel: "EMAIL",
          direction: "OUTBOUND",
          status: "SENT",
          subject: emailParams.subject,
          body: emailParams.body,
          htmlBody: htmlContent,
          fromAddress,
          toAddress: emailParams.to,
          toName: emailParams.toName || null,
          threadId: `s_${studioId}_c_${emailParams.clientId}`,
          externalId: data?.id,
          sentAt: new Date(),
          studioId,
          clientId: emailParams.clientId
        }
      })
    }

    return { success: true, messageId: data?.id }
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    console.error("Email Error:", errorMessage)
    return { success: false, error: errorMessage }
  }
}

// Initiate a call (returns TwiML for browser-based calling)
export async function initiateCall(params: MakeCallParams): Promise<{ success: boolean; callSid?: string; error?: string }> {
  if (!twilioClient) {
    if (process.env.NODE_ENV === "production") {
      return { success: false, error: "Voice provider is not configured" }
    }
    console.log("[CALL SIMULATION]", params)
    return { success: true, callSid: "simulated-" + Date.now() }
  }

  try {
    const call = await twilioClient.calls.create({
      to: params.to,
      from: params.from || process.env.TWILIO_PHONE_NUMBER!,
      record: params.recordCall ?? true,
      statusCallback: params.callbackUrl,
      statusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
      url: `${process.env.NEXTAUTH_URL}/api/twilio/voice`, // TwiML endpoint
    })
    return { success: true, callSid: call.sid }
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    console.error("Call Error:", errorMessage)
    return { success: false, error: errorMessage }
  }
}

// Generate Twilio capability token for browser calling
export async function getTwilioToken(identity: string): Promise<string | null> {
  if (!twilioClient || !process.env.TWILIO_APP_SID || !process.env.TWILIO_API_KEY || !process.env.TWILIO_API_SECRET) {
    return null
  }

  const AccessToken = twilio.jwt.AccessToken
  const VoiceGrant = AccessToken.VoiceGrant

  const voiceGrant = new VoiceGrant({
    outgoingApplicationSid: process.env.TWILIO_APP_SID,
    incomingAllow: true,
  })

  const token = new AccessToken(
    process.env.TWILIO_ACCOUNT_SID!,
    process.env.TWILIO_API_KEY,
    process.env.TWILIO_API_SECRET,
    { identity }
  )

  token.addGrant(voiceGrant)
  return token.toJwt()
}
