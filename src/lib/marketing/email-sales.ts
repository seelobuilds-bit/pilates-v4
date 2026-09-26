// "Sales after this email": who bought what, and its value after refunds,
// within N days of opening or clicking a campaign or automation email.
//
// Counting rules (shown to studios in one sentence on the page):
// - a purchase counts when it happens within the window after the customer
//   first opened or clicked that email;
// - refunds are taken off, and fully refunded purchases drop out;
// - if two emails could claim the same purchase, the most recently opened or
//   clicked one gets it, so a purchase is never counted twice;
// - only purchases the customer chose to make count, decided by the same
//   classifier as customer groups (classifyCustomerPurchase): booking offers,
//   staff membership links that start a membership, and gift vouchers bought.
//   Automatic renewals, online-course payments, debt-only collection links,
//   gifts received and credits added by staff are not sales.
//
// The summary is pure; the loader imports the database lazily so the ts-node
// logic test can load this file without one (same as campaign-conversions.ts).

import { Prisma } from "@prisma/client"
import { standalonePaymentRevenue } from "../reporting/standalone-payments"
import { classifyCustomerPurchase, type CustomerPurchaseKind } from "../segment-purchases"
import { DEFAULT_EMAIL_SALES_WINDOW_DAYS } from "./email-sales-window"

export {
  DEFAULT_EMAIL_SALES_WINDOW_DAYS,
  EMAIL_SALES_MAX_WINDOW_DAYS,
  EMAIL_SALES_WINDOW_CHOICES,
  resolveEmailSalesWindowDays,
} from "./email-sales-window"

const DAY_MS = 24 * 60 * 60 * 1000
const CLIENT_ID_CHUNK_SIZE = 5000

export type EmailEngagement = {
  /** "campaign:<id>" or "automation:<id>". */
  emailKey: string
  clientId: string
  /** First open or click of this copy of the email. */
  engagedAt: Date
  clickedAt: Date | null
}

export type EmailSalePurchase = {
  id: string
  clientId: string
  at: Date
  label: string
  currency: string
  /** Major units, after refunds. */
  value: number
}

export type EmailSaleRow = {
  purchaseId: string
  clientId: string
  clientName: string
  label: string
  currency: string
  value: number
  at: string
  engagement: "clicked" | "opened"
}

export type EmailSalesSummary = {
  windowDays: number
  engagedPeople: number
  buyers: number
  purchaseCount: number
  totals: Array<{ currency: string; value: number }>
  rows: EmailSaleRow[]
}

export function emailSalesKey(kind: "campaign" | "automation", id: string) {
  return `${kind}:${id}`
}

/** Which email (if any) each purchase is credited to: the most recent qualifying open or click. */
export function attributeEmailSales(input: {
  engagements: readonly EmailEngagement[]
  purchases: readonly EmailSalePurchase[]
  windowDays: number
}) {
  const windowMs = Math.max(1, input.windowDays) * DAY_MS
  const byClient = new Map<string, EmailEngagement[]>()
  for (const engagement of input.engagements) {
    const list = byClient.get(engagement.clientId) || []
    list.push(engagement)
    byClient.set(engagement.clientId, list)
  }

  const credited = new Map<string, EmailEngagement>()
  for (const purchase of input.purchases) {
    if (!(purchase.value > 0)) continue
    const at = purchase.at.getTime()
    let best: EmailEngagement | null = null
    for (const engagement of byClient.get(purchase.clientId) || []) {
      const engagedAt = engagement.engagedAt.getTime()
      if (engagedAt > at || at >= engagedAt + windowMs) continue
      if (
        !best ||
        engagedAt > best.engagedAt.getTime() ||
        // Same moment: settle on a fixed order so the answer never changes between loads.
        (engagedAt === best.engagedAt.getTime() && engagement.emailKey < best.emailKey)
      ) {
        best = engagement
      }
    }
    if (best) credited.set(purchase.id, best)
  }
  return credited
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100
}

