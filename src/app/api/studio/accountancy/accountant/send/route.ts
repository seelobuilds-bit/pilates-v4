import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { accountantPackLastMonth, isSendableAccountantMonth } from "@/lib/accountancy/accountant-pack"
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

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: ACCOUNTANCY_NO_STORE })
}

// POST { mode: "test", month? } sends a finished month's pack to the signed-in owner only, marked
// TEST; it never counts as sent. POST { mode: "now", month? } sends it to the accountant straight
// away, only while "Email my accountant" is on. month defaults to last month.
export async function POST(request: Request) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = (await request.json().catch(() => null)) as { mode?: unknown; month?: unknown } | null
  const mode = body?.mode
  if (mode !== "test" && mode !== "now") return reply({ error: "Choose a test or a real send." }, 400)

  try {
    const [studio, user, settings] = await Promise.all([
      loadPackStudio(owner.studioId),
      db.user.findUnique({ where: { id: owner.userId }, select: { email: true } }),
      readAccountantSettings(owner.studioId),
    ])
    if (!studio) return reply({ error: "Studio not found" }, 404)

    const now = new Date()
    const month = body?.month == null || body.month === "" ? accountantPackLastMonth(now, studio.timeZone) : body.month
    if (!isSendableAccountantMonth(month, now, studio.timeZone)) {
      return reply({ error: "Pick a month that has finished, from the last 12 months." }, 400)
    }

    let to: string[]
    if (mode === "test") {
      // Only ever the person signed in, never the accountant or anyone else.
      const yourEmail = user?.email?.trim().toLowerCase() || null
      if (!yourEmail) return reply({ error: "Your login has no email address to send the test to." }, 400)
      to = [yourEmail]
    } else {
      if (!settings.isEnabled) return reply({ error: "Emailing your accountant is off. Switch it on first." }, 400)
      if (settings.accountantEmails.length === 0) return reply({ error: "Add your accountant's email address first." }, 400)
      to = packRecipients(settings, studio.ownerEmail)
    }

    if (isManualSendLimitReached(await manualSendsInLastHour(owner.studioId, now))) {
      return reply({ error: `You've sent ${ACCOUNTANT_MANUAL_SENDS_PER_HOUR} in the last hour. Please wait a bit and try again.` }, 429)
    }

    const result = await sendAccountantPack({
      studioId: owner.studioId,
      month,
      trigger: mode === "test" ? "test" : "manual",
      to,
      replyTo: studio.ownerEmail,
      settings,
      now,
    })
    if (!result.ok) return reply({ error: result.error }, 502)
    // A test never counts as sent; a real send stops the schedule sending the same month again.
    if (mode === "now") await markAccountantMonthSent(owner.studioId, month)
    return reply({ ok: true, month, sentTo: to })
  } catch (error) {
    if (isMissingAccountancyTable(error)) {
      return reply({ error: "Accountancy isn't fully set up for your studio yet. Please contact CURRENT." }, 409)
    }
    console.error("Accountant pack send failed:", error)
    return reply({ error: "The email could not be sent. Please try again later." }, 500)
  }
}
