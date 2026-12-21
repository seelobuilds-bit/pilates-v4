import { AutomationTrigger } from "@prisma/client"
import { db } from "./db"

/**
 * When someone marks one of our emails as junk, our email provider (Resend) puts the address on
 * its "do not send" list, and from then on EVERY email to it is dropped: password resets, booking
 * confirmations, receipts. (Michelle Breslin, Dec 2026: three resets and months of booking emails
 * lost after one junk click on 1 Sept.)
 *
 * What we do instead: a junk click means "no more offers", so offer emails are switched off for
 * that address, and the provider's block is lifted so account emails still arrive. If an account
 * email was dropped before the block came off, it is sent again, once.
 *
 * A bounce (the address doesn't exist) is left blocked: sending again can't help.
 */

const RESEND_API = "https://api.resend.com"

/** Automations that are offers, not account emails. Their emails are never sent again here. */
export const OFFER_AUTOMATION_TRIGGERS: ReadonlySet<AutomationTrigger> = new Set<AutomationTrigger>([
  AutomationTrigger.CLIENT_INACTIVE,
  AutomationTrigger.BIRTHDAY,
  AutomationTrigger.SEGMENT_JOINED,
  AutomationTrigger.SIGNUP_NO_BOOKING,
  AutomationTrigger.CREDITS_LOW,
  AutomationTrigger.FILL_QUIET_CLASSES,
  AutomationTrigger.REVIEW_REQUEST,
  AutomationTrigger.CLASS_FOLLOWUP,
])

/** Tag put on an email we send again, so a second drop never loops. */
export const REPAIR_TAG = "repair"

export type SuppressionOrigin = "complaint" | "bounce" | string

export interface Suppression {
  id: string
  email: string
  origin: SuppressionOrigin
}

export interface StoredEmail {
  from: string
  to: string[]
  subject: string
  html: string | null
  text: string | null
  replyTo: string[] | null
}

/** Everything that talks to Resend or the database, so the rules can be tested without either. */
export interface ComplaintRepairDeps {
  findSuppression(address: string): Promise<Suppression | null>
  removeSuppression(id: string): Promise<boolean>
  switchOffOffers(address: string): Promise<number>
  /** Is this provider email an offer (a campaign, or an offer automation)? */
  isOfferEmail(emailId: string): Promise<boolean>
  loadEmail(emailId: string): Promise<StoredEmail | null>
  sendAgain(email: StoredEmail, originalEmailId: string): Promise<boolean>
}

export interface ComplaintRepairEvent {
  type: string
  emailId: string
  recipients: string[]
  tags: Record<string, string>
}

export interface ComplaintRepairResult {
  address: string
  action: "none" | "offers_off" | "unblocked" | "unblocked_and_resent" | "left_blocked_bounce"
}

export function normaliseAddress(value: string) {
  return value.trim().toLowerCase()
}

/** Decide and act on one complained/suppressed event. Other event types are ignored. */
export async function repairAfterComplaint(
  event: ComplaintRepairEvent,
  deps: ComplaintRepairDeps
): Promise<ComplaintRepairResult[]> {
  if (event.type !== "email.complained" && event.type !== "email.suppressed") return []
  const results: ComplaintRepairResult[] = []
  const addresses = Array.from(new Set(event.recipients.map(normaliseAddress).filter(Boolean)))

  for (const address of addresses) {
    if (event.type === "email.complained") {
      // The junk click itself: stop offers now; lift the block if the provider has added it already
      // (if not yet, the first dropped email below lifts it).
      await deps.switchOffOffers(address)
      const suppression = await deps.findSuppression(address)
      if (suppression && suppression.origin === "complaint") {
        await deps.removeSuppression(suppression.id)
        results.push({ address, action: "unblocked" })
      } else {
        results.push({ address, action: "offers_off" })
      }
      continue
    }

    // email.suppressed: one of our emails was dropped because the address is blocked.
    const suppression = await deps.findSuppression(address)
    if (!suppression) {
      results.push({ address, action: "none" })
      continue
    }
    if (suppression.origin !== "complaint") {
      results.push({ address, action: "left_blocked_bounce" })
      continue
    }

    await deps.switchOffOffers(address)
    const removed = await deps.removeSuppression(suppression.id)
    if (!removed) {
      results.push({ address, action: "none" })
      continue
    }

    const alreadyRepaired = event.tags[REPAIR_TAG] === "1"
    const isOffer = event.tags.kind === "campaign" || (await deps.isOfferEmail(event.emailId))
    if (alreadyRepaired || isOffer) {
      results.push({ address, action: "unblocked" })
      continue
    }

    const email = await deps.loadEmail(event.emailId)
    const sent = email ? await deps.sendAgain(email, event.emailId) : false
    results.push({ address, action: sent ? "unblocked_and_resent" : "unblocked" })
  }

  return results
}

