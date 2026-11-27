import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { sendStudioEmailToClient } from "@/lib/email"
import {
  emailButton,
  emailHeading,
  emailMuted,
  emailParagraph,
  ensureBrandedEmailHtml,
  resolveEmailTheme,
} from "@/lib/email-layout"
import { loadStudioEmailBranding } from "@/lib/studio-email-branding"
import { getAppBaseUrl } from "@/lib/studio-links"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { recurringBillingRunLeaseReadiness } from "@/lib/payments/recurring-billing-run-lease"
import {
  createMembershipArrangement,
  loadStudioMembershipCatalogue,
  POTENTIALLY_LIVE_MEMBERSHIP_PLAN_STATUSES,
  type MembershipCatalogueItem,
} from "@/lib/payments/membership-arrangement"

// Riverflow (27 Nov 2026): memberships bought on the emergency backup Stripe
// account could only be paid once, so each one simply ran out. Once a studio has
// moved to its permanent processor, the member gets one plain email when their
// membership is due, with a link to add their card. Paying through the link
// continues the membership from its due date and it renews by itself from then
// on. One reminder follows three days later if nothing has happened.
//
// The link is the studio's ordinary membership link (MembershipArrangement), so
// staff see it, its status and its payment on the member's page, and the email
// is kept in the member's conversation like any studio email.

export const BACKUP_MEMBERSHIP_CARD_INVITE_FEATURE_KEY =
  "memberships.cardInviteWhenBackupMembershipEnds" as const

const RUN_LOCK_KEY = "current:backup-membership-card-invites:v1"
const REMINDER_AFTER_MS = 3 * 24 * 60 * 60 * 1000
const MAX_INVITES_PER_PLAN = 2
// Plans that ended more than this long ago are left to the studio.
const LOOKBACK_MS = 10 * 24 * 60 * 60 * 1000
// Emails only go out in the studio's daytime.
const SEND_FROM_HOUR = 9
const SEND_UNTIL_HOUR = 21

type Summary = {
  studios: number
  invited: number
  reminded: number
  skipped: Array<{ planId: string; reason: string }>
  failed: Array<{ planId: string; error: string }>
  lockHeld: boolean
}

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ""
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) }
}

function formatMoney(amountMinor: number, currency: string) {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amountMinor / 100)
}

function formatLongDate(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-IE", { timeZone, day: "numeric", month: "long" }).format(date)
}

