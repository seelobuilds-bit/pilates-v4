import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Refer a friend report and Affiliate report (owner reports, Nov 2026): the period, the totals,
// the per-member and per-affiliate tables, the CSV files, what is "not recorded", and the wiring
// (owner only, studio from the session, read-only, the schema-pending answer).

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  return originalResolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, isMain, options)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const helpers = require("../../src/lib/owner-report-helpers") as typeof import("../../src/lib/owner-report-helpers")
const referral = require("../../src/lib/referral-reports-logic") as typeof import("../../src/lib/referral-reports-logic")
const affiliate = require("../../src/lib/affiliate-reports-logic") as typeof import("../../src/lib/affiliate-reports-logic")
/* eslint-enable @typescript-eslint/no-require-imports */

// --- The period ------------------------------------------------------------------------------
const now = new Date("2026-11-04T15:00:00Z")
const params = (value: string) => new URLSearchParams(value)
{
  const result = helpers.resolveOwnerReportRange(params(""), { timeZone: "Europe/Dublin", now })
  assert.ok(result.ok)
  if (result.ok) {
    assert.equal(result.range.days, 90, "last 90 days by default")
    assert.equal(result.range.lastDay, "2026-11-04")
    assert.equal(result.range.firstDay, "2026-08-07")
    assert.equal(result.range.end.toISOString(), "2026-11-05T00:00:00.000Z", "Irish winter time = UTC")
    assert.equal(result.range.start.toISOString(), "2026-08-06T23:00:00.000Z", "Irish summer time = UTC+1")
  }
  const thirty = helpers.resolveOwnerReportRange(params("days=30"), { timeZone: "Europe/Dublin", now })
  assert.ok(thirty.ok && thirty.range.days === 30)
  const tooMany = helpers.resolveOwnerReportRange(params("days=5000"), { timeZone: "UTC", now })
  assert.ok(tooMany.ok && tooMany.range.days === helpers.OWNER_REPORT_MAX_DAYS, "days are capped")
  const custom = helpers.resolveOwnerReportRange(params("startDate=2026-10-01&endDate=2026-10-31"), { timeZone: "Europe/London", now })
  assert.ok(custom.ok)
  if (custom.ok) {
    assert.equal(custom.range.days, 31)
    assert.equal(custom.range.firstDay, "2026-10-01")
    assert.equal(custom.range.lastDay, "2026-10-31")
    assert.equal(custom.range.start.toISOString(), "2026-09-30T23:00:00.000Z")
    assert.equal(custom.range.end.toISOString(), "2026-11-01T00:00:00.000Z")
  }
  assert.deepEqual(helpers.resolveOwnerReportRange(params("startDate=2024-01-01&endDate=2026-01-01"), { timeZone: "UTC", now }), {
    ok: false,
    error: "Pick a period of a year or less.",
  })
  assert.equal(helpers.resolveOwnerReportRange(params("startDate=2026-10-05&endDate=2026-10-01"), { now }).ok, false, "start after end")
  assert.equal(helpers.resolveOwnerReportRange(params("startDate=2026-10-05"), { now }).ok, false, "only one date")
  assert.equal(helpers.resolveOwnerReportRange(params("startDate=yesterday&endDate=today"), { now }).ok, false, "unreadable dates")
}

// --- CSV and money ---------------------------------------------------------------------------
assert.equal(helpers.minorToDecimal(12345, "eur"), "123.45")
assert.equal(helpers.minorToDecimal(500, "jpy"), "500")
assert.equal(helpers.minorToDecimal(-250, "gbp"), "-2.50")
assert.equal(
  helpers.toCsv(["Name", "Money"], [["=SUM(A1)", { amount: 1050, currency: "eur" }], ['Ann "Annie", Byrne', 3], [null, undefined]]),
  "Name,Money\r\n\"'=SUM(A1)\",10.50\r\n\"Ann \"\"Annie\"\", Byrne\",3\r\n,\r\n",
  "formulas are made safe, quotes doubled, money stays a plain number"
)
assert.deepEqual(helpers.addMoney({}, "EUR", 100), { eur: 100 })
assert.deepEqual(helpers.moneyCurrencies("eur", [{ gbp: 5 }, { eur: 1, usd: 0 }]), ["eur", "gbp"])
assert.equal(helpers.percent(1, 3), 33.3)
assert.equal(helpers.percent(4, 0), null)
assert.equal(helpers.csvDay("2026-10-31T23:30:00Z", "Europe/Dublin"), "2026-10-31")
assert.equal(helpers.csvDay(null, "UTC"), "")

