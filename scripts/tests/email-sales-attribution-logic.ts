import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  attributeEmailSales,
  describeEmailSalePurchase,
  emailSaleValue,
  emailSalesKey,
  summarizeEmailSales,
  type EmailEngagement,
  type EmailSalePurchase,
} from "../../src/lib/marketing/email-sales"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"
import { classifyCustomerPurchase } from "../../src/lib/segment-purchases"
import { EMAIL_SALES_WINDOW_CHOICES, resolveEmailSalesWindowDays } from "../../src/lib/marketing/email-sales-window"

const readSource = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8")
const DAY = 24 * 60 * 60 * 1000
const t0 = new Date("2026-09-21T10:00:00Z").getTime()
const at = (days: number) => new Date(t0 + days * DAY)

const winback = emailSalesKey("automation", "auto_1")
const summer = emailSalesKey("campaign", "camp_1")
const engaged = (emailKey: string, clientId: string, days: number, clickedDays: number | null = null): EmailEngagement => ({
  emailKey,
  clientId,
  engagedAt: at(days),
  clickedAt: clickedDays == null ? null : at(clickedDays),
})
const bought = (id: string, clientId: string, days: number, value: number, currency = "eur", label = "Class pack"): EmailSalePurchase => ({
  id,
  clientId,
  at: at(days),
  label,
  currency,
  value,
})

// --- the window: from the first open or click, for N days -------------------------------------
{
  const engagements = [engaged(winback, "ava", 0)]
  const purchases = [
    bought("before", "ava", -1, 20),
    bought("same-moment", "ava", 0, 21),
    bought("inside", "ava", 6.9, 22),
    bought("edge", "ava", 7, 23),
    bought("other-person", "ben", 1, 24),
  ]
  const credited = attributeEmailSales({ engagements, purchases, windowDays: 7 })
  assert.equal(credited.has("before"), false, "a purchase before the email was opened is not a sale after it")
  assert.equal(credited.has("same-moment"), true, "a purchase at the moment of opening counts")
  assert.equal(credited.has("inside"), true)
  assert.equal(credited.has("edge"), false, "exactly N days later is outside the window")
  assert.equal(credited.has("other-person"), false, "only the person who opened it")
  assert.equal(attributeEmailSales({ engagements, purchases, windowDays: 10 }).has("edge"), true, "the studio's window setting is used")
}

// --- two emails could claim it: the most recently opened wins, and nothing is counted twice ------
{
  const engagements = [engaged(summer, "ava", 0), engaged(winback, "ava", 2, 2)]
  const purchases = [bought("p1", "ava", 1, 50), bought("p2", "ava", 3, 60)]
  const forSummer = summarizeEmailSales({ emailKey: summer, engagements, purchases, windowDays: 7 })
  const forWinback = summarizeEmailSales({ emailKey: winback, engagements, purchases, windowDays: 7 })
  assert.deepEqual(forSummer.rows.map((row) => row.purchaseId), ["p1"], "before the second email was opened, the first gets it")
  assert.deepEqual(forWinback.rows.map((row) => row.purchaseId), ["p2"], "after it, the more recent email gets it")
  assert.equal(forSummer.purchaseCount + forWinback.purchaseCount, purchases.length, "each purchase is counted once in total")
  assert.equal(forWinback.rows[0].engagement, "clicked", "the list shows they clicked")
  assert.equal(forSummer.rows[0].engagement, "clicked")
}

// --- refunds, currencies and totals ---------------------------------------------------------------
{
  const engagements = [engaged(winback, "ava", 0), engaged(winback, "ben", 0.5), engaged(winback, "cat", 1)]
  const purchases = [
    bought("eur-1", "ava", 1, 21, "eur", "Reformer - Single class"),
    bought("gbp-1", "ben", 1, 14.45, "gbp"),
    bought("gbp-2", "ben", 2, 14.45, "gbp"),
    bought("refunded", "cat", 2, 0, "eur"),
  ]
  const summary = summarizeEmailSales({
    emailKey: winback,
    engagements,
    purchases,
    windowDays: 7,
    clientNames: new Map([["ava", "Ava Murphy"]]),
  })
  assert.equal(summary.engagedPeople, 3)
  assert.equal(summary.buyers, 2, "a fully refunded purchase is not a sale")
  assert.equal(summary.purchaseCount, 3)
  assert.deepEqual(summary.totals, [
    { currency: "EUR", value: 21 },
    { currency: "GBP", value: 28.9 },
  ], "euro and sterling are totalled separately, never mixed")
  assert.equal(summary.rows[0].clientName, "Ava Murphy")
  assert.equal(summary.rows[1].clientName, "Customer", "a missing name never breaks the list")
}

