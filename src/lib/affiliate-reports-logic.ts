import { normalizeCurrencyCode, toMinorCurrencyAmount } from "./currency-minor-units"
import { addMoney, csvDay, moneyCurrencies, percent, toCsv, type MoneyByCurrency } from "./owner-report-helpers"

// Affiliate report (Vault > Affiliates): teachers' affiliate links for online courses and the
// store's TikTok Shop affiliate links. Pure: affiliate-reports.ts reads the rows (counted in the
// database), this file puts them together and makes the CSV files.
//
// What is and isn't recorded (said on the page, never guessed):
// - course link clicks are one running total per link with no dates, so they are "all time";
// - sign-ups and sales come from course enrolments made through a link (dated);
// - commission records (pending / approved / paid) are added automatically for paid course sales
//   through a link since November 2026; older sales only have one if it was added by hand, so an
//   estimate from the commission rate is shown next to them;
// - store links send people to TikTok Shop: no clicks, orders or commission come back to us.

export type VaultAffiliateLinkInput = {
  id: string
  code: string
  isActive: boolean
  createdAt: Date
  clicksAllTime: number
  /** Link's own commission %, else the course's. */
  customCommission: number | null
  teacher: { id: string; name: string; email: string | null }
  course: { id: string; title: string; currency: string; commissionPercent: number }
}

/** Counted in the database for one link. Amounts are in major units, as stored on the rows. */
export type VaultAffiliateLinkCounts = {
  linkId: string
  signUpsInPeriod: number
  signUpsAllTime: number
  salesInPeriod: number
  salesAmountInPeriod: number
}

export type VaultAffiliateSaleCounts = {
  linkId: string
  status: string
  count: number
  saleAmount: number
  commissionAmount: number
}

export type StoreAffiliateLinkInput = {
  id: string
  platform: string
  title: string | null
  code: string | null
  isActive: boolean
  createdAt: Date
  productName: string | null
  teacher: { id: string; name: string; email: string | null }
}

export type CommissionBuckets = { pending: MoneyByCurrency; approved: MoneyByCurrency; paid: MoneyByCurrency }

export type AffiliateLinkRow = {
  id: string
  code: string
  isActive: boolean
  teacherId: string
  teacherName: string
  courseTitle: string
  currency: string
  commissionPercent: number
  clicksAllTime: number
  signUps: number
  sales: number
  money: number
  estimatedCommission: number
  recordedSales: number
  commission: { pending: number; approved: number; paid: number }
  /** Sign-ups ÷ clicks, both all time (clicks have no dates). */
  signUpRateAllTime: number | null
  createdAt: string
}

export type StoreLinkRow = {
  id: string
  platform: string
  title: string
  code: string | null
  isActive: boolean
  teacherId: string
  teacherName: string
  productName: string | null
  createdAt: string
}

export type AffiliateRow = {
  teacherId: string
  name: string
  email: string | null
  courseLinks: number
  storeLinks: number
  clicksAllTime: number
  signUps: number
  sales: number
  money: MoneyByCurrency
  estimatedCommission: MoneyByCurrency
  commission: CommissionBuckets
  signUpRateAllTime: number | null
}

export type AffiliateReport = {
  currency: string
  gaps: string[]
  vault: {
    included: boolean
    totals: {
      links: number
      activeLinks: number
      clicksAllTime: number
      signUps: number
      sales: number
      money: MoneyByCurrency
      estimatedCommission: MoneyByCurrency
      recordedSales: number
      commission: CommissionBuckets
      signUpRateAllTime: number | null
    }
    links: AffiliateLinkRow[]
  }
  store: { included: boolean; links: StoreLinkRow[] }
  affiliates: AffiliateRow[]
}

export const AFFILIATE_REPORT_GAPS = {
  clicks: "Course link clicks are only kept as one running total for each link, with no dates, so clicks and the sign-up rate are for all time, not for the period you picked.",
  commission:
    "Paid course sales through a link now record the commission owed automatically. Sales from before November 2026 only show commission if it was added by hand. The estimated commission uses each link's commission rate.",
  store: "Store affiliate links send people to TikTok Shop. Clicks, orders and commission for them are not sent back to CURRENT, so only the links are listed.",
} as const

function emptyBuckets(): CommissionBuckets {
  return { pending: {}, approved: {}, paid: {} }
}

function bucketFor(status: string): keyof CommissionBuckets | null {
  const value = status.trim().toLowerCase()
  if (value === "pending") return "pending"
  if (value === "approved") return "approved"
  if (value === "paid") return "paid"
  return null
}