// --- Refer a friend report -------------------------------------------------------------------
const person = (id: string, firstName: string, lastName = "", email = `${id}@example.com`) => ({ id, firstName, lastName, email })
const mary = person("mary", "Mary", "Kelly")
const tom = person("tom", "Tom", "")
const ann = person("ann", "Ann", "Byrne")
const bob = person("bob", "", "", "bob@example.com")
const cara = person("cara", "Cara", "Lee")
const dan = person("dan", "Dan", "Ryan")

assert.equal(referral.referralPersonName(bob), "bob@example.com")
assert.equal(referral.referralStatusLabel("JOINED"), "Joined, not counted yet")
assert.equal(referral.referralStatusLabel("REWARDED"), "Counted, reward given")
assert.equal(referral.referralPaymentNetMinor({ amount: 3000, amountMinor: null, refundsMinor: [1000] }), 2000)
assert.equal(referral.referralPaymentNetMinor({ amount: 9999, amountMinor: 4500, refundsMinor: [] }), 4500, "amountMinor wins")
assert.equal(referral.referralPaymentNetMinor({ amount: 1000, amountMinor: 1000, refundsMinor: [1500] }), 0, "never below 0")
assert.equal(referral.classifyReferralPurchase({ status: "SUCCEEDED", origin: "BOOKING", plan: { bookingType: "intro" } }), "intro")
assert.equal(referral.classifyReferralPurchase({ status: "SUCCEEDED", origin: "MEMBERSHIP", plan: { kind: "membership_arrangement", action: "START" } }), "membership")
assert.equal(referral.classifyReferralPurchase({ status: "SUCCEEDED", origin: "GIFT", plan: null }), null, "gifts are not friends' own purchases")
assert.equal(referral.classifyReferralPurchase({ status: "SUCCEEDED", origin: "MEMBERSHIP", plan: null }), null, "renewals have no plan")

const day = (value: string) => new Date(`${value}T10:00:00Z`)
const payment = (
  id: string,
  clientId: string,
  at: string,
  amountMinor: number,
  plan: unknown,
  extra: Partial<import("../../src/lib/referral-reports-logic").ReferralReportPaymentRow> = {}
) => ({
  id,
  clientId,
  status: "SUCCEEDED",
  origin: "BOOKING",
  currency: "eur",
  amount: amountMinor,
  amountMinor,
  refundsMinor: [] as number[],
  at: day(at),
  description: null,
  plan,
  ...extra,
})