// --- what they bought, in words -----------------------------------------------------------------
assert.equal(describeEmailSalePurchase({ description: "Reformer - Intro Offer", kind: "intro" }), "Reformer - Intro Offer")
assert.equal(describeEmailSalePurchase({ description: null, kind: "intro" }), "Intro offer")
assert.equal(describeEmailSalePurchase({ description: " ", kind: "membership" }), "Membership")
assert.equal(describeEmailSalePurchase({ description: null, kind: "gift" }), "Gift voucher")
assert.equal(describeEmailSalePurchase({ description: null, kind: "pack", plan: { offerLabel: "10 class pack" } }), "10 class pack")

// --- only real purchases count: the same classifier as customer groups ---------------------------
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", bookingType: "pack" }), "pack")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", bookingType: "recurring" }), "membership")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", origin: "GIFT" }), "gift", "gift vouchers bought count as sales")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", kind: "membership_arrangement", action: "RESTART_MEMBERSHIP" }), "membership")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", kind: "membership_arrangement", action: "COLLECT_HISTORIC_AND_RESTART" }), "membership")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", kind: "membership_arrangement", action: "COLLECT_HISTORIC_ONLY" }), null, "collecting old unpaid fees is not a sale")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", kind: "provider_vault_renewal" }), null, "online-course renewals are not sales")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED", kind: "credit_purchase", purchaseKind: "credits_only", bookingType: "pack" }), "pack", "buying credits without booking is a sale")
assert.equal(classifyCustomerPurchase({ status: "SUCCEEDED" }), null, "no purchase plan (renewals, imports, staff charges) is not a sale")
assert.equal(classifyCustomerPurchase({ status: "REFUNDED", bookingType: "pack" }), null)
assert.equal(emailSaleValue(100, { kind: "membership_arrangement", action: "COLLECT_HISTORIC_AND_RESTART", membershipAmountMinor: 6000, totalAmountMinor: 10000 }), 60, "only the membership part of a fees-and-restart link counts")
assert.equal(emailSaleValue(100, { kind: "membership_arrangement", action: "RESTART_MEMBERSHIP" }), 100)
assert.equal(emailSaleValue(45, null), 45)

// --- a purchase made with the email's own offer or code is always its sale -----------------------
{
  const engagements = [engaged(summer, "ava", 0), engaged(winback, "ava", 5)]
  const purchases = [bought("with-offer", "ava", 6, 60), bought("clicked-only", "ava", 6.5, 20), bought("offer-refunded", "ava", 7, 0)]
  const forSummer = summarizeEmailSales({
    emailKey: summer,
    engagements,
    purchases,
    windowDays: 7,
    offerPurchaseIds: new Set(["with-offer", "offer-refunded"]),
  })
  assert.deepEqual(forSummer.rows.map((row) => [row.purchaseId, row.engagement]), [["with-offer", "offer"]], "its offer wins even though another email was clicked later")
  const forWinback = summarizeEmailSales({
    emailKey: winback,
    engagements,
    purchases,
    windowDays: 7,
    otherOfferPurchaseIds: new Set(["with-offer", "offer-refunded"]),
  })
  assert.deepEqual(forWinback.rows.map((row) => row.purchaseId), ["clicked-only"], "the later click cannot take a sale made with another email's offer")
  assert.equal(forSummer.purchaseCount + forWinback.purchaseCount, 2, "each sale counted once")
}