export function buildAffiliateReport(input: {
  studioCurrency: string
  vaultIncluded: boolean
  storeIncluded: boolean
  vaultLinks: readonly VaultAffiliateLinkInput[]
  linkCounts: readonly VaultAffiliateLinkCounts[]
  saleCounts: readonly VaultAffiliateSaleCounts[]
  storeLinks: readonly StoreAffiliateLinkInput[]
}): AffiliateReport {
  const countsByLink = new Map(input.linkCounts.map((row) => [row.linkId, row]))
  const salesByLink = new Map<string, VaultAffiliateSaleCounts[]>()
  for (const row of input.saleCounts) salesByLink.set(row.linkId, [...(salesByLink.get(row.linkId) || []), row])

  const affiliates = new Map<string, AffiliateRow & { signUpsAllTime: number }>()
  const affiliateFor = (teacher: { id: string; name: string; email: string | null }) => {
    const existing = affiliates.get(teacher.id)
    if (existing) return existing
    const created = {
      teacherId: teacher.id,
      name: teacher.name,
      email: teacher.email,
      courseLinks: 0,
      storeLinks: 0,
      clicksAllTime: 0,
      signUps: 0,
      sales: 0,
      money: {},
      estimatedCommission: {},
      commission: emptyBuckets(),
      signUpRateAllTime: null,
      signUpsAllTime: 0,
    }
    affiliates.set(teacher.id, created)
    return created
  }

  const totals: AffiliateReport["vault"]["totals"] = {
    links: 0,
    activeLinks: 0,
    clicksAllTime: 0,
    signUps: 0,
    sales: 0,
    money: {},
    estimatedCommission: {},
    recordedSales: 0,
    commission: emptyBuckets(),
    signUpRateAllTime: null,
  }
  let signUpsAllTime = 0

  const links: AffiliateLinkRow[] = []
  for (const link of input.vaultIncluded ? input.vaultLinks : []) {
    const currency = normalizeCurrencyCode(link.course.currency)
    const counts = countsByLink.get(link.id)
    const rate = Number.isFinite(link.customCommission ?? NaN) ? (link.customCommission as number) : link.course.commissionPercent
    const commissionPercent = Number.isFinite(rate) ? Math.max(0, rate) : 0
    const money = toMinorCurrencyAmount(counts?.salesAmountInPeriod || 0, currency)
    const estimatedCommission = Math.round((money * commissionPercent) / 100)
    const commission = { pending: 0, approved: 0, paid: 0 }
    let recordedSales = 0
    for (const sale of salesByLink.get(link.id) || []) {
      const bucket = bucketFor(sale.status)
      if (!bucket) continue
      recordedSales += sale.count
      commission[bucket] += toMinorCurrencyAmount(sale.commissionAmount, currency)
    }
    const clicks = Math.max(0, link.clicksAllTime || 0)
    const row: AffiliateLinkRow = {
      id: link.id,
      code: link.code,
      isActive: link.isActive,
      teacherId: link.teacher.id,
      teacherName: link.teacher.name,
      courseTitle: link.course.title,
      currency,
      commissionPercent,
      clicksAllTime: clicks,
      signUps: counts?.signUpsInPeriod || 0,
      sales: counts?.salesInPeriod || 0,
      money,
      estimatedCommission,
      recordedSales,
      commission,
      signUpRateAllTime: percent(counts?.signUpsAllTime || 0, clicks),
      createdAt: link.createdAt.toISOString(),
    }
    links.push(row)

    totals.links += 1
    if (link.isActive) totals.activeLinks += 1
    totals.clicksAllTime += clicks
    totals.signUps += row.signUps
    totals.sales += row.sales
    totals.recordedSales += recordedSales
    signUpsAllTime += counts?.signUpsAllTime || 0
    addMoney(totals.money, currency, money)
    addMoney(totals.estimatedCommission, currency, estimatedCommission)
    for (const bucket of ["pending", "approved", "paid"] as const) addMoney(totals.commission[bucket], currency, commission[bucket])

    const affiliate = affiliateFor(link.teacher)
    affiliate.courseLinks += 1
    affiliate.clicksAllTime += clicks
    affiliate.signUps += row.signUps
    affiliate.sales += row.sales
    affiliate.signUpsAllTime += counts?.signUpsAllTime || 0
    addMoney(affiliate.money, currency, money)
    addMoney(affiliate.estimatedCommission, currency, estimatedCommission)
    for (const bucket of ["pending", "approved", "paid"] as const) addMoney(affiliate.commission[bucket], currency, commission[bucket])
  }
  totals.signUpRateAllTime = percent(signUpsAllTime, totals.clicksAllTime)

  const storeLinks: StoreLinkRow[] = (input.storeIncluded ? input.storeLinks : []).map((link) => {
    affiliateFor(link.teacher).storeLinks += 1
    return {
      id: link.id,
      platform: link.platform === "TIKTOK_SHOP" ? "TikTok Shop" : link.platform,
      title: link.title?.trim() || link.productName || "Store link",
      code: link.code,
      isActive: link.isActive,
      teacherId: link.teacher.id,
      teacherName: link.teacher.name,
      productName: link.productName,
      createdAt: link.createdAt.toISOString(),
    }
  })

  const studioCurrency = normalizeCurrencyCode(input.studioCurrency)
  const affiliateRows: AffiliateRow[] = [...affiliates.values()]
    .map(({ signUpsAllTime: own, ...row }) => ({ ...row, signUpRateAllTime: percent(own, row.clicksAllTime) }))
    .sort(
      (a, b) =>
        (b.money[studioCurrency] || 0) - (a.money[studioCurrency] || 0) ||
        b.sales - a.sales ||
        b.signUps - a.signUps ||
        b.clicksAllTime - a.clicksAllTime ||
        a.name.localeCompare(b.name)
    )

  links.sort((a, b) => b.money - a.money || b.sales - a.sales || b.signUps - a.signUps || b.clicksAllTime - a.clicksAllTime || a.teacherName.localeCompare(b.teacherName))

  const gaps: string[] = []
  if (input.vaultIncluded && links.length > 0) {
    gaps.push(AFFILIATE_REPORT_GAPS.clicks)
    gaps.push(AFFILIATE_REPORT_GAPS.commission)
  }
  if (input.storeIncluded && storeLinks.length > 0) gaps.push(AFFILIATE_REPORT_GAPS.store)

  return {
    currency: studioCurrency,
    gaps,
    vault: { included: input.vaultIncluded, totals, links },
    store: { included: input.storeIncluded, links: storeLinks },
    affiliates: affiliateRows,
  }
}

