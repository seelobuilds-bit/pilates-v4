import { NextRequest, NextResponse } from "next/server"
import { sendEmail, sendSMS } from "@/lib/communications"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { renderMarketingPreviewVariables } from "@/lib/marketing-message-preview"
import { getSession } from "@/lib/session"
import { db } from "@/lib/db"
import { buildCampaignBookingLink, buildCampaignPromotionBookingLink } from "@/lib/marketing/campaign-template"
import { buildAutomationTestLinkUrl } from "@/lib/marketing/automation-test-send"
import { getAppBaseUrl } from "@/lib/studio-links"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function normalizeChannel(value: unknown) {
  return String(value || "").toUpperCase()
}

function normalizeRecipient(channel: string, value: unknown) {
  const recipient = typeof value === "string" ? value.trim() : ""
  if (!recipient) return ""
  if (channel === "EMAIL") return recipient.toLowerCase()
  return recipient
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSession()

    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const body = await request.json()
    const channel = normalizeChannel(body.channel)
    const to = normalizeRecipient(channel, body.to || (channel === "EMAIL" ? session.user.email : ""))
    const subject = typeof body.subject === "string" ? body.subject.trim() : ""
    const messageBody = typeof body.body === "string" ? body.body.trim() : ""
    const htmlBody = typeof body.htmlBody === "string" && body.htmlBody.trim() ? body.htmlBody : null
    const promotionId = typeof body.promotionId === "string" ? body.promotionId.trim() : ""

    if (channel !== "EMAIL" && channel !== "SMS") {
      return NextResponse.json({ error: "Channel must be EMAIL or SMS" }, { status: 400 })
    }

    if (!to || (channel === "EMAIL" && !EMAIL_PATTERN.test(to))) {
      return NextResponse.json({ error: channel === "EMAIL" ? "Enter a valid email address" : "Enter a phone number" }, { status: 400 })
    }

    if (!messageBody || (channel === "EMAIL" && !subject)) {
      return NextResponse.json({ error: "Subject and message content are required before sending a test" }, { status: 400 })
    }

    // A test must read like the real thing: this studio's own name and booking
    // link, never the editor's sample values ("Current Studio", studio.example).
    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { name: true, subdomain: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }
    const baseUrl = getAppBaseUrl()
    let promotionVariables: Record<string, string> = {
      studioName: studio.name,
      bookingLink: buildCampaignBookingLink({ baseUrl, subdomain: studio.subdomain }),
      // A sample page, never a real link: no refer a friend link is made for the person testing.
      referralLink: buildAutomationTestLinkUrl(baseUrl, "referral"),
      ...(session.user.firstName ? { firstName: session.user.firstName } : {}),
      ...(session.user.lastName ? { lastName: session.user.lastName } : {}),
    }
    if (promotionId) {
      const promotion = await db.promotion.findFirst({
        where: { id: promotionId, studioId, active: true },
        select: { code: true },
      })
      if (!promotion) {
        return NextResponse.json({ error: "Active discount code was not found" }, { status: 404 })
      }
      promotionVariables = {
        ...promotionVariables,
        promoCode: promotion.code,
        promoBookingLink: buildCampaignPromotionBookingLink({
          baseUrl,
          subdomain: studio.subdomain,
          code: promotion.code,
        }),
      }
    }

    const renderedBody = renderMarketingPreviewVariables(messageBody, promotionVariables)

    if (channel === "EMAIL") {
      const renderedSubject = `[Test] ${renderMarketingPreviewVariables(subject, promotionVariables)}`
      const result = await sendEmail(studioId, {
        to,
        subject: renderedSubject,
        body: renderedBody,
        htmlBody: htmlBody ? renderMarketingPreviewVariables(htmlBody, promotionVariables) : undefined,
      })

      if (!result.success) {
        return NextResponse.json({ error: result.error || "Failed to send test email" }, { status: 502 })
      }

      return NextResponse.json({ success: true, channel, messageId: result.messageId })
    }

    const result = await sendSMS(studioId, {
      to,
      body: `[Test] ${renderedBody}`,
    })

    if (!result.success) {
      return NextResponse.json({ error: result.error || "Failed to send test SMS" }, { status: 502 })
    }

    return NextResponse.json({ success: true, channel, messageId: result.messageId })
  } catch (error) {
    console.error("Error sending marketing test message:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
