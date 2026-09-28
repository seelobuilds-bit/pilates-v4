import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { getStudioFeatureDefinition } from "@/lib/studio-features/registry"
import { StudioFeatureSchemaPendingError, getStudioFeatures, saveStudioFeatureSettings } from "@/lib/studio-features/store"
import { coerceStudioFeatureValue } from "@/lib/studio-features/values"
import { isMissingTextSchema, loadStudioTextAccountForAdmin } from "@/lib/texts/account"
import { formatTextSender } from "@/lib/texts/phone-numbers"

// What the studio's SMS templates page needs: are texts on, which ones, and when the reminder
// goes. The studio may change the reminder hours (Charlie, 25 Sep); every other text switch is
// CURRENT's, on Features & rules.

const noStore = { "Cache-Control": "private, no-store" }

async function ownerStudioId() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return null
  return { studioId: session.user.studioId, userId: session.user.id }
}

async function loadTextsStatus(studioId: string) {
  const features = await getStudioFeatures(studioId)
  let accountState: string = "not_connected"
  let sender: string | null = null
  try {
    const account = await loadStudioTextAccountForAdmin(studioId)
    accountState = account.state
    sender = account.state === "verified" ? formatTextSender(account.sender) : null
  } catch (error) {
    if (!isMissingTextSchema(error)) throw error
  }
  const enabled = features["texts.enabled"] === true
  return {
    textsOn: enabled && accountState === "verified",
    enabled,
    accountReady: accountState === "verified",
    sender,
    texts: {
      BOOKING_CONFIRMATION: features["texts.bookingConfirmations"] === true,
      CLASS_REMINDER_24HR: features["texts.classReminders"] === true,
      WAITLIST_NOTIFICATION: features["texts.waitlistSpots"] === true,
      CLASS_CANCELLED: features["texts.classCancelled"] === true,
    },
    marketing: features["texts.marketing"] === true,
    reminderHoursBefore: Number(features["texts.reminderHoursBefore"]),
    optOutWording: String(features["texts.optOutWording"] || "Reply STOP to opt out"),
  }
}

export async function GET() {
  const owner = await ownerStudioId()
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return NextResponse.json(await loadTextsStatus(owner.studioId), { headers: noStore })
}

export async function PATCH(request: NextRequest) {
  const origin = request.headers.get("origin")
  if ((origin && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  }
  const owner = await ownerStudioId()
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = (await request.json().catch(() => null)) as { reminderHoursBefore?: unknown } | null
  const feature = getStudioFeatureDefinition("texts.reminderHoursBefore")
  const raw = typeof body?.reminderHoursBefore === "string" ? Number(body.reminderHoursBefore) : body?.reminderHoursBefore
  const value = feature ? coerceStudioFeatureValue(feature, raw) : undefined
  if (!feature || feature.type !== "number" || value === undefined) {
    return NextResponse.json({ error: "Choose a whole number of hours from 1 to 72." }, { status: 400 })
  }
  try {
    await saveStudioFeatureSettings(owner.studioId, [{ key: feature.key, value }], owner.userId)
  } catch (error) {
    if (error instanceof StudioFeatureSchemaPendingError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("Failed to save reminder hours:", error)
    return NextResponse.json({ error: "Could not save the reminder time." }, { status: 500 })
  }
  // Settings may be cached for this request, so answer with the value just saved.
  return NextResponse.json({ ...(await loadTextsStatus(owner.studioId)), reminderHoursBefore: value }, { headers: noStore })
}