// --- the card's 7 / 14 / 30 day picker (view only) ------------------------------------------------
assert.deepEqual([...EMAIL_SALES_WINDOW_CHOICES], [7, 14, 30])
assert.equal(resolveEmailSalesWindowDays(null, 7), 7, "no choice: the studio's setting")
assert.equal(resolveEmailSalesWindowDays("", 10), 10)
assert.equal(resolveEmailSalesWindowDays("30", 7), 30)
assert.equal(resolveEmailSalesWindowDays("14", 7), 14)
assert.equal(resolveEmailSalesWindowDays("90", 7), 30, "never more than 30 days")
assert.equal(resolveEmailSalesWindowDays("0", 7), 1, "never less than 1 day")
assert.equal(resolveEmailSalesWindowDays("abc", 7), 7, "unreadable choices fall back to the setting")
{
  const engagements = [engaged(winback, "ava", 0)]
  const purchases = [bought("day-10", "ava", 10, 30)]
  assert.equal(summarizeEmailSales({ emailKey: winback, engagements, purchases, windowDays: 7 }).purchaseCount, 0)
  assert.equal(summarizeEmailSales({ emailKey: winback, engagements, purchases, windowDays: 14 }).purchaseCount, 1, "14 days picks up a purchase on day 10")
}

// --- the per-studio window switch is live and defaults to 7 days --------------------------------
const feature = getStudioFeatureDefinition("marketing.salesAttributionDays")
assert.ok(feature && feature.type === "number")
assert.equal(feature.default, 7)
assert.equal(feature.planned, false, "the switch can be changed now that the view is built")

// --- wiring -----------------------------------------------------------------------------------
const loader = readSource("src/lib/marketing/email-sales.ts")
assert.match(loader, /status: \{ in: \["SUCCEEDED", "PARTIALLY_REFUNDED"\] \}/, "only paid purchases are loaded")
assert.match(loader, /bookingSettlementPlan: \{ not: Prisma\.DbNull \}/, "automatic renewals (no purchase plan) are left out")
assert.match(loader, /standalonePaymentRevenue\([\s\S]*"net"\s*\)/, "values are after refunds, using the reports' own rule")
assert.match(loader, /const kind = classifyCustomerPurchase\(\{[\s\S]*if \(!kind\) continue/, "sales and groups share one classifier; non-purchases are skipped")
assert.match(loader, /const \{ db \} = await import\("@\/lib\/db"\)/, "the database is loaded lazily so this test runs without one")
for (const [file, kind] of [
  ["src/app/api/studio/campaigns/[campaignId]/sales/route.ts", "campaign"],
  ["src/app/api/studio/automations/[automationId]/sales/route.ts", "automation"],
] as const) {
  const route = readSource(file)
  assert.match(route, /getStudioFeatureValue\(studioId, "marketing\.salesAttributionDays"\)/, `${file} uses the studio's window`)
  assert.match(route, /resolveEmailSalesWindowDays\(\s*request\.nextUrl\.searchParams\.get\("days"\)/, `${file} accepts the card's ?days= choice`)
  assert.match(route, new RegExp(`kind: "${kind}"`), `${file} loads ${kind} sales`)
  assert.match(route, /where: \{ id: \w+, studioId \}/, `${file} only reads this studio's email`)
}
const card = readSource("src/components/studio/email-sales-card.tsx")
assert.match(card, /A sale counts when someone uses this email's offer or code, or buys within \$\{days\}/, "the page explains how sales are counted")
assert.doesNotMatch(card, /opening or clicking/, "opening an email is no longer enough")
assert.match(card, /EMAIL_SALES_WINDOW_CHOICES/, "the card offers 7, 14 and 30 days")
assert.match(card, /\?days=\$\{chosenDays\}/, "a picked number is sent as ?days=")
assert.match(card, /const days = chosenDays \?\? sales\?\.windowDays \?\? 7/, "the picker shows the picked number while the new numbers load")
assert.match(card, /\[kind, id, chosenDays, reloadKey\]/, "every pick (and Try again) reloads, even after an error")
assert.match(card, /status === "loading" \|\| \(refreshing && status === "ready"\)/, "old totals are hidden while a new number of days loads")
assert.doesNotMatch(card, /^import (?!type )[^\n]*from "@\/lib\/marketing\/email-sales"$/m, "the card never imports the database loader")

console.log("Email sales attribution logic passed")