const report = referral.buildReferralReport({
  studioCurrency: "EUR",
  timeZone: "Europe/Dublin",
  friends: [
    { id: "r1", status: "REWARDED", joinedAt: day("2026-10-01"), referrer: mary, referred: ann },
    { id: "r2", status: "QUALIFIED", joinedAt: day("2026-10-20"), referrer: mary, referred: bob },
    { id: "r3", status: "JOINED", joinedAt: day("2026-10-25"), referrer: tom, referred: cara },
    { id: "r4", status: "JOINED", joinedAt: day("2026-10-02"), referrer: tom, referred: dan },
  ],
  bookedFriendIds: new Set(["ann", "bob", "dan"]),
  payments: [
    // Ann: intro first, then a pack with a part refund, then a renewal (money, not a purchase).
    payment("p2", "ann", "2026-10-10", 9000, { bookingType: "pack", benefit: { title: "10 class pack" } }, { status: "PARTIALLY_REFUNDED", refundsMinor: [1000] }),
    payment("p1", "ann", "2026-10-02", 3000, { bookingType: "intro", offerLabel: "3 for €30" }),
    payment("p3", "ann", "2026-10-30", 12000, null, { origin: "MEMBERSHIP" }),
    payment("p1", "ann", "2026-10-02", 3000, { bookingType: "intro" }),
    // Bob: a membership.
    payment("p4", "bob", "2026-10-21", 15000, { kind: "membership_arrangement", action: "START" }),
    // Dan: fully refunded drop-in (no money, no purchase) and a failed payment.
    payment("p5", "dan", "2026-10-03", 2000, { bookingType: "single" }, { refundsMinor: [2000] }),
    payment("p6", "dan", "2026-10-04", 2000, { bookingType: "single" }, { status: "FAILED" }),
    // Someone who is not a friend in this period.
    payment("p7", "stranger", "2026-10-04", 2000, { bookingType: "single" }),
  ],
  rewards: [
    { id: "w1", member: mary, createdAt: day("2026-10-03"), uses: [{ discountMinor: 2500, currency: "eur", redeemedAt: day("2026-10-15") }] },
    { id: "w2", member: mary, createdAt: day("2026-10-22"), uses: [] },
    // A reward for a member whose friends joined before the period still shows them.
    { id: "w3", member: person("sue", "Sue", "Hall"), createdAt: day("2026-10-05"), uses: [{ discountMinor: 1800, currency: "eur", redeemedAt: null }] },
  ],
  links: { total: 12, createdInPeriod: 4, opensAllTime: 57 },
})

assert.equal(report.currency, "eur")
assert.deepEqual(report.totals, {
  linksShared: 12,
  linksCreatedInPeriod: 4,
  linkOpensAllTime: 57,
  friendsJoined: 4,
  friendsBooked: 3,
  friendsPaid: 2,
  purchases: { single: 0, intro: 1, pack: 1, membership: 1 },
  friendsMoney: { eur: 3000 + 8000 + 12000 + 15000 },
  rewardsGiven: 3,
  rewardsUsed: 2,
  rewardsCost: { eur: 4300 },
})
assert.deepEqual(
  report.referrers.map((row) => [row.name, row.friendsJoined, row.friendsBooked, row.friendsPaid, row.money.eur || 0, row.rewardsEarned, row.rewardsUsed]),
  [
    ["Mary Kelly", 2, 2, 2, 38000, 2, 1],
    ["Tom", 2, 1, 0, 0, 0, 0],
    ["Sue Hall", 0, 0, 0, 0, 1, 1],
  ]
)
assert.deepEqual(
  report.friends.map((row) => [row.friendName, row.referrerName, row.statusLabel, row.booked, row.paid, row.firstPurchase?.label || null]),
  [
    ["Cara Lee", "Tom", "Joined, not counted yet", false, false, null],
    ["bob@example.com", "Mary Kelly", "Counted, reward on its way", true, true, "Membership"],
    ["Dan Ryan", "Tom", "Joined, not counted yet", true, false, null],
    ["Ann Byrne", "Mary Kelly", "Counted, reward given", true, true, "Intro offer: 3 for €30"],
  ],
  "newest first; first purchase is the earliest counted one"
)
assert.equal(report.friendRowsHidden, 0)
const limited = referral.buildReferralReport(
  { studioCurrency: "eur", timeZone: "UTC", friends: [{ id: "r1", status: "JOINED", joinedAt: day("2026-10-01"), referrer: mary, referred: ann }, { id: "r2", status: "JOINED", joinedAt: day("2026-10-02"), referrer: mary, referred: bob }], bookedFriendIds: new Set(), payments: [], rewards: [], links: { total: 0, createdInPeriod: 0, opensAllTime: 0 } },
  { friendLimit: 1 }
)
assert.equal(limited.friends.length, 1)
assert.equal(limited.friendRowsHidden, 1)
assert.equal(limited.friends[0].friendName, "bob@example.com")

