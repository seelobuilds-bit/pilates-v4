import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendSMS } from "@/lib/communications"
import { sendEmail } from "@/lib/email"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { resolveStudioTimeZone } from "@/lib/timezone"
import { renderAutomationMessage } from "@/lib/marketing/automation-message"
import {
  buildAutomationTestLinkUrl,
  buildAutomationTestVars,
  withAutomationTestSubject,
} from "@/lib/marketing/automation-test-send"
import {
  AUTOMATION_TRIGGER_KEYS,
  describeUnsupportedAutomationVariables,
  findUnsupportedAutomationVariables,
} from "@/lib/marketing/automation-variables"
import { buildCampaignBookingLink } from "@/lib/marketing/campaign-template"
import { getAppBaseUrl } from "@/lib/studio-links"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function text(value: unknown) {
  return typeof value === "string" ? value : ""
}

// POST - Send one step of an automation (saved or not) to a single test inbox or phone.
// A test never enrols anyone, never queues jobs and never changes the automation.
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()

    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Send the step to test" }, { status: 400 })
    }

    const trigger = text(body.trigger)
    const channel = text(body.channel).toUpperCase()
    const subject = text(body.subject).trim()
    const messageBody = text(body.body).trim()
    const htmlBody = text(body.htmlBody).trim() ? text(body.htmlBody) : null

    if (!(AUTOMATION_TRIGGER_KEYS as readonly string[]).includes(trigger)) {
      return NextResponse.json({ error: "Unknown automation trigger" }, { status: 400 })
    }
    if (channel !== "EMAIL" && channel !== "SMS") {
      return NextResponse.json({ error: "Channel must be EMAIL or SMS" }, { status: 400 })
    }
    if (!messageBody || (channel === "EMAIL" && !subject)) {
      return NextResponse.json(
        { error: channel === "EMAIL" ? "Add a subject and some content before sending a test" : "Add a message before sending a test" },
        { status: 400 }
      )
    }

    const unsupported = findUnsupportedAutomationVariables(trigger, [subject, messageBody, htmlBody])
    if (unsupported.length > 0) {
      return NextResponse.json({ error: describeUnsupportedAutomationVariables(unsupported) }, { status: 400 })
    }

    const requested = text(body.to).trim()
    const to = channel === "EMAIL" ? (requested || session.user.email || "").trim().toLowerCase() : requested
    if (!to || (channel === "EMAIL" && !EMAIL_PATTERN.test(to))) {
      return NextResponse.json(
        { error: channel === "EMAIL" ? "Enter a valid email address for the test" : "Enter a phone number for the test" },
        { status: 400 }
      )
    }

    const segmentIds = Array.isArray(body.segmentIds)
      ? body.segmentIds.filter((value: unknown): value is string => typeof value === "string" && value.trim().length > 0)
      : []
    const formTemplateId = text(body.formTemplateId).trim()
    const locationId = text(body.locationId).trim()

    const [studio, location, teacher, segment, formTemplate] = await Promise.all([
      db.studio.findUnique({ where: { id: studioId }, select: { name: true, subdomain: true, timezone: true, country: true } }),
      db.location.findFirst({
        where: { studioId, isActive: true, ...(locationId ? { id: locationId } : {}) },
        orderBy: { createdAt: "asc" },
        select: { name: true },
      }),
      db.teacher.findFirst({
        where: { studioId, isActive: true },
        orderBy: { createdAt: "asc" },
        select: { user: { select: { firstName: true, lastName: true } } },
      }),
      segmentIds.length > 0
        ? db.segment.findFirst({ where: { studioId, id: segmentIds[0] }, select: { name: true } })
        : Promise.resolve(null),
      formTemplateId
        ? db.clientFormTemplate.findFirst({ where: { studioId, id: formTemplateId }, select: { title: true } })
        : Promise.resolve(null),
    ])

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const baseUrl = getAppBaseUrl()
    let bookingLink: string | null = null
    try {
      bookingLink = buildCampaignBookingLink({ baseUrl, subdomain: studio.subdomain })
    } catch {
      bookingLink = null
    }

    const vars = buildAutomationTestVars({
      studioName: studio.name,
      bookingLink,
      baseUrl,
      timeZone: resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country }),
      recipient: { firstName: session.user.firstName, lastName: session.user.lastName },
      triggerDays: typeof body.triggerDays === "number" ? body.triggerDays : Number(body.triggerDays) || null,
      locationName: location?.name,
      teacherName: teacher ? `${teacher.user.firstName} ${teacher.user.lastName}`.trim() : null,
      segmentName: segment?.name,
      formTitle: formTemplate?.title,
      hasLinkedForm: Boolean(formTemplate),
    })

    const rendered = renderAutomationMessage({
      channel,
      subject: subject || null,
      body: messageBody,
      htmlBody,
      vars,
      optOutUrl: buildAutomationTestLinkUrl(baseUrl, "opt-out"),
      addReviewLink: trigger === "REVIEW_REQUEST",
    })

    if (channel === "EMAIL") {
      const result = await sendEmail({
        studioId,
        to,
        subject: withAutomationTestSubject(rendered.subject),
        html: rendered.htmlBody || `<p>${rendered.body.replace(/\n/g, "<br>")}</p>`,
        text: rendered.body,
      })
      if (!result.success) {
        return NextResponse.json({ error: result.error || "The test email could not be sent" }, { status: 502 })
      }
      return NextResponse.json({ success: true, channel, to })
    }

    const result = await sendSMS(studioId, { to, body: `[Test] ${rendered.body}` })
    if (!result.success) {
      return NextResponse.json({ error: result.error || "The test text could not be sent" }, { status: 502 })
    }
    return NextResponse.json({ success: true, channel, to })
  } catch (error) {
    console.error("Error sending automation test:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
