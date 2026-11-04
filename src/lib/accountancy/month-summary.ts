import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { db } from "@/lib/db"
import { getStudioFeatures } from "@/lib/studio-features/store"
import { getDatePartsInTimeZone, resolveStudioTimeZone } from "@/lib/timezone"
import { ACCOUNTANT_EXPORT_CASH_STATUSES, accountantMonthRangeUtc } from "@/lib/reporting/accountant-export"
import type { AccountingBusiness } from "./businesses"
import { addDays, monthBounds } from "./costs"
import { loadStudioBusinesses } from "./load-businesses"
import { buildAccountancySummary, monthsBetween } from "./summary-logic"
import { loadWageCosts } from "./wages-costs"

// CONTRACT between the profit/VAT reports and the accountant's monthly pack (and the Overview
// tab). The costs/reports work replaces the body; keep the exported names and fields (adding
// fields is fine). All money is minor units in the business's own currency; nothing is converted.

export type IncomeSourceKey =
  | "classes"
  | "events"
  | "class_packs"
  | "memberships"
  | "gift_cards"
  | "shop"
  | "videos"
  | "in_studio"
  | "previous_system"
  | "other"

export type AccountancyBusinessMonth = {
  businessKey: string
  currency: string
  /** YYYY-MM */
  month: string
  /** The business's sales VAT rate (set by CURRENT once the accountant confirms it), or null. */
  salesVatRatePercent: number | null
  income: {
    /** Sales minus refunds by where the money came from. */
    sources: Array<{ key: IncomeSourceKey; label: string; netMinor: number }>
    salesMinor: number
    refundsMinor: number
    netMinor: number
    /** VAT inside net sales; null when no sales VAT rate is set for the business. */
    vatMinor: number | null
  }
  costs: {
    byCategory: Array<{ category: string; label: string; grossMinor: number; vatMinor: number }>
    grossMinor: number
    /** VAT inside costs that the business can usually claim back. */
    vatMinor: number
    /** Included in grossMinor (category WAGES). */
    wagesMinor: number
  }
  /** Net sales minus costs; both without VAT when the business charges VAT. */
  profitMinor: number
  /** Sales VAT minus costs VAT; null when no sales VAT rate is set. */
  vatToPayMinor: number | null
}

export type AccountancySummary = {
  businesses: AccountingBusiness[]
  months: string[]
  rows: AccountancyBusinessMonth[]
}

// Sales VAT rates per currency are studio switches set by CURRENT (as for the monthly statement).
const VAT_SWITCHES = { eur: "staff.vatRateEur", gbp: "staff.vatRateGbp" } as const

export function parseSalesVatRate(value: unknown) {
  if (typeof value !== "string" || value === "none") return null
  const rate = Number(value)
  return Number.isFinite(rate) && rate >= 0 && rate < 100 ? rate : null
}

/** Sales VAT rate per lower-case currency, null where none is set. */
export async function loadSalesVatRates(studioId: string): Promise<Record<string, number | null>> {
  const features = (await getStudioFeatures(studioId)) as Record<string, unknown>
  return { eur: parseSalesVatRate(features[VAT_SWITCHES.eur]), gbp: parseSalesVatRate(features[VAT_SWITCHES.gbp]) }
}

/**
 * Income, costs, profit and VAT for each business, month by month (at most 36 months).
 * Sales are counted as the monthly statement counts them, in the studio's time zone. Regular
 * costs due after today are not counted yet. A handful of reads for the whole range.
 */
export async function loadAccountancySummary(
  studioId: string,
  range: { fromMonth: string; toMonth: string },
  options: { now?: Date } = {}
): Promise<AccountancySummary> {
  const months = monthsBetween(range.fromMonth, range.toMonth)
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } })
  if (!studio || months.length === 0) return { businesses: [], months: [], rows: [] }
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })
  const { start } = accountantMonthRangeUtc(months[0], timeZone)
  const { end } = accountantMonthRangeUtc(months[months.length - 1], timeZone)
  // Weekly costs can be marked paid a few days either side of the date they fall due.
  const firstDay = new Date(`${addDays(monthBounds(months[0]).first, -7)}T00:00:00.000Z`)
  const lastDay = new Date(`${addDays(monthBounds(months[months.length - 1]).last, 7)}T00:00:00.000Z`)

  const [{ businesses }, payments, vatRates, costs, expenses, wages] = await Promise.all([
    loadStudioBusinesses(studioId),
    db.payment.findMany({
      where: {
        studioId,
        status: { in: [...ACCOUNTANT_EXPORT_CASH_STATUSES] },
        OR: [
          { settledAt: { gte: start, lt: end } },
          { settledAt: null, createdAt: { gte: start, lt: end } },
          { refundedAt: { gte: start, lt: end } },
          {
            refunds: {
              some: {
                status: "SUCCEEDED",
                OR: [{ completedAt: { gte: start, lt: end } }, { completedAt: null, requestedAt: { gte: start, lt: end } }],
              },
            },
          },
        ],
      },
      select: {
        id: true,
        amount: true,
        amountMinor: true,
        currency: true,
        status: true,
        origin: true,
        collectionMethod: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        description: true,
        settledAt: true,
        createdAt: true,
        refundedAmount: true,
        refundedAt: true,
        providerAccount: { select: { label: true } },
        refunds: { select: { id: true, amountMinor: true, status: true, completedAt: true, requestedAt: true } },
        // One booking is enough to tell an event (retreat, workshop) from a normal class.
        bookings: { take: 1, select: { classSession: { select: { classType: { select: { bookingFlowConfig: true } } } } } },
      },
    }),
    loadSalesVatRates(studioId),
    db.accountingRecurringCost.findMany({ where: { studioId } }),
    db.accountingExpense.findMany({
      where: { studioId, date: { gte: firstDay, lte: lastDay } },
      select: { id: true, date: true, amountMinor: true, vatMinor: true, vatRatePercent: true, currency: true, category: true, recurringCostId: true },
    }),
    loadWageCosts(studioId, { fromMonth: months[0], toMonth: months[months.length - 1] }),
  ])

  return buildAccountancySummary({
    businesses,
    months,
    timeZone,
    payments: payments.map(({ bookings, ...payment }) => ({
      ...payment,
      reference: null,
      isEvent: classEventSettingsFromConfig(bookings[0]?.classSession.classType.bookingFlowConfig).isEvent,
    })),
    costs,
    expenses,
    wages,
    vatRates,
    today: getDatePartsInTimeZone(options.now ?? new Date(), timeZone).date,
  })
}