const membersCsv = referral.referralReferrersCsv(report).split("\r\n")
assert.equal(membersCsv[0], "Member,Email,Friends joined,Friends who booked,Friends who paid,Money from their friends (EUR),Rewards earned,Rewards used")
assert.equal(membersCsv[1], "Mary Kelly,mary@example.com,2,2,2,380.00,2,1")
assert.equal(membersCsv.length, 5, "3 members + header + trailing newline")
const friendsCsv = referral.referralFriendsCsv(report.friends, { currency: "eur", timeZone: "Europe/Dublin" }).split("\r\n")
assert.equal(friendsCsv[0], "Friend,Friend email,Referred by,Joined,Status,Booked,Paid,First purchase,First purchase date,Money spent (EUR)")
assert.equal(friendsCsv[4], "Ann Byrne,ann@example.com,Mary Kelly,2026-10-01,\"Counted, reward given\",Yes,Yes,Intro offer: 3 for €30,2026-10-02,230.00")
assert.equal(friendsCsv[1], "Cara Lee,cara@example.com,Tom,2026-10-25,\"Joined, not counted yet\",No,No,Nothing yet,,0.00")

// A friend who paid in another currency gets their own money column.
const mixed = referral.buildReferralReport({
  studioCurrency: "eur",
  timeZone: "UTC",
  friends: [{ id: "r1", status: "JOINED", joinedAt: day("2026-10-01"), referrer: mary, referred: ann }],
  bookedFriendIds: new Set(),
  payments: [payment("g1", "ann", "2026-10-02", 1000, { bookingType: "single" }, { currency: "GBP" })],
  rewards: [],
  links: { total: 1, createdInPeriod: 1, opensAllTime: 1 },
})
assert.deepEqual(mixed.totals.friendsMoney, { gbp: 1000 })
assert.match(referral.referralReferrersCsv(mixed).split("\r\n")[0], /Money from their friends \(EUR\),Money from their friends \(GBP\)/)

// --- Affiliate report ------------------------------------------------------------------------
const teacherA = { id: "t-a", name: "Aoife Walsh", email: "aoife@example.com" }
const teacherB = { id: "t-b", name: "Brian Doyle", email: null }
const teacherC = { id: "t-c", name: "Ciara Moore", email: "ciara@example.com" }
const course = (id: string, title: string, commissionPercent = 20, currency = "EUR") => ({ id, title, currency, commissionPercent })

const affiliateReport = affiliate.buildAffiliateReport({
  studioCurrency: "eur",
  vaultIncluded: true,
  storeIncluded: true,
  vaultLinks: [
    { id: "l1", code: "AOIFE1", isActive: true, createdAt: day("2026-06-01"), clicksAllTime: 40, customCommission: null, teacher: teacherA, course: course("c1", "Core basics") },
    { id: "l2", code: "AOIFE2", isActive: false, createdAt: day("2026-07-01"), clicksAllTime: 10, customCommission: 30, teacher: teacherA, course: course("c2", "Pre-natal") },
    { id: "l3", code: "BRIAN1", isActive: true, createdAt: day("2026-08-01"), clicksAllTime: 0, customCommission: null, teacher: teacherB, course: course("c1", "Core basics") },
  ],
  linkCounts: [
    { linkId: "l1", signUpsInPeriod: 5, signUpsAllTime: 8, salesInPeriod: 3, salesAmountInPeriod: 149.97 },
    { linkId: "l2", signUpsInPeriod: 1, signUpsAllTime: 2, salesInPeriod: 1, salesAmountInPeriod: 80 },
    { linkId: "l3", signUpsInPeriod: 1, signUpsAllTime: 1, salesInPeriod: 0, salesAmountInPeriod: 0 },
  ],
  saleCounts: [
    { linkId: "l1", status: "pending", count: 1, saleAmount: 49.99, commissionAmount: 10 },
    { linkId: "l1", status: "paid", count: 1, saleAmount: 49.99, commissionAmount: 10 },
    { linkId: "l1", status: "rejected", count: 1, saleAmount: 49.99, commissionAmount: 10 },
  ],
  storeLinks: [
    { id: "s1", platform: "TIKTOK_SHOP", title: null, code: "CIARA", isActive: true, createdAt: day("2026-09-09"), productName: "Grip socks", teacher: teacherC },
    { id: "s2", platform: "TIKTOK_SHOP", title: "Mat", code: null, isActive: true, createdAt: day("2026-09-10"), productName: null, teacher: teacherA },
  ],
})