function moneyHeaders(label: string, currencies: readonly string[]) {
  return currencies.map((currency) => `${label} (${currency.toUpperCase()})`)
}

function moneyCells(money: MoneyByCurrency, currencies: readonly string[]) {
  return currencies.map((currency) => ({ amount: money[currency] || 0, currency }))
}

export function affiliatesCsv(report: Pick<AffiliateReport, "currency" | "affiliates">) {
  const currencies = moneyCurrencies(
    report.currency,
    report.affiliates.flatMap((row) => [row.money, row.estimatedCommission, row.commission.pending, row.commission.approved, row.commission.paid])
  )
  return toCsv(
    [
      "Affiliate",
      "Email",
      "Course links",
      "Store links",
      "Clicks (all time)",
      "Sign-ups",
      "Sales",
      ...moneyHeaders("Money taken", currencies),
      ...moneyHeaders("Estimated commission", currencies),
      ...moneyHeaders("Commission owed (recorded)", currencies),
      ...moneyHeaders("Commission approved (recorded)", currencies),
      ...moneyHeaders("Commission paid (recorded)", currencies),
      "Sign-up rate % (all time)",
    ],
    report.affiliates.map((row) => [
      row.name,
      row.email,
      row.courseLinks,
      row.storeLinks,
      row.courseLinks ? row.clicksAllTime : "Not recorded",
      row.courseLinks ? row.signUps : "Not recorded",
      row.courseLinks ? row.sales : "Not recorded",
      ...moneyCells(row.money, currencies),
      ...moneyCells(row.estimatedCommission, currencies),
      ...moneyCells(row.commission.pending, currencies),
      ...moneyCells(row.commission.approved, currencies),
      ...moneyCells(row.commission.paid, currencies),
      row.signUpRateAllTime,
    ])
  )
}

export function affiliateLinksCsv(report: Pick<AffiliateReport, "vault" | "store">, options: { timeZone: string }) {
  const header = [
    "Kind",
    "Affiliate",
    "Course or product",
    "Code",
    "Active",
    "Currency",
    "Commission %",
    "Clicks (all time)",
    "Sign-ups",
    "Sales",
    "Money taken",
    "Estimated commission",
    "Commission owed (recorded)",
    "Commission approved (recorded)",
    "Commission paid (recorded)",
    "Sign-up rate % (all time)",
    "Created",
  ]
  const rows = [
    ...report.vault.links.map((link) => [
      "Course link",
      link.teacherName,
      link.courseTitle,
      link.code,
      link.isActive ? "Yes" : "No",
      link.currency.toUpperCase(),
      link.commissionPercent,
      link.clicksAllTime,
      link.signUps,
      link.sales,
      { amount: link.money, currency: link.currency },
      { amount: link.estimatedCommission, currency: link.currency },
      { amount: link.commission.pending, currency: link.currency },
      { amount: link.commission.approved, currency: link.currency },
      { amount: link.commission.paid, currency: link.currency },
      link.signUpRateAllTime,
      csvDay(link.createdAt, options.timeZone),
    ]),
    ...report.store.links.map((link) => [
      `Store link (${link.platform})`,
      link.teacherName,
      link.title,
      link.code,
      link.isActive ? "Yes" : "No",
      "",
      "",
      "Not recorded",
      "Not recorded",
      "Not recorded",
      "Not recorded",
      "Not recorded",
      "Not recorded",
      "Not recorded",
      "Not recorded",
      "",
      csvDay(link.createdAt, options.timeZone),
    ]),
  ]
  return toCsv(header, rows)
}
