import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { buildPromotionCodeReport } from "../../src/lib/reporting/promotion-codes"

// Reports > Promo codes (RF-CALL-03): one row per code and currency with uses, classes booked,
// money taken and discount given, after refunds; special offers listed the same way.

const codeUse = (overrides: Record<string, unknown>) => ({
  id: "use",
  promotionId: "promo_event",
  code: "EVENTA",
  name: "Choir night vouchers",
  currency: "eur",
  discountMinor: 2500,
  paidMinor: 0,
  refundedMinor: 0,
  fullyRefunded: false,
  bookings: 1,
  locationId: "riverflow",
  ...overrides,
})

const report = buildPromotionCodeReport({
  codeUses: [
    codeUse({ id: "1" }),
    codeUse({ id: "2" }),
    codeUse({ id: "3", bookings: 0, fullyRefunded: true }),
    codeUse({ id: "4", promotionId: "promo_autumn", code: "AUTUMN15", name: "Autumn newsletter", discountMinor: 510, paidMinor: 2890 }),
    codeUse({ id: "5", promotionId: "promo_autumn", code: "AUTUMN15", name: "Autumn newsletter", discountMinor: 510, paidMinor: 2890, refundedMinor: 1000 }),
    codeUse({ id: "6", promotionId: "promo_autumn", code: "AUTUMN15", name: "Autumn newsletter", currency: "GBP", discountMinor: 300, paidMinor: 1700, locationId: "enniskillen" }),
    codeUse({ id: "7", promotionId: "promo_autumn", code: "AUTUMN15", name: "Autumn newsletter", discountMinor: 3000, paidMinor: 17000, bookings: 0 }),
  ],
  offerUses: [
    { id: "o1", offerId: "offer_welcome", code: "Welcome back", name: "Welcome back", currency: "eur", discountMinor: 0, paidMinor: 6000, refundedMinor: 0, fullyRefunded: false, bookings: 1, locationId: "donegal" },
    { id: "o2", offerId: "offer_welcome", code: "Welcome back", name: "Welcome back", currency: "eur", discountMinor: 0, paidMinor: 6000, refundedMinor: 0, fullyRefunded: true, bookings: 1, locationId: "donegal" },
  ],
})

const row = (code: string, currency: string) => report.codes.find((entry) => entry.code === code && entry.currency === currency)
assert.deepEqual(
  { uses: row("EVENTA", "eur")?.uses, bookings: row("EVENTA", "eur")?.bookings, money: row("EVENTA", "eur")?.moneyTakenMinor, discount: row("EVENTA", "eur")?.discountMinor },
  { uses: 2, bookings: 2, money: 0, discount: 5000 },
  "free vouchers count as uses and bookings with no money; a fully refunded use is left out"
)
assert.deepEqual(
  { uses: row("AUTUMN15", "eur")?.uses, bookings: row("AUTUMN15", "eur")?.bookings, money: row("AUTUMN15", "eur")?.moneyTakenMinor, discount: row("AUTUMN15", "eur")?.discountMinor },
  { uses: 3, bookings: 2, money: 2890 + 1890 + 17000, discount: 4020 },
  "part refunds reduce the money taken; a pack bought with a code is a use without a booked class"
)
assert.equal(row("AUTUMN15", "gbp")?.moneyTakenMinor, 1700, "each currency has its own row")
assert.deepEqual(report.offers.map((entry) => [entry.name, entry.uses, entry.moneyTakenMinor]), [["Welcome back", 1, 6000]])
assert.deepEqual(report.totals.map((total) => [total.currency, total.uses]), [["eur", 6], ["gbp", 1]])

const onlyEnniskillen = buildPromotionCodeReport({ codeUses: [codeUse({ id: "a" }), codeUse({ id: "b", currency: "gbp", locationId: "enniskillen" })], offerUses: [], locationId: "enniskillen" })
assert.deepEqual(onlyEnniskillen.codes.map((entry) => [entry.code, entry.currency, entry.uses]), [["EVENTA", "gbp", 1]])

// The tab uses the same date and location filters as the other reports and is mirrored for the demo.
const page = readFileSync("src/app/(dashboard)/studio/reports/page.tsx", "utf8")
assert.match(page, /<PromoCodeReport\s+endpoint="\/api\/studio\/reports\/promotions"\s+query=\{buildReportsQuery\(period, locationId, displayCurrency\)\}/)
assert.match(readFileSync("src/app/demo/reports/page.tsx", "utf8"), /endpoint="\/api\/demo\/reports\/promotions"/)
const route = readFileSync("src/app/api/studio/reports/promotions/route.ts", "utf8")
assert.match(route, /session\.user\.role !== "OWNER"/)
assert.match(route, /requireStudioFeatureGate\(studioId, "reportsEnabled", "Reports"\)/)
assert.match(readFileSync("src/app/api/demo/reports/promotions/route.ts", "utf8"), /getDemoStudioId\(\)/)
assert.match(readFileSync("src/lib/reporting/promotion-codes-query.ts", "utf8"), /where: \{ studioId: input\.studioId, status: "REDEEMED", redeemedAt \}/)

console.log("Promo code report logic passed")