// ---- The real Resend and database side ----

function resendKey() {
  return process.env.RESEND_API_KEY?.trim() || ""
}

async function resendFetch(path: string, init?: RequestInit) {
  const key = resendKey()
  if (!key) return null
  return fetch(`${RESEND_API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init?.headers || {}) },
  })
}

function asList(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string")
  if (typeof value === "string" && value) return [value]
  return null
}

export const resendComplaintRepairDeps: ComplaintRepairDeps = {
  async findSuppression(address) {
    let after: string | null = null
    // The list is small (tens of addresses); stop after 50 pages in any case.
    for (let page = 0; page < 50; page += 1) {
      const response = await resendFetch(`/suppressions?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`)
      if (!response?.ok) return null
      const body = (await response.json()) as { data?: Array<{ id: string; email: string; origin: string }>; has_more?: boolean }
      const rows = body.data || []
      const match = rows.find((row) => normaliseAddress(row.email) === address)
      if (match) return { id: match.id, email: match.email, origin: match.origin }
      if (!body.has_more || rows.length === 0) return null
      after = rows[rows.length - 1].id
    }
    return null
  },

  async removeSuppression(id) {
    const response = await resendFetch(`/suppressions/${encodeURIComponent(id)}`, { method: "DELETE" })
    return Boolean(response?.ok)
  },

  async switchOffOffers(address) {
    const result = await db.client.updateMany({
      where: { email: { equals: address, mode: "insensitive" }, marketingEmailOptIn: true },
      data: {
        marketingEmailOptIn: false,
        marketingConsentSource: "EMAIL_COMPLAINT",
        marketingConsentUpdatedAt: new Date(),
      },
    })
    return result.count
  },

  async isOfferEmail(emailId) {
    const delivery = await db.campaignDelivery.findUnique({ where: { providerMessageId: emailId }, select: { id: true } })
    if (delivery) return true
    const message = await db.message.findFirst({
      where: { externalId: emailId, channel: "EMAIL", direction: "OUTBOUND" },
      select: { campaignId: true, automation: { select: { trigger: true } } },
    })
    if (!message) return false
    if (message.campaignId) return true
    return Boolean(message.automation && OFFER_AUTOMATION_TRIGGERS.has(message.automation.trigger))
  },

  async loadEmail(emailId) {
    const response = await resendFetch(`/emails/${encodeURIComponent(emailId)}`)
    if (!response?.ok) return null
    const body = (await response.json()) as Record<string, unknown>
    const from = typeof body.from === "string" ? body.from : null
    const to = asList(body.to)
    const subject = typeof body.subject === "string" ? body.subject : null
    const html = typeof body.html === "string" ? body.html : null
    const text = typeof body.text === "string" ? body.text : null
    if (!from || !to?.length || !subject || (!html && !text)) return null
    return { from, to, subject, html, text, replyTo: asList(body.reply_to) }
  },

  async sendAgain(email, originalEmailId) {
    const response = await resendFetch("/emails", {
      method: "POST",
      headers: { "Idempotency-Key": `complaint-repair-${originalEmailId}` },
      body: JSON.stringify({
        from: email.from,
        to: email.to,
        subject: email.subject,
        ...(email.html ? { html: email.html } : {}),
        ...(email.text ? { text: email.text } : {}),
        ...(email.replyTo?.length ? { reply_to: email.replyTo } : {}),
        tags: [{ name: REPAIR_TAG, value: "1" }],
      }),
    })
    return Boolean(response?.ok)
  },
}

/** Called after a Resend event is stored. Never throws: a failed repair is logged and left. */
export async function repairEmailComplaintBlock(event: ComplaintRepairEvent) {
  if (event.type !== "email.complained" && event.type !== "email.suppressed") return []
  if (!resendKey()) return []
  try {
    const results = await repairAfterComplaint(event, resendComplaintRepairDeps)
    for (const result of results) {
      if (result.action !== "none") console.info(`[email] junk-mark block: ${result.action}`)
    }
    return results
  } catch (error) {
    console.warn(`[email] junk-mark block repair failed: ${error instanceof Error ? error.message : "unknown"}`)
    return []
  }
}
