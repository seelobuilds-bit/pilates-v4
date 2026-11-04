import { db } from "./db"
import type { OwnerReportRange } from "./owner-report-helpers"
import { buildAffiliateReport, type StoreAffiliateLinkInput, type VaultAffiliateLinkInput } from "./affiliate-reports-logic"

// Loads the Affiliate report for one studio and one period. Read-only; every number is counted
// in the database per link (groupBy), and only this studio's links are looked at.

const ID_CHUNK = 1000

function chunk<T>(values: readonly T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size))
  return chunks
}

function teacherName(user: { firstName: string | null; lastName: string | null; email?: string | null } | null) {
  const name = [user?.firstName, user?.lastName].map((part) => (part || "").trim()).filter(Boolean).join(" ")
  return name || user?.email || "Teacher"
}

export async function loadAffiliateReport(input: {
  studioId: string
  range: OwnerReportRange
  studioCurrency: string
  vaultIncluded: boolean
  storeIncluded: boolean
}) {
  const { studioId, range } = input
  const period = { gte: range.start, lt: range.end }
  const teacherSelect = { select: { id: true, user: { select: { firstName: true, lastName: true, email: true } } } } as const

  const [vaultLinkRows, store] = await Promise.all([
    input.vaultIncluded
      ? db.vaultAffiliateLink.findMany({
          where: { course: { studioId } },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            code: true,
            isActive: true,
            createdAt: true,
            clicks: true,
            customCommission: true,
            teacher: teacherSelect,
            course: { select: { id: true, title: true, currency: true, affiliateCommission: true } },
          },
        })
      : Promise.resolve([]),
    input.storeIncluded ? db.studioStore.findUnique({ where: { studioId }, select: { id: true } }) : Promise.resolve(null),
  ])

  const linkIds = vaultLinkRows.map((link) => link.id)
  const counts = new Map<string, { signUpsInPeriod: number; signUpsAllTime: number; salesInPeriod: number; salesAmountInPeriod: number }>()
  const countFor = (linkId: string) => {
    const existing = counts.get(linkId)
    if (existing) return existing
    const created = { signUpsInPeriod: 0, signUpsAllTime: 0, salesInPeriod: 0, salesAmountInPeriod: 0 }
    counts.set(linkId, created)
    return created
  }
  const saleCounts: Array<{ linkId: string; status: string; count: number; saleAmount: number; commissionAmount: number }> = []

  for (const ids of chunk(linkIds, ID_CHUNK)) {
    const [inPeriod, allTime, sales, records] = await Promise.all([
      db.vaultEnrollment.groupBy({
        by: ["affiliateLinkId"],
        where: { affiliateLinkId: { in: ids }, enrolledAt: period },
        _count: { _all: true },
      }),
      db.vaultEnrollment.groupBy({
        by: ["affiliateLinkId"],
        where: { affiliateLinkId: { in: ids } },
        _count: { _all: true },
      }),
      db.vaultEnrollment.groupBy({
        by: ["affiliateLinkId"],
        where: { affiliateLinkId: { in: ids }, paidAt: period, paidAmount: { gt: 0 } },
        _count: { _all: true },
        _sum: { paidAmount: true },
      }),
      db.vaultAffiliateSale.groupBy({
        by: ["affiliateLinkId", "status"],
        where: { affiliateLinkId: { in: ids }, createdAt: period },
        _count: { _all: true },
        _sum: { saleAmount: true, commissionAmount: true },
      }),
    ])
    for (const row of inPeriod) if (row.affiliateLinkId) countFor(row.affiliateLinkId).signUpsInPeriod = row._count._all
    for (const row of allTime) if (row.affiliateLinkId) countFor(row.affiliateLinkId).signUpsAllTime = row._count._all
    for (const row of sales) {
      if (!row.affiliateLinkId) continue
      const entry = countFor(row.affiliateLinkId)
      entry.salesInPeriod = row._count._all
      entry.salesAmountInPeriod = row._sum.paidAmount || 0
    }
    for (const row of records) {
      saleCounts.push({
        linkId: row.affiliateLinkId,
        status: row.status,
        count: row._count._all,
        saleAmount: row._sum.saleAmount || 0,
        commissionAmount: row._sum.commissionAmount || 0,
      })
    }
  }

  const storeLinkRows = store
    ? await db.studioStoreAffiliateLink.findMany({
        where: { storeId: store.id, teacher: { studioId } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          platform: true,
          title: true,
          affiliateCode: true,
          isActive: true,
          createdAt: true,
          teacher: teacherSelect,
          studioProduct: { select: { customTitle: true, product: { select: { name: true } } } },
        },
      })
    : []

  const vaultLinks: VaultAffiliateLinkInput[] = vaultLinkRows.map((link) => ({
    id: link.id,
    code: link.code,
    isActive: link.isActive,
    createdAt: link.createdAt,
    clicksAllTime: link.clicks,
    customCommission: link.customCommission,
    teacher: { id: link.teacher.id, name: teacherName(link.teacher.user), email: link.teacher.user?.email || null },
    course: { id: link.course.id, title: link.course.title, currency: link.course.currency, commissionPercent: link.course.affiliateCommission },
  }))
  const storeLinks: StoreAffiliateLinkInput[] = storeLinkRows.map((link) => ({
    id: link.id,
    platform: link.platform,
    title: link.title,
    code: link.affiliateCode,
    isActive: link.isActive,
    createdAt: link.createdAt,
    productName: link.studioProduct?.customTitle?.trim() || link.studioProduct?.product.name || null,
    teacher: { id: link.teacher.id, name: teacherName(link.teacher.user), email: link.teacher.user?.email || null },
  }))

  return buildAffiliateReport({
    studioCurrency: input.studioCurrency,
    vaultIncluded: input.vaultIncluded,
    storeIncluded: input.storeIncluded,
    vaultLinks,
    linkCounts: [...counts.entries()].map(([linkId, value]) => ({ linkId, ...value })),
    saleCounts,
    storeLinks,
  })
}
