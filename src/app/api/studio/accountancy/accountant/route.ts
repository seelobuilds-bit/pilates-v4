import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { accountantPackLastMonth, nextAccountantPackText } from "@/lib/accountancy/accountant-pack"
import {
  isMissingAccountancyTable,
  loadAccountantSendHistory,
  loadPackStudio,
  readAccountantSettings,
  saveAccountantSettings,
} from "@/lib/accountancy/accountant-pack-send"
import {
  type AccountantTabData,
  DEFAULT_ACCOUNTANT_SETTINGS,
  validateAccountantSettingsInput,
} from "@/lib/accountancy/accountant-settings"
import { formatAccountantMonth } from "@/lib/reporting/accountant-export"

export const dynamic = "force-dynamic"

const NOT_READY = "Accountancy isn't fully set up for your studio yet. Please contact CURRENT."

async function tabData(studioId: string, userId: string): Promise<AccountantTabData | null> {
  const [studio, user] = await Promise.all([
    loadPackStudio(studioId),
    db.user.findUnique({ where: { id: userId }, select: { email: true } }),
  ])
  if (!studio) return null
  const now = new Date()
  const lastMonth = accountantPackLastMonth(now, studio.timeZone)
  const base = {
    ownerEmail: user?.email?.trim().toLowerCase() || studio.ownerEmail,
    lastMonth,
    lastMonthLabel: formatAccountantMonth(lastMonth),
  }
  try {
    const [stored, history] = await Promise.all([readAccountantSettings(studioId), loadAccountantSendHistory(studioId)])
    const { lastSentMonth, ...settings } = stored
    return {
      ...base,
      schemaReady: true,
      settings,
      lastSentMonth,
      history,
      nextSendText: nextAccountantPackText({
        now,
        timeZone: studio.timeZone,
        sendDay: settings.sendDay,
        lastSentMonth,
        isEnabled: settings.isEnabled,
        hasEmails: settings.accountantEmails.length > 0,
      }),
    }
  } catch (error) {
    if (!isMissingAccountancyTable(error)) throw error
    return { ...base, schemaReady: false, settings: DEFAULT_ACCOUNTANT_SETTINGS, lastSentMonth: null, history: [], nextSendText: NOT_READY }
  }
}

export async function GET() {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const data = await tabData(owner.studioId, owner.userId)
    if (!data) return NextResponse.json({ error: "Studio not found" }, { status: 404, headers: ACCOUNTANCY_NO_STORE })
    return NextResponse.json(data, { headers: ACCOUNTANCY_NO_STORE })
  } catch (error) {
    console.error("Accountant settings could not be loaded:", error)
    return NextResponse.json(
      { error: "Your accountant settings could not be loaded. Please try again." },
      { status: 500, headers: ACCOUNTANCY_NO_STORE }
    )
  }
}

export async function PUT(request: Request) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = await request.json().catch(() => null)
  try {
    const { lastSentMonth: _lastSentMonth, ...current } = await readAccountantSettings(owner.studioId)
    const checked = validateAccountantSettingsInput(body, current)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
    await saveAccountantSettings(owner.studioId, checked.value)
    return NextResponse.json(await tabData(owner.studioId, owner.userId), { headers: ACCOUNTANCY_NO_STORE })
  } catch (error) {
    if (isMissingAccountancyTable(error)) {
      return NextResponse.json({ error: NOT_READY }, { status: 409, headers: ACCOUNTANCY_NO_STORE })
    }
    console.error("Accountant settings could not be saved:", error)
    return NextResponse.json(
      { error: "Your accountant settings could not be saved. Please try again." },
      { status: 500, headers: ACCOUNTANCY_NO_STORE }
    )
  }
}