assert.deepEqual(affiliateReport.vault.totals, {
  links: 3,
  activeLinks: 2,
  clicksAllTime: 50,
  signUps: 7,
  sales: 4,
  money: { eur: 14997 + 8000 },
  estimatedCommission: { eur: Math.round(14997 * 0.2) + 2400 },
  recordedSales: 2,
  commission: { pending: { eur: 1000 }, approved: {}, paid: { eur: 1000 } },
  signUpRateAllTime: 22,
})
const l1 = affiliateReport.vault.links.find((link) => link.id === "l1")!
assert.equal(l1.commissionPercent, 20, "course commission when the link has none")
assert.equal(l1.estimatedCommission, 2999)
assert.equal(l1.signUpRateAllTime, 20)
assert.equal(affiliateReport.vault.links.find((link) => link.id === "l2")!.commissionPercent, 30, "link's own commission wins")
assert.equal(affiliateReport.vault.links.find((link) => link.id === "l3")!.signUpRateAllTime, null, "no clicks, no rate")
assert.deepEqual(affiliateReport.vault.links.map((link) => link.id), ["l1", "l2", "l3"], "most money first")
assert.deepEqual(
  affiliateReport.affiliates.map((row) => [row.name, row.courseLinks, row.storeLinks, row.clicksAllTime, row.signUps, row.sales, row.money.eur || 0, row.signUpRateAllTime]),
  [
    ["Aoife Walsh", 2, 1, 50, 6, 4, 22997, 20],
    ["Brian Doyle", 1, 0, 0, 1, 0, 0, null],
    ["Ciara Moore", 0, 1, 0, 0, 0, 0, null],
  ]
)
assert.deepEqual(
  affiliateReport.store.links.map((link) => [link.title, link.platform, link.teacherName]),
  [
    ["Grip socks", "TikTok Shop", "Ciara Moore"],
    ["Mat", "TikTok Shop", "Aoife Walsh"],
  ]
)
assert.deepEqual(affiliateReport.gaps, [affiliate.AFFILIATE_REPORT_GAPS.clicks, affiliate.AFFILIATE_REPORT_GAPS.commission, affiliate.AFFILIATE_REPORT_GAPS.store])

const affiliatesCsv = affiliate.affiliatesCsv(affiliateReport).split("\r\n")
assert.match(affiliatesCsv[0], /^Affiliate,Email,Course links,Store links,Clicks \(all time\),Sign-ups,Sales,Money taken \(EUR\),Estimated commission \(EUR\)/)
assert.equal(affiliatesCsv[1], "Aoife Walsh,aoife@example.com,2,1,50,6,4,229.97,53.99,10.00,0.00,10.00,20")
assert.equal(affiliatesCsv[3], "Ciara Moore,ciara@example.com,0,1,Not recorded,Not recorded,Not recorded,0.00,0.00,0.00,0.00,0.00,")
const linksCsv = affiliate.affiliateLinksCsv(affiliateReport, { timeZone: "Europe/Dublin" }).split("\r\n")
assert.equal(linksCsv.length, 7, "3 course links + 2 store links + header + trailing newline")
assert.equal(linksCsv[1], "Course link,Aoife Walsh,Core basics,AOIFE1,Yes,EUR,20,40,5,3,149.97,29.99,10.00,0.00,10.00,20,2026-06-01")
assert.equal(linksCsv[4], "Store link (TikTok Shop),Ciara Moore,Grip socks,CIARA,Yes,,,Not recorded,Not recorded,Not recorded,Not recorded,Not recorded,Not recorded,Not recorded,Not recorded,,2026-09-09")

