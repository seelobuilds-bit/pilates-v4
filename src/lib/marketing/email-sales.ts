// "Sales after this email": who bought what, and its value after refunds, from a
// campaign or automation email (the rule in email-attribution.ts).
//
// Counting rules (shown to studios in one sentence on the page):
// - a purchase counts when the customer used that email's offer or code, or
//   bought within the window after clicking a link in it (opt-out clicks and
//   email scanners are not clicks; opening is not enough);
// - refunds are taken off, and fully refunded purchases drop out;
// - if two emails could claim the same purchase by a click, the most recently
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
import { loadEmailOfferUses, loadRealEmailClicks, type EmailCopy } from "./email-attribution"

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
  /** A click on a link in this email. */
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
  /** Used the email's offer or code, or bought after clicking it. */
  engagement: "clicked" | "offer"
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

/** Which email (if any) each purchase is credited to: the most recent qualifying click. */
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
  /** Purchases made with this email's own offer or code: always this email's, whatever the window. */
  offerPurchaseIds?: ReadonlySet<string>
  /** Purchases made with another email's offer or code: that email's, never this one's. */
  otherOfferPurchaseIds?: ReadonlySet<string>
}): EmailSalesSummary {
  const offerPurchaseIds = input.offerPurchaseIds || new Set<string>()
  const otherOfferPurchaseIds = input.otherOfferPurchaseIds || new Set<string>()
  const credited = attributeEmailSales({
    ...input,
    purchases: input.purchases.filter((purchase) => !offerPurchaseIds.has(purchase.id) && !otherOfferPurchaseIds.has(purchase.id)),
  })
  const engagedPeople = new Set(
    input.engagements.filter((engagement) => engagement.emailKey === input.emailKey).map((engagement) => engagement.clientId)
  ).size

  const rows: EmailSaleRow[] = []
  const totals = new Map<string, number>()
  for (const purchase of input.purchases) {
    const viaOffer = offerPurchaseIds.has(purchase.id) && purchase.value > 0
    const engagement = credited.get(purchase.id)
    if (!viaOffer && (!engagement || engagement.emailKey !== input.emailKey)) continue
    const currency = purchase.currency.toUpperCase()
    rows.push({
      purchaseId: purchase.id,
      clientId: purchase.clientId,
      clientName: input.clientNames?.get(purchase.clientId) || "Customer",
      label: purchase.label,
      currency,
      value: roundMoney(purchase.value),
      at: purchase.at.toISOString(),
      engagement: viaOffer ? "offer" : "clicked",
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

const PAYMENT_SELECT = {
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
} satisfies Prisma.PaymentSelect

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>

/** Purchases the customer chose to make: by these people in a time range, or these payments. */
async function loadPurchaseRows(
  db: typeof import("@/lib/db").db,
  studioId: string,
  scope: { clientIds: string[]; start: Date; end: Date } | { paymentIds: string[] }
) {
  return db.payment.findMany({
    where: {
      studioId,
      status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
      // A purchase plan marks a purchase the customer made; renewals have none. Gifts bought count too.
      AND: [
        { OR: [{ bookingSettlementPlan: { not: Prisma.DbNull } }, { origin: "GIFT" }] },
        "paymentIds" in scope
          ? { id: { in: scope.paymentIds } }
          : {
              clientId: { in: scope.clientIds },
              OR: [
                { settledAt: { gte: scope.start, lt: scope.end } },
                { settledAt: null, createdAt: { gte: scope.start, lt: scope.end } },
              ],
            },
      ],
    },
    select: PAYMENT_SELECT,
  })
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
  const now = new Date()

  const sentRows =
    input.kind === "campaign"
      ? await db.campaignDelivery.findMany({
          where: { studioId: input.studioId, campaignId: input.id, sentAt: { not: null } },
          select: { clientId: true, sentAt: true },
        })
      : await db.message.findMany({
          where: { studioId: input.studioId, automationId: input.id, channel: "EMAIL", direction: "OUTBOUND", clientId: { not: null } },
          select: { clientId: true, createdAt: true },
        })
  const copies: EmailCopy[] = []
  for (const row of sentRows) {
    const sentAt = "sentAt" in row ? row.sentAt : row.createdAt
    if (row.clientId && sentAt) copies.push({ emailKey, clientId: row.clientId, sentAt })
  }
  if (copies.length === 0) return empty
  const earliestSent = new Date(Math.min(...copies.map((copy) => copy.sentAt.getTime())))

  const [clicks, offerUses] = await Promise.all([
    loadRealEmailClicks({ studioId: input.studioId, emailKeys: [emailKey], from: earliestSent, until: now }),
    loadEmailOfferUses({ studioId: input.studioId, copies, until: now }),
  ])
  const target: EmailEngagement[] = clicks.map((click) => ({
    emailKey,
    clientId: click.clientId,
    engagedAt: click.clickedAt,
    clickedAt: click.clickedAt,
  }))
  const offerPaymentIds = [...new Set(offerUses.map((use) => use.paymentId).filter((id): id is string => Boolean(id)))]
  if (target.length === 0 && offerPaymentIds.length === 0) return empty

  const clickerIds = [...new Set(target.map((engagement) => engagement.clientId))]
  let earliest = Number.POSITIVE_INFINITY
  let latest = Number.NEGATIVE_INFINITY
  for (const engagement of target) {
    earliest = Math.min(earliest, engagement.engagedAt.getTime())
    latest = Math.max(latest, engagement.engagedAt.getTime())
  }
  const purchaseStart = new Date(Number.isFinite(earliest) ? earliest : 0)
  const purchaseEnd = new Date(Number.isFinite(latest) ? latest + windowDays * DAY_MS : 0)
  // Another email can only win a purchase if it was clicked within the window before it.
  const rivalStart = new Date(purchaseStart.getTime() - windowDays * DAY_MS)

  const purchaseRows: PaymentRow[] = []
  for (const ids of chunk(clickerIds, CLIENT_ID_CHUNK_SIZE)) purchaseRows.push(...(await loadPurchaseRows(db, input.studioId, { clientIds: ids, start: purchaseStart, end: purchaseEnd })))
  if (offerPaymentIds.length) purchaseRows.push(...(await loadPurchaseRows(db, input.studioId, { paymentIds: offerPaymentIds })))

  const purchases: EmailSalePurchase[] = []
  const seen = new Set<string>()
  for (const payment of purchaseRows) {
    if (seen.has(payment.id)) continue
    seen.add(payment.id)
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

  const rivalClicks = clickerIds.length
    ? (await loadRealEmailClicks({ studioId: input.studioId, clientIds: clickerIds, from: rivalStart, until: purchaseEnd })).filter(
        (click) => click.emailKey !== emailKey
      )
    : []
  // A purchase made with another email's offer or code belongs to that email.
  const otherOfferUses = rivalClicks.length
    ? await loadEmailOfferUses({
        studioId: input.studioId,
        copies: rivalClicks.map((click) => ({ emailKey: click.emailKey, clientId: click.clientId, sentAt: new Date(0) })),
        until: now,
      })
    : []
  const otherOfferPaymentIds = new Set(
    otherOfferUses.map((use) => use.paymentId).filter((id): id is string => Boolean(id) && !offerPaymentIds.includes(id as string))
  )
  const rivals: EmailEngagement[] = rivalClicks.map((click) => ({
    emailKey: click.emailKey,
    clientId: click.clientId,
    engagedAt: click.clickedAt,
    clickedAt: click.clickedAt,
  }))

  const buyerIds = [...new Set(purchases.map((purchase) => purchase.clientId))]
  const clients = buyerIds.length
    ? await db.client.findMany({
        where: { studioId: input.studioId, id: { in: buyerIds } },
        select: { id: true, firstName: true, lastName: true },
      })
    : []
  const clientNames = new Map(clients.map((client) => [client.id, `${client.firstName} ${client.lastName}`.trim()]))

  return summarizeEmailSales({
    emailKey,
    engagements: [...target, ...rivals],
    purchases,
    windowDays,
    clientNames,
    offerPurchaseIds: new Set(offerPaymentIds),
    otherOfferPurchaseIds: otherOfferPaymentIds,
  })
}
