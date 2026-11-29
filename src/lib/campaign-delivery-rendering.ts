import { sendSMS } from "@/lib/communications"
import { sendEmail } from "@/lib/email"
import {
  buildMarketingEmailHtml,
  parseMarketingEmailBuilderDocument,
  parseMarketingEmailGeneratedMetadata,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import {
  buildCampaignTemplateVariables,
  findUnresolvedCampaignTemplateVariables,
  findUnsupportedCampaignTemplateVariables,
  renderCampaignHtmlTemplate,
  renderCampaignTextTemplate,
  type CampaignTemplateCredits,
} from "@/lib/marketing/campaign-template"
import { appendMarketingOptOut } from "@/lib/marketing/opt-out"
import { getAppBaseUrl } from "@/lib/studio-links"
import { linkifyEmailHtml } from "@/lib/plain-words"
import { textLink } from "@/lib/texts/wording"

type CampaignDeliveryChannel = "EMAIL" | "SMS"

type CampaignDeliveryLocation = {
  name: string
  address?: string | null
  city?: string | null
  state?: string | null
  zipCode?: string | null
}

type CampaignDeliveryCampaign = {
  id: string
  channel: CampaignDeliveryChannel
  subject: string | null
  body: string
  htmlBody: string | null
  location?: CampaignDeliveryLocation | null
  promotion?: { code: string } | null
}

type CampaignDeliveryStudio = {
  id: string
  name: string
  subdomain: string
  country?: string | null
  primaryColor?: string | null
  logoUrl?: string | null
  brandingConfig?: {
    primaryColor?: string | null
    canvasColor?: string | null
    surfaceColor?: string | null
    textPrimary?: string | null
    textMuted?: string | null
    logoUrl?: string | null
  } | null
  typographyConfig?: {
    displayFontFamily?: string | null
    bodyFontFamily?: string | null
  } | null
}

type CampaignDeliveryClient = {
  id: string
  firstName: string
  lastName: string
}

export function campaignBaseUrl() {
  const configured = getAppBaseUrl()

  try {
    const parsed = new URL(configured)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin
    }
  } catch {
    // Fall through to the canonical production origin.
  }

  return "https://www.thecurrent.app"
}

function campaignBranding(studio: CampaignDeliveryStudio): MarketingPreviewBranding {
  return {
    studioName: studio.name,
    primaryColor: studio.brandingConfig?.primaryColor || studio.primaryColor,
    canvasColor: studio.brandingConfig?.canvasColor,
    surfaceColor: studio.brandingConfig?.surfaceColor,
    textColor: studio.brandingConfig?.textPrimary,
    mutedColor: studio.brandingConfig?.textMuted,
    logoUrl: studio.brandingConfig?.logoUrl || studio.logoUrl,
    displayFontFamily: studio.typographyConfig?.displayFontFamily,
    bodyFontFamily: studio.typographyConfig?.bodyFontFamily,
  }
}

function campaignEmailTemplate(
  campaign: CampaignDeliveryCampaign,
  studio: CampaignDeliveryStudio
) {
  if (!campaign.htmlBody) return null

  const builder = parseMarketingEmailBuilderDocument(campaign.htmlBody)
  const generated = parseMarketingEmailGeneratedMetadata(campaign.htmlBody)

  // Generated previews contain sample values in the browser. Rebuild them from
  // their persisted template metadata so samples can never leak to recipients.
  if (builder || generated) {
    return buildMarketingEmailHtml({
      subject: campaign.subject,
      preheader: generated?.preheader,
      body: campaign.body,
      branding: campaignBranding(studio),
      builder,
      renderMode: "template",
    })
  }

  // Explicit HTML mode remains studio-authored HTML, with only the documented
  // campaign variables substituted below.
  return campaign.htmlBody
}

// What a link reads as when the studio typed {bookingLink} etc. into the text of an email.
const CAMPAIGN_LINK_LABELS: Record<string, string> = {
  bookingLink: "Book a class",
  promoBookingLink: "Book with your offer",
  referralLink: "Your invite link",
}

function campaignLinkLabels(variables: Record<string, unknown>) {
  const labels: Record<string, string> = {}
  for (const [key, label] of Object.entries(CAMPAIGN_LINK_LABELS)) {
    const value = variables[key]
    if (typeof value === "string" && value) labels[value] = label
  }
  return labels
}