// Nothing switched on or no links: no warnings, empty tables.
const empty = affiliate.buildAffiliateReport({ studioCurrency: "eur", vaultIncluded: false, storeIncluded: false, vaultLinks: [{ id: "l1", code: "X", isActive: true, createdAt: day("2026-06-01"), clicksAllTime: 3, customCommission: null, teacher: teacherA, course: course("c1", "Core") }], linkCounts: [], saleCounts: [], storeLinks: [] })
assert.equal(empty.vault.links.length, 0, "a switched-off Vault is left out")
assert.deepEqual(empty.gaps, [])
assert.deepEqual(empty.affiliates, [])

// --- Wiring ----------------------------------------------------------------------------------
const referralRoute = read("src/app/api/studio/referrals/report/route.ts")
assert.match(referralRoute, /requireReferralStudioAccess\(\)/, "owner only, Marketing and the Refer a friend switch on")
assert.match(referralRoute, /isMissingReferralTable\(error\)/, "a missing table gives the database-update message, not a crash")
assert.match(referralRoute, /SCHEMA_PENDING/)
assert.doesNotMatch(referralRoute, /export async function (POST|PUT|PATCH|DELETE)/, "read-only")
const referralStudio = read("src/lib/referral-studio.ts")
assert.match(referralStudio, /session\.user\.role !== "OWNER"/)

const affiliateRoute = read("src/app/api/studio/affiliates/report/route.ts")
assert.match(affiliateRoute, /session\.user\.role !== "OWNER"/, "owner only")
assert.match(affiliateRoute, /const studioId = session\.user\.studioId/, "studio from the session")
// A friend's special offer (sold as a pack underneath) shows as "Special offer", as it does for
// rewards (friendPurchaseKind). Only the label changes: totals and money stay as they were.
const offerPayments = [
  payment("o1", "ann", "2026-10-02", 2500, { bookingType: "pack", offerLabel: "2 weeks unlimited" }, { fromSpecialOffer: true }),
  payment("o2", "ann", "2026-10-05", 9000, { bookingType: "pack", benefit: { title: "10 class pack" } }),
]
const offerInput = {
  studioCurrency: "eur",
  timeZone: "UTC",
  friends: [{ id: "r1", status: "JOINED", joinedAt: day("2026-10-01"), referrer: mary, referred: ann }],
  bookedFriendIds: new Set<string>(),
  payments: offerPayments,
  rewards: [],
  links: { total: 1, createdInPeriod: 1, opensAllTime: 0 },
}
const offerReport = referral.buildReferralReport(offerInput)
assert.equal(offerReport.friends[0].firstPurchase?.label, "Special offer: 2 weeks unlimited", "a special offer is not called a class pack")
const plainReport = referral.buildReferralReport({ ...offerInput, payments: offerPayments.map((row) => ({ ...row, fromSpecialOffer: false })) })
assert.equal(plainReport.friends[0].firstPurchase?.label, "Class pack: 2 weeks unlimited", "before: the same payment read as a class pack")
assert.deepEqual(offerReport.totals, plainReport.totals, "totals are unchanged")
assert.deepEqual(offerReport.totals.purchases, { single: 0, intro: 0, pack: 2, membership: 0 })
assert.equal(
  referral.buildReferralReport({ ...offerInput, payments: [payment("o3", "ann", "2026-10-02", 2500, { bookingType: "pack", offerLabel: "Special offer" }, { fromSpecialOffer: true })] }).friends[0].firstPurchase?.label,
  "Special offer",
  "no doubled label",
)

