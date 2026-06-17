import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { sendPlatformEmail } from "@/lib/email"
import { buildPublicRateLimitKey, checkPublicRateLimit, isSameOriginPost } from "@/lib/public-request-security"

function getNestedString(value: unknown, path: string[]) {
  let current = value
  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return ""
    current = (current as Record<string, unknown>)[key]
  }
  return typeof current === "string" ? current.trim() : ""
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")
}

function toJsonPayload(payload: unknown): Prisma.InputJsonValue {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {}
  }
  return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue
}

export async function POST(request: Request) {
  try {
    if (!isSameOriginPost(request)) {
      return NextResponse.json({ error: "Invalid request origin" }, { status: 403 })
    }

    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("website-copy", request),
      limit: 8,
      windowMs: 60 * 60_000,
    })

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many submissions. Please try again later." },
        { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } }
      )
    }

    const body = await request.json()
    const payload = body?.payload
    const studioName = getNestedString(payload, ["basics", "studioName"])
    const contactEmail = getNestedString(payload, ["basics", "contactEmail"])
    const contactName = getNestedString(payload, ["basics", "legalName"])
    const bookingSystem = getNestedString(payload, ["basics", "bookingSystem"])

    if (!studioName || !contactEmail) {
      return NextResponse.json(
        { error: "Studio name and contact email are required before submitting." },
        { status: 400 }
      )
    }

    const submission = await db.websiteCopySubmission.create({
      data: {
        studioName,
        contactEmail,
        contactName: contactName || null,
        bookingSystem: bookingSystem || null,
        payload: toJsonPayload(payload),
      },
    })

    const notifyTo = process.env.WEBSITE_COPY_NOTIFY_TO || process.env.PLATFORM_REPLY_TO
    if (notifyTo) {
      const town = getNestedString(payload, ["basics", "town"])
      const bookingLink = getNestedString(payload, ["basics", "bookingLink"])
      const instagram = getNestedString(payload, ["basics", "instagram"])

      void sendPlatformEmail({
        to: notifyTo,
        subject: `Website copy submitted: ${studioName}`,
        html: `
          <div style="font-family:Arial,sans-serif;line-height:1.5;color:#171717">
            <h1 style="font-size:20px;margin:0 0 12px">Website copy submitted</h1>
            <p><strong>Studio:</strong> ${escapeHtml(studioName)}</p>
            <p><strong>Email:</strong> ${escapeHtml(contactEmail)}</p>
            <p><strong>Town / region:</strong> ${escapeHtml(town || "Not provided")}</p>
            <p><strong>Booking system:</strong> ${escapeHtml(bookingSystem || "Not provided")}</p>
            <p><strong>Booking link:</strong> ${escapeHtml(bookingLink || "Not provided")}</p>
            <p><strong>Instagram:</strong> ${escapeHtml(instagram || "Not provided")}</p>
            <p><strong>Submission ID:</strong> ${escapeHtml(submission.id)}</p>
            <p>The full structured payload is saved in <code>WebsiteCopySubmission.payload</code>.</p>
          </div>
        `,
      }).catch((error) => {
        console.error("Failed to send website copy notification:", error)
      })
    }

    return NextResponse.json({
      success: true,
      submissionId: submission.id,
      message: "Website copy submitted successfully.",
    })
  } catch (error) {
    console.error("Failed to submit website copy:", error)
    return NextResponse.json({ error: "Failed to submit website copy." }, { status: 500 })
  }
}