export function summarizeEmailSales(input: {
  emailKey: string
  engagements: readonly EmailEngagement[]
  purchases: readonly EmailSalePurchase[]
  windowDays: number
  clientNames?: ReadonlyMap<string, string>
}): EmailSalesSummary {
  const credited = attributeEmailSales(input)
  const engagedPeople = new Set(
    input.engagements.filter((engagement) => engagement.emailKey === input.emailKey).map((engagement) => engagement.clientId)
  ).size

  const rows: EmailSaleRow[] = []
  const totals = new Map<string, number>()
  for (const purchase of input.purchases) {
    const engagement = credited.get(purchase.id)
    if (!engagement || engagement.emailKey !== input.emailKey) continue
    const currency = purchase.currency.toUpperCase()
    rows.push({
      purchaseId: purchase.id,
      clientId: purchase.clientId,
      clientName: input.clientNames?.get(purchase.clientId) || "Customer",
      label: purchase.label,
      currency,
      value: roundMoney(purchase.value),
      at: purchase.at.toISOString(),
      engagement:
        engagement.clickedAt && engagement.clickedAt.getTime() <= purchase.at.getTime() ? "clicked" : "opened",
    })
    totals.set(currency, (totals.get(currency) || 0) + purchase.value)
  }
  rows.sort((left, right) => left.at.localeCompare(right.at))

  return {
    windowDays: input.windowDays,
    engagedPeople,
    buyers: new Set(rows.map((row) => row.clientId)).size,
    purchaseCount: rows.length,
    totals: [...totals.entries()]
      .map(([currency, value]) => ({ currency, value: roundMoney(value) }))
      .sort((left, right) => left.currency.localeCompare(right.currency)),
    rows,
  }
}

const KIND_LABELS: Record<CustomerPurchaseKind, string> = {
  intro: "Intro offer",
  pack: "Class pack",
  membership: "Membership",
  single: "Single class",
  gift: "Gift voucher",
}

/** What the customer bought, in words, from the payment's own description or its plan. */
export function describeEmailSalePurchase(payment: {
  description: string | null
  kind: CustomerPurchaseKind
  plan?: { offerLabel?: unknown } | null
}) {
  const offerLabel = typeof payment.plan?.offerLabel === "string" ? payment.plan.offerLabel.trim() : ""
  return payment.description?.trim() || offerLabel || KIND_LABELS[payment.kind]
}

type EmailSalePlan = {
  bookingType?: unknown
  kind?: unknown
  purchaseKind?: unknown
  action?: unknown
  offerLabel?: unknown
  membershipAmountMinor?: unknown
  totalAmountMinor?: unknown
}

const text = (value: unknown) => (typeof value === "string" ? value : null)

/**
 * The part of a payment that is the purchase. A staff link that collects old
 * unpaid fees and restarts a membership only counts its membership part.
 */
export function emailSaleValue(netValue: number, plan: EmailSalePlan | null) {
  if (plan?.kind === "membership_arrangement" && plan.action === "COLLECT_HISTORIC_AND_RESTART") {
    const membership = Number(plan.membershipAmountMinor)
    const total = Number(plan.totalAmountMinor)
    if (Number.isFinite(membership) && Number.isFinite(total) && total > 0 && membership >= 0 && membership <= total) {
      return (netValue * membership) / total
    }
  }
  return netValue
}

function chunk<T>(values: readonly T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size))
  return chunks
}

function firstEngagement(openedAt: Date | null, clickedAt: Date | null) {
  if (openedAt && clickedAt) return openedAt.getTime() <= clickedAt.getTime() ? openedAt : clickedAt
  return openedAt || clickedAt
}

function engagedBetween(start: Date, end: Date) {
  return {
    OR: [{ openedAt: { gte: start, lt: end } }, { openedAt: null, clickedAt: { gte: start, lt: end } }],
  }
}

