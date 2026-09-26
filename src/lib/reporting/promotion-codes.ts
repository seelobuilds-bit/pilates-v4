// Promo code report (Riverflow RF-CALL-03): one row per code (and per special offer) and currency,
// with uses, classes booked, money taken and discount given, after refunds.
// Pure shaping only, so it can be tested without a database.

export type PromotionReportUse = {
  id: string
  code: string
  name: string
  currency: string
  discountMinor: number
  // What the customer paid by card for this use, before refunds. Zero for a free class.
  paidMinor: number
  refundedMinor: number
  fullyRefunded: boolean
  // Non-cancelled class bookings made with this use.
  bookings: number
  locationId: string | null
}

export type PromotionReportRow = {
  key: string
  code: string
  name: string
  currency: string
  uses: number
  bookings: number
  moneyTakenMinor: number
  discountMinor: number
}

function addUse(rows: Map<string, PromotionReportRow>, keyPrefix: string, use: PromotionReportUse) {
  const currency = use.currency.toLowerCase()
  const key = `${keyPrefix}:${currency}`
  const row = rows.get(key) || {
    key,
    code: use.code,
    name: use.name,
    currency,
    uses: 0,
    bookings: 0,
    moneyTakenMinor: 0,
    discountMinor: 0,
  }
  row.uses += 1
  row.bookings += Math.max(0, use.bookings)
  row.moneyTakenMinor += Math.max(0, use.paidMinor - use.refundedMinor)
  row.discountMinor += Math.max(0, use.discountMinor)
  rows.set(key, row)
}

export function buildPromotionCodeReport(input: {
  codeUses: Array<PromotionReportUse & { promotionId: string }>
  offerUses: Array<PromotionReportUse & { offerId: string }>
  locationId?: string | null
}) {
  const inLocation = (use: PromotionReportUse) => !input.locationId || use.locationId === input.locationId
  const codes = new Map<string, PromotionReportRow>()
  const offers = new Map<string, PromotionReportRow>()
  for (const use of input.codeUses) {
    // A fully refunded purchase gave its use back, so it isn't counted.
    if (use.fullyRefunded || !inLocation(use)) continue
    addUse(codes, use.promotionId, use)
  }
  for (const use of input.offerUses) {
    if (use.fullyRefunded || !inLocation(use)) continue
    addUse(offers, use.offerId, use)
  }
  const sort = (rows: Map<string, PromotionReportRow>) =>
    Array.from(rows.values()).sort((a, b) => b.uses - a.uses || a.code.localeCompare(b.code) || a.currency.localeCompare(b.currency))
  const codeRows = sort(codes)
  const offerRows = sort(offers)
  const totals = new Map<string, { currency: string; uses: number; bookings: number; moneyTakenMinor: number; discountMinor: number }>()
  for (const row of [...codeRows, ...offerRows]) {
    const total = totals.get(row.currency) || { currency: row.currency, uses: 0, bookings: 0, moneyTakenMinor: 0, discountMinor: 0 }
    total.uses += row.uses
    total.bookings += row.bookings
    total.moneyTakenMinor += row.moneyTakenMinor
    total.discountMinor += row.discountMinor
    totals.set(row.currency, total)
  }
  return {
    codes: codeRows,
    offers: offerRows,
    totals: Array.from(totals.values()).sort((a, b) => a.currency.localeCompare(b.currency)),
  }
}

export type PromotionCodeReport = ReturnType<typeof buildPromotionCodeReport>
