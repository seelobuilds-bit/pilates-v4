import { db } from "@/lib/db"
import { loadSegmentOfferProducts } from "@/lib/segment-products"
import { buildProductReport, type ProductCatalogueEntry, type ProductType } from "./products"
import { resolveStudioReportRangeFromSearchParams } from "./studio-report-request"
import { resolveStudioReportTimeZone } from "./studio-report-timezone"

const CATALOGUE_TYPES: Record<string, ProductType | undefined> = {
  intro: "intro",
  pack: "pack",
  special: "pack",
  membership: "membership",
}

async function loadProductCatalogue(studioId: string): Promise<ProductCatalogueEntry[]> {
  try {
    const products = await loadSegmentOfferProducts(studioId)
    return products.flatMap((product) => {
      const type = CATALOGUE_TYPES[product.t]
      const names = [...(product.ns || []), ...(product.n ? [product.n] : [])]
      return type && names.length > 0 ? [{ type, names }] : []
    })
  } catch (error) {
    // The type column then falls back to reading the product's name.
    console.warn("Product report catalogue skipped:", error)
    return []
  }
}

/**
 * The Packs and memberships report for one studio (and optionally one
 * location). The period in `searchParams` (days, or startDate and endDate) is
 * read the same way as the main report's.
 */
export async function loadStudioProductReport(args: {
  studioId: string
  locationId: string | null
  searchParams: URLSearchParams
}) {
  const { studioId, locationId, searchParams } = args
  const timeZone = await resolveStudioReportTimeZone(studioId, searchParams)
  const { startDate, reportEndDate } = resolveStudioReportRangeFromSearchParams(searchParams, { timeZone })

  const [grants, membershipPlans, catalogue] = await Promise.all([
    db.clientCreditGrant.findMany({
      where: {
        studioId,
        kind: { in: ["PACK", "MEMBERSHIP"] },
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        kind: true,
        status: true,
        title: true,
        totalCredits: true,
        remainingCredits: true,
        startsAt: true,
        expiresAt: true,
        grantedAt: true,
        amountPaid: true,
        currency: true,
        source: true,
        payment: {
          select: {
            amount: true,
            currency: true,
            status: true,
            refunds: { select: { amountMinor: true, currency: true, status: true } },
          },
        },
        client: { select: { id: true, firstName: true, lastName: true, email: true } },
        location: { select: { id: true, name: true } },
      },
      orderBy: { grantedAt: "desc" },
    }),
    db.clientBookingPlan.findMany({
      where: {
        studioId,
        kind: "MEMBERSHIP",
        ...(locationId ? { locationId } : {}),
      },
      select: {
        id: true,
        kind: true,
        status: true,
        title: true,
        startDate: true,
        endDate: true,
        source: true,
        client: { select: { id: true } },
      },
    }),
    loadProductCatalogue(studioId),
  ])

  return {
    ...buildProductReport({
      grants,
      membershipPlans,
      catalogue,
      period: { startDate, endDate: reportEndDate },
    }),
    period: { startDate: startDate.toISOString(), endDate: reportEndDate.toISOString() },
    generatedAt: new Date().toISOString(),
  }
}
