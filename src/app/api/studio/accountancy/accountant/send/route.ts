import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { accountantPackLastMonth } from "@/lib/accountancy/accountant-pack"
import {
  isManualSendLimitReached,
  isMissingAccountancyTable,
  loadPackStudio,
  manualSendsInLastHour,
  markAccountantMonthSent,
  packRecipients,
  readAccountantSettings,
  sendAccountantPack,
} from "@/lib/accountancy/accountant-pack-send"
import { ACCOUNTANT_MANUAL_SENDS_PER_HOUR } from "@/lib/accountancy/accountant-settings"

export const dynamic = "force-dynamic"
export const maxDuration = 300

// POST { mode: "test" } sends last month's pack to the owner only, marked TEST; it does not count
// as sent. POST { mode: "now" } sends last month's pack to the accountant straight away.
export async function POST(request: Request) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = (await request.json().catch(() => null)) as { mode?: unknown } | null
  const mode = body?.mode
  if (mode !== "test" && mode !== "now") {
    return NextResponse.json({ error: "Choose a test or a real send." }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
  }

  try {
    const [studio, user, settings] = await Promise.all([
      loadPackStudio(owner.studioId),
      db.user.findUnique({ where: { id: owner.userId }, select: { email: true } }),
      readAccountantSettings(owner.studioId),
    ])
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404, headers: ACCOUNTANCY_NO_STORE })

    if (isManualSendLimitReached(await manualSendsInLastHour(owner.studioId))) {
      return NextResponse.json(
        { error: `You've sent ${ACCOUNTANT_MANUAL_SENDS_PER_HOUR} in the last hour. Please wait a bit and try again.` },
        { status: 429, headers: ACCOUNTANCY_NO_STORE }
      )
    }

    const month = accountantPackLastMonth(new Date(), studio.timeZone)
    const ownerEmail = user?.email?.trim().toLowerCase() || studio.ownerEmail
    let to: string[]
    if (mode === "test") {
      if (!ownerEmail) {
        return NextResponse.json({ error: "Your account has no email address to send the test to." }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
      }
      to = [ownerEmail]
    } else {
      if (settings.accountantEmails.length === 0) {
        return NextResponse.json({ error: "Add your accountant's email address first." }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
      }
      to = packRecipients(settings, ownerEmail)
    }

    const result = await sendAccountantPack({
      studioId: owner.studioId,
      month,
      trigger: mode === "test" ? "test" : "manual",
      to,
      replyTo: ownerEmail,
      settings,
    })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 502, headers: ACCOUNTANCY_NO_STORE })
    // A test never counts as sent; a real send stops the schedule sending the same month again.
    if (mode === "now") await markAccountantMonthSent(owner.studioId, month)
    return NextResponse.json({ ok: true, month, sentTo: to }, { headers: ACCOUNTANCY_NO_STORE })
  } catch (error) {
    if (isMissingAccountancyTable(error)) {
      return NextResponse.json(
        { error: "Accountancy isn't fully set up for your studio yet. Please contact CURRENT." },
        { status: 409, headers: ACCOUNTANCY_NO_STORE }
      )
    }
    console.error("Accountant pack send failed:", error)
    return NextResponse.json({ error: "The email could not be sent. Please try again later." }, { status: 500, headers: ACCOUNTANCY_NO_STORE })
  }
}