// The loader reads whether each payment came from a special offer, like loadFriendPayments.
async function testReportLoaderReadsSpecialOffers() {
  const paymentQueries: Array<{ select: Record<string, unknown> }> = []
  const dbPath = require.resolve(join(root, "src", "lib", "db"))
  const stubDb = {
    clientReferral: { findMany: async () => [{ id: "r1", status: "JOINED", joinedAt: day("2026-10-01"), referrer: mary, referred: ann }] },
    clientReferralReward: { findMany: async () => [] },
    clientReferralLink: { aggregate: async () => ({ _count: { _all: 1 }, _sum: { opens: 0 } }), count: async () => 1 },
    booking: { groupBy: async () => [] },
    payment: {
      findMany: async (args: { select: Record<string, unknown> }) => {
        paymentQueries.push(args)
        return [
          { id: "o1", clientId: "ann", status: "SUCCEEDED", origin: "BOOKING", currency: "eur", amount: 2500, amountMinor: 2500, description: null, createdAt: day("2026-10-02"), settledAt: null, bookingSettlementPlan: { bookingType: "pack", offerLabel: "2 weeks unlimited" }, specialOfferRedemption: { id: "sor_1" }, refunds: [] },
          { id: "o2", clientId: "ann", status: "SUCCEEDED", origin: "BOOKING", currency: "eur", amount: 9000, amountMinor: 9000, description: "10 class pack", createdAt: day("2026-10-05"), settledAt: null, bookingSettlementPlan: { bookingType: "pack" }, specialOfferRedemption: null, refunds: [] },
        ]
      },
    },
  }
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { db: stubDb } } as unknown as NodeJS.Module
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loader = require("../../src/lib/referral-reports") as typeof import("../../src/lib/referral-reports")
  const resolved = helpers.resolveOwnerReportRange(params(""), { timeZone: "UTC", now })
  assert.ok(resolved.ok)
  const loaded = await loader.loadReferralReport({ studioId: "studio_1", range: resolved.range, studioCurrency: "eur", timeZone: "UTC" })
  assert.deepEqual(paymentQueries[0].select.specialOfferRedemption, { select: { id: true } })
  assert.equal(loaded.friends[0].firstPurchase?.label, "Special offer: 2 weeks unlimited")
  assert.deepEqual(loaded.totals.purchases, { single: 0, intro: 0, pack: 2, membership: 0 })
  assert.deepEqual(loaded.totals.friendsMoney, { eur: 11500 })
}

assert.doesNotMatch(affiliateRoute, /searchParams\.get\("studioId"\)/)
assert.doesNotMatch(affiliateRoute, /export async function (POST|PUT|PATCH|DELETE)/, "read-only")

for (const loader of ["src/lib/referral-reports.ts", "src/lib/affiliate-reports.ts"]) {
  const source = read(loader)
  assert.doesNotMatch(source, /\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\(/, `${loader} only reads`)
  assert.doesNotMatch(source, /\$queryRaw|\$executeRaw/, `${loader} uses no raw SQL`)
}
const referralLoader = read("src/lib/referral-reports.ts")
assert.match(referralLoader, /where: \{ studioId, joinedAt: period \}/, "friends are this studio's, in the period")
assert.match(referralLoader, /db\.booking\.groupBy/, "bookings are counted in the database")
const affiliateLoader = read("src/lib/affiliate-reports.ts")
assert.match(affiliateLoader, /where: \{ course: \{ studioId \} \}/, "only this studio's course links")
assert.match(affiliateLoader, /db\.vaultEnrollment\.groupBy/, "enrolments are counted in the database")
assert.match(affiliateLoader, /teacher: \{ studioId \}/, "only this studio's teachers' store links")

assert.match(read("src/components/studio/offers/offers-hub.tsx"), /<ReferFriendArea \/>/, "Refer a friend has a Report tab")
assert.match(read("src/app/(dashboard)/studio/vault/page.tsx"), /<AffiliateReport \/>/, "Vault has an Affiliates tab")
assert.doesNotMatch(read("src/lib/owner-report-presets.ts"), /^import /m, "the browser's period list loads no server code")

testReportLoaderReadsSpecialOffers().then(
  () => console.log("Refer a friend + affiliate report checks passed."),
  (error) => {
    console.error(error)
    process.exit(1)
  }
)