export async function loadEmailSales(input: {
  studioId: string
  kind: "campaign" | "automation"
  id: string
  windowDays: number
}): Promise<EmailSalesSummary> {
  const { db } = await import("@/lib/db")
  const windowDays = Math.max(1, Math.round(input.windowDays || DEFAULT_EMAIL_SALES_WINDOW_DAYS))
  const emailKey = emailSalesKey(input.kind, input.id)
  const empty: EmailSalesSummary = { windowDays, engagedPeople: 0, buyers: 0, purchaseCount: 0, totals: [], rows: [] }

  const targetRows =
    input.kind === "campaign"
      ? await db.campaignDelivery.findMany({
          where: { studioId: input.studioId, campaignId: input.id, OR: [{ openedAt: { not: null } }, { clickedAt: { not: null } }] },
          select: { clientId: true, openedAt: true, clickedAt: true },
        })
      : await db.message.findMany({
          where: {
            studioId: input.studioId,
            automationId: input.id,
            channel: "EMAIL",
            direction: "OUTBOUND",
            clientId: { not: null },
            OR: [{ openedAt: { not: null } }, { clickedAt: { not: null } }],
          },
          select: { clientId: true, openedAt: true, clickedAt: true },
        })

  const target: EmailEngagement[] = []
  for (const row of targetRows) {
    const engagedAt = firstEngagement(row.openedAt, row.clickedAt)
    if (!row.clientId || !engagedAt) continue
    target.push({ emailKey, clientId: row.clientId, engagedAt, clickedAt: row.clickedAt })
  }
  if (target.length === 0) return empty

  const clientIds = [...new Set(target.map((engagement) => engagement.clientId))]
  let earliest = Number.POSITIVE_INFINITY
  let latest = Number.NEGATIVE_INFINITY
  for (const engagement of target) {
    earliest = Math.min(earliest, engagement.engagedAt.getTime())
    latest = Math.max(latest, engagement.engagedAt.getTime())
  }
  const purchaseStart = new Date(earliest)
  const purchaseEnd = new Date(latest + windowDays * DAY_MS)
  // Another email can only win a purchase if it was opened within the window before it.
  const rivalStart = new Date(earliest - windowDays * DAY_MS)

  const purchases: EmailSalePurchase[] = []
  const rivals: EmailEngagement[] = []
  for (const ids of chunk(clientIds, CLIENT_ID_CHUNK_SIZE)) {
    const [payments, deliveries, messages] = await Promise.all([
      db.payment.findMany({
        where: {
          studioId: input.studioId,
          clientId: { in: ids },
          status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
          // A purchase plan marks a purchase the customer made; renewals have none. Gifts bought count too.
          AND: [
            { OR: [{ bookingSettlementPlan: { not: Prisma.DbNull } }, { origin: "GIFT" }] },
            {
              OR: [
                { settledAt: { gte: purchaseStart, lt: purchaseEnd } },
                { settledAt: null, createdAt: { gte: purchaseStart, lt: purchaseEnd } },
              ],
            },
          ],
        },
        select: {
          id: true,
          clientId: true,
          amount: true,
          currency: true,
          status: true,
          refundedAmount: true,
          description: true,
          origin: true,
          createdAt: true,
          settledAt: true,
          bookingSettlementPlan: true,
          refunds: { select: { amountMinor: true, status: true } },
        },
      }),
      db.campaignDelivery.findMany({
        where: { studioId: input.studioId, clientId: { in: ids }, ...engagedBetween(rivalStart, purchaseEnd) },
        select: { campaignId: true, clientId: true, openedAt: true, clickedAt: true },
      }),
      db.message.findMany({
        where: {
          studioId: input.studioId,
          clientId: { in: ids },
          automationId: { not: null },
          channel: "EMAIL",
          direction: "OUTBOUND",
          ...engagedBetween(rivalStart, purchaseEnd),
        },
        select: { automationId: true, clientId: true, openedAt: true, clickedAt: true },
      }),
    ])

    for (const payment of payments) {
      const plan =
        payment.bookingSettlementPlan && typeof payment.bookingSettlementPlan === "object" && !Array.isArray(payment.bookingSettlementPlan)
          ? (payment.bookingSettlementPlan as EmailSalePlan)
          : null
      const kind = classifyCustomerPurchase({
        status: payment.status,
        origin: payment.origin,
        bookingType: text(plan?.bookingType),
        kind: text(plan?.kind),
        purchaseKind: text(plan?.purchaseKind),
        action: text(plan?.action),
      })
      if (!kind) continue
      purchases.push({
        id: payment.id,
        clientId: payment.clientId,
        at: payment.settledAt || payment.createdAt,
        label: describeEmailSalePurchase({ description: payment.description, kind, plan }),
        currency: payment.currency,
        value: emailSaleValue(standalonePaymentRevenue(
          {
            id: payment.id,
            amount: payment.amount,
            currency: payment.currency,
            status: payment.status,
            refundedAmount: payment.refundedAmount,
            refunds: payment.refunds,
            description: payment.description,
            createdAt: payment.createdAt,
            settledAt: payment.settledAt,
          },
          "net"
        ), plan),
      })
    }
    for (const delivery of deliveries) {
      const engagedAt = firstEngagement(delivery.openedAt, delivery.clickedAt)
      if (!engagedAt) continue
      const key = emailSalesKey("campaign", delivery.campaignId)
      if (key === emailKey) continue
      rivals.push({ emailKey: key, clientId: delivery.clientId, engagedAt, clickedAt: delivery.clickedAt })
    }
    for (const message of messages) {
      const engagedAt = firstEngagement(message.openedAt, message.clickedAt)
      if (!engagedAt || !message.clientId || !message.automationId) continue
      const key = emailSalesKey("automation", message.automationId)
      if (key === emailKey) continue
      rivals.push({ emailKey: key, clientId: message.clientId, engagedAt, clickedAt: message.clickedAt })
    }
  }

  const buyerIds = [...new Set(purchases.map((purchase) => purchase.clientId))]
  const clients = buyerIds.length
    ? await db.client.findMany({
        where: { studioId: input.studioId, id: { in: buyerIds } },
        select: { id: true, firstName: true, lastName: true },
      })
    : []
  const clientNames = new Map(clients.map((client) => [client.id, `${client.firstName} ${client.lastName}`.trim()]))

  return summarizeEmailSales({ emailKey, engagements: [...target, ...rivals], purchases, windowDays, clientNames })
}