function sameText(a: string | null | undefined, b: string | null | undefined) {
  return (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase()
}

/**
 * The studio's current membership that the ended one was bought as: same
 * location, class type and number of classes. The ended plan's own offer id is
 * used when it was recorded. Anything but exactly one match is left to staff.
 */
export function matchBackupPlanToCatalogue(
  plan: {
    locationId: string | null
    classTypeName: string | null
    creditsPerInterval: number | null
    billingInterval: string | null
    billingIntervalCount: number | null
    title: string
    metadata: Prisma.JsonValue
  },
  items: readonly MembershipCatalogueItem[]
) {
  const metadata =
    plan.metadata && typeof plan.metadata === "object" && !Array.isArray(plan.metadata)
      ? (plan.metadata as Record<string, unknown>)
      : {}
  const offerId = typeof metadata.offerId === "string" ? metadata.offerId.trim() : ""
  const matches = items.filter(
    (item) =>
      (!plan.locationId || item.locationId === plan.locationId) &&
      sameText(item.classTypeName, plan.classTypeName) &&
      item.creditsPerInterval === plan.creditsPerInterval &&
      item.billingInterval === plan.billingInterval &&
      item.billingIntervalCount === (plan.billingIntervalCount || 1) &&
      (offerId ? item.offerId === offerId : sameText(item.offerLabel, plan.title))
  )
  return matches.length === 1 ? matches[0] : null
}

function perInterval(intervalLabel: string) {
  return /^\d/.test(intervalLabel) ? `every ${intervalLabel}` : `a ${intervalLabel}`
}

function eachInterval(intervalLabel: string) {
  return /^\d/.test(intervalLabel) ? `every ${intervalLabel}` : `each ${intervalLabel}`
}

export function membershipIntervalLabel(billingInterval: string, count: number) {
  return count > 1 ? `${count} ${billingInterval}s` : billingInterval
}

export function buildBackupMembershipCardInviteEmail(input: {
  firstName: string
  studioName: string
  membershipName: string
  priceLabel: string
  // "month", "week", "2 months" …
  intervalLabel: string
  dueDateLabel: string
  url: string
  reminder: boolean
  branding: Parameters<typeof resolveEmailTheme>[0]
}) {
  const theme = resolveEmailTheme(input.branding)
  const subject = input.reminder
    ? `Reminder: add your card to keep your ${input.studioName} membership`
    : `Your ${input.studioName} membership is due: please add your card`
  const opening = input.reminder
    ? `Your ${input.membershipName} (${input.priceLabel} ${perInterval(input.intervalLabel)}) was due on ${input.dueDateLabel}, and we still need your card.`
    : `Your ${input.membershipName} (${input.priceLabel} ${perInterval(input.intervalLabel)}) is due today.`
  const text = [
    `Hi ${input.firstName},`,
    "",
    opening,
    "",
    "We need you to add your card once so your membership can carry on. It only takes a minute.",
    "",
    `Add my card: ${input.url}`,
    "",
    `Your membership continues from ${input.dueDateLabel}, and after this it renews automatically ${eachInterval(input.intervalLabel)}. You can cancel any time from your account.`,
    "",
    input.studioName,
  ].join("\n")
  const html = ensureBrandedEmailHtml(
    [
      emailHeading(input.reminder ? "Your membership is waiting for your card" : "Your membership is due", theme),
      emailParagraph(`Hi ${input.firstName},`, theme),
      emailParagraph(opening, theme),
      emailParagraph("We need you to add your card once so your membership can carry on. It only takes a minute.", theme),
      emailButton("Add my card", input.url, theme),
      emailMuted(
        `Your membership continues from ${input.dueDateLabel}, and after this it renews automatically ${eachInterval(input.intervalLabel)}. You can cancel any time from your account.`,
        theme
      ),
      emailParagraph(input.studioName, theme),
    ].join(""),
    input.branding,
    { title: subject }
  )
  return { subject, text, html }
}

async function withRunLock<T>(run: () => Promise<T>) {
  // The lock holds one database connection open while the work uses others; a
  // pool of one would wait on itself, so the job does not run there at all.
  if (!recurringBillingRunLeaseReadiness().ready) return { acquired: false as const }
  return db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<Array<{ acquired: boolean }>>(
        Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${RUN_LOCK_KEY}, 0)) AS "acquired"`
      )
      if (rows[0]?.acquired !== true) return { acquired: false as const }
      return { acquired: true as const, value: await run() }
    },
    { maxWait: 2_000, timeout: 5 * 60 * 1000 }
  )
}

export async function processBackupMembershipCardInvites(
  input: { now?: Date; limit?: number } = {}
): Promise<Summary> {
  const now = input.now || new Date()
  const limit = Math.max(1, Math.min(50, input.limit ?? 20))
  const summary: Summary = { studios: 0, invited: 0, reminded: 0, skipped: [], failed: [], lockHeld: false }

  const locked = await withRunLock(async () => {
    const switches = await db.studioFeatureSetting.findMany({
      where: { key: BACKUP_MEMBERSHIP_CARD_INVITE_FEATURE_KEY },
      select: { studioId: true, value: true, updatedAt: true },
    })
    let budget = limit
    for (const setting of switches) {
      if (budget <= 0) break
      if (setting.value !== true) continue
      if (!(await isStudioFeatureOn(setting.studioId, BACKUP_MEMBERSHIP_CARD_INVITE_FEATURE_KEY))) continue
      const studio = await db.studio.findUnique({
        where: { id: setting.studioId },
        select: { id: true, name: true, timezone: true, ownerId: true, backupStripeEnabled: true },
      })
      // Only once the studio has left the backup account: while backup is on
      // there is nowhere to keep the card.
      if (!studio || studio.backupStripeEnabled || !studio.ownerId) continue
      const timeZone = studio.timezone || "Europe/Dublin"
      const local = localParts(now, timeZone)
      if (local.hour < SEND_FROM_HOUR || local.hour >= SEND_UNTIL_HOUR) continue
      summary.studios += 1

      // Memberships that ended after the switch was turned on, never older ones.
      const earliestEnd = new Date(Math.max(setting.updatedAt.getTime(), now.getTime() - LOOKBACK_MS))
      const plans = await db.clientBookingPlan.findMany({
        where: {
          studioId: studio.id,
          kind: "MEMBERSHIP",
          stripeProcessor: "BACKUP",
          // Wait until the plan has been closed: a membership link records the
          // plan exactly as it was, so it must not change after the link is made.
          status: "expired",
          currentIntervalEnd: { gte: earliestEnd, lte: now },
          client: { isActive: true, email: { not: "" } },
        },
        select: {
          id: true,
          title: true,
          locationId: true,
          classTypeName: true,
          creditsPerInterval: true,
          billingInterval: true,
          billingIntervalCount: true,
          currentIntervalEnd: true,
          metadata: true,
          clientId: true,
          client: { select: { firstName: true, lastName: true, email: true } },
        },
        orderBy: { currentIntervalEnd: "asc" },
        take: 200,
      })
      if (!plans.length) continue
      const catalogue = await loadStudioMembershipCatalogue(studio.id)
      const branding = await loadStudioEmailBranding(studio.id)

      for (const plan of plans) {
        if (budget <= 0) break
        const dueAt = plan.currentIntervalEnd!
        const arrangements = await db.membershipArrangement.findMany({
          where: { existingPlanId: plan.id },
          select: { id: true, status: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        })
        if (arrangements.some((a) => a.status === "COMPLETED" || a.status === "PROCESSING" || a.status === "MANUAL_REVIEW")) continue
        // Every link for this plan was emailed (a link whose email failed is
        // removed again below), so the count is the number of emails sent.
        if (arrangements.length >= MAX_INVITES_PER_PLAN) continue
        const reminder = arrangements.length === 1
        if (reminder && now.getTime() - arrangements[0].createdAt.getTime() < REMINDER_AFTER_MS) continue

        // A member who has already bought or been given another membership is left alone.
        const otherMembership = await db.clientBookingPlan.count({
          where: {
            clientId: plan.clientId,
            kind: "MEMBERSHIP",
            id: { not: plan.id },
            OR: [
              { status: { in: [...POTENTIALLY_LIVE_MEMBERSHIP_PLAN_STATUSES] } },
              { status: "ending", currentIntervalEnd: { gt: now } },
            ],
          },
        })
        if (otherMembership > 0) {
          summary.skipped.push({ planId: plan.id, reason: "member already has another membership" })
          continue
        }
        const offer = matchBackupPlanToCatalogue(plan, catalogue.items)
        if (!offer) {
          summary.skipped.push({ planId: plan.id, reason: "no single matching membership in the studio's current offers" })
          continue
        }
        const email = plan.client.email?.trim()
        if (!email) continue

        budget -= 1
        let arrangementId: string | null = null
        try {
          const created = await createMembershipArrangement({
            studioId: studio.id,
            clientId: plan.clientId,
            createdByUserId: studio.ownerId,
            catalogueKey: offer.key,
            action: "RESTART_MEMBERSHIP",
            creditMode: "GRANT_ON_PAYMENT",
            historicAmountMinor: 0,
            historicReason: null,
            startsOn: localParts(dueAt, timeZone).date,
            backdatedPeriodConfirmed: true,
            existingPlanId: plan.id,
            oldBillingConfirmedStopped: true,
            baseUrl: getAppBaseUrl(),
          })
          arrangementId = created.arrangement.id
          const message = buildBackupMembershipCardInviteEmail({
            firstName: plan.client.firstName || "there",
            studioName: studio.name,
            membershipName: offer.offerLabel,
            priceLabel: formatMoney(offer.amountMinor, offer.currency),
            intervalLabel: membershipIntervalLabel(offer.billingInterval, offer.billingIntervalCount),
            dueDateLabel: formatLongDate(dueAt, timeZone),
            url: created.publicUrl,
            reminder,
            branding,
          })
          const sent = await sendStudioEmailToClient({
            studioId: studio.id,
            clientId: plan.clientId,
            clientEmail: email,
            clientName: [plan.client.firstName, plan.client.lastName].filter(Boolean).join(" ") || undefined,
            subject: message.subject,
            body: message.text,
            htmlBody: message.html,
          })
          if (!sent.success) throw new Error(sent.error || "Email could not be sent")
          if (reminder) summary.reminded += 1
          else summary.invited += 1
        } catch (error) {
          // A link nobody was told about is removed (it was never opened or
          // paid), so the next run tries again with a fresh one.
          if (arrangementId) {
            await db.membershipArrangement.deleteMany({
              where: { id: arrangementId, status: "READY", paymentId: null },
            }).catch(() => undefined)
          }
          summary.failed.push({ planId: plan.id, error: error instanceof Error ? error.message : String(error) })
        }
      }
    }
  })
  summary.lockHeld = !locked.acquired
  return summary
}