export async function renderCampaignDelivery(params: {
  campaign: CampaignDeliveryCampaign
  studio: CampaignDeliveryStudio
  client: CampaignDeliveryClient
  unsubscribeUrl: string | null
  /** This recipient's credits, when the campaign uses {creditsLeft}, {packName} or {packExpiryDate}. */
  credits?: CampaignTemplateCredits | null
  /** This recipient's own refer a friend link, when the campaign uses {referralLink}. Missing = refused. */
  referralLink?: string | null
  /** SMS: the studio's opt-out line ("Reply STOP to opt out"), from loadMarketingTextFooter. */
  smsFooter?: string | null
}): Promise<{ subject: string | null; body: string; htmlBody: string | null }> {
  const { campaign, studio, client, unsubscribeUrl } = params

  if (!unsubscribeUrl) {
    throw new Error("Campaign delivery requires a valid opt-out URL")
  }

  if (campaign.channel === "EMAIL" && !campaign.subject?.trim()) {
    throw new Error("Email campaign delivery requires a subject")
  }

  const variables = buildCampaignTemplateVariables({
    client,
    studio,
    location: campaign.location,
    promotion: campaign.promotion,
    credits: params.credits,
    referralLink: params.referralLink,
    baseUrl: campaignBaseUrl(),
  })
  const htmlTemplate =
    campaign.channel === "EMAIL" ? campaignEmailTemplate(campaign, studio) : null
  const templates = [campaign.subject, campaign.body, htmlTemplate]
  const unsupported = findUnsupportedCampaignTemplateVariables(...templates)
  if (unsupported.length) {
    throw new Error(`Unsupported campaign variable${unsupported.length === 1 ? "" : "s"}: ${unsupported.join(", ")}`)
  }

  const unresolved = findUnresolvedCampaignTemplateVariables(templates, variables)
  if (unresolved.length) {
    throw new Error(`Unresolved campaign variable${unresolved.length === 1 ? "" : "s"}: ${unresolved.join(", ")}`)
  }

  const subject = campaign.subject
    ? renderCampaignTextTemplate(campaign.subject, variables)
    : null
  // Texts: links without "https://" in front, so they read shorter (they still open).
  const textVariables =
    campaign.channel === "SMS"
      ? Object.fromEntries(
          Object.entries(variables).map(([key, value]) => [
            key,
            CAMPAIGN_LINK_LABELS[key] && typeof value === "string" ? textLink(value) : value,
          ])
        )
      : variables
  const body = renderCampaignTextTemplate(campaign.body, textVariables as typeof variables)
  // Emails: an address typed out as text becomes short link text ("Book a class").
  const htmlBody = htmlTemplate
    ? linkifyEmailHtml(
        renderCampaignHtmlTemplate(htmlTemplate, variables),
        campaignLinkLabels(variables),
        studio.brandingConfig?.primaryColor || studio.primaryColor || null
      )
    : null
  const withOptOut = appendMarketingOptOut({
    body,
    htmlBody,
    optOutUrl: unsubscribeUrl,
    channel: campaign.channel,
    smsFooter: campaign.channel === "SMS" ? params.smsFooter : undefined,
  })

  return {
    subject,
    body: withOptOut.body,
    htmlBody: campaign.channel === "EMAIL" ? withOptOut.htmlBody : null,
  }
}

function isBlockedProviderMessageId(
  messageId: string | undefined,
  channel: CampaignDeliveryChannel
) {
  return Boolean(messageId?.startsWith(`blocked_${channel.toLowerCase()}_`))
}

function isValidUnsubscribeUrl(value: string | null | undefined): value is string {
  if (!value || /[\r\n\u0000]/.test(value)) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

export async function sendCampaignDelivery(params: {
  channel: CampaignDeliveryChannel
  campaignId: string
  deliveryId: string
  clientId: string
  studioId: string
  toAddress: string
  toName?: string | null
  fromAddress: string
  subject: string | null
  body: string
  htmlBody: string | null
  replyTo?: string | null
  unsubscribeUrl?: string | null
  idempotencyKey: string
}): Promise<{
  success: boolean
  messageId?: string
  error?: string
  blocked?: boolean
  /** Why a blocked text was not sent, when it was not the outbound lock. */
  skippedReason?: string
  ambiguous?: boolean
}> {
  try {
    if (params.channel === "EMAIL") {
      if (!params.subject?.trim()) {
        return { success: false, error: "Email campaign delivery requires a subject" }
      }
      if (!params.htmlBody) {
        return { success: false, error: "Email campaign delivery requires HTML content" }
      }
      if (!isValidUnsubscribeUrl(params.unsubscribeUrl)) {
        return { success: false, error: "Email campaign delivery requires a valid unsubscribe URL" }
      }

      const result = await sendEmail({
        studioId: params.studioId,
        to: params.toAddress,
        subject: params.subject,
        html: params.htmlBody,
        text: params.body,
        from: params.fromAddress,
        replyTo: params.replyTo || undefined,
        headers: {
          "List-Unsubscribe": `<${params.unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        tags: [
          { name: "kind", value: "campaign" },
          { name: "campaign_id", value: params.campaignId },
          { name: "delivery_id", value: params.deliveryId },
          { name: "client_id", value: params.clientId },
        ],
        idempotencyKey: params.idempotencyKey,
      })

      return {
        ...result,
        blocked: isBlockedProviderMessageId(result.messageId, "EMAIL"),
        // Provider retries use the same Resend idempotency key, so an uncertain
        // HTTP result is safe for the worker to retry.
        ambiguous: false,
      }
    }

    const result = await sendSMS(params.studioId, {
      to: params.toAddress,
      toName: params.toName || undefined,
      body: params.body,
      clientId: params.clientId,
      kind: "MARKETING",
      dedupeKey: `campaign:${params.deliveryId}`,
      recordInInbox: false,
    })

    if (result.skipped) {
      // Nothing went out (texts switched off, no consent, limit reached): skip, never retry.
      return { success: false, error: result.error, blocked: true, skippedReason: result.error, ambiguous: false }
    }

    return {
      ...result,
      blocked: isBlockedProviderMessageId(result.messageId, "SMS"),
      // Twilio's create-message call has no equivalent stable idempotency key.
      // Treat an uncertain provider failure as terminal to avoid duplicate texts.
      ambiguous: !result.success,
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Campaign provider request failed",
      ambiguous: params.channel === "SMS",
    }
  }
}
