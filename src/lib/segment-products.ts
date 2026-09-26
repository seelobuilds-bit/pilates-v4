// The product list for the "Bought a product" group rule: everything a studio
// sells, plus names found in its paid history so renamed or retired products
// can still be picked. Modelled on loadStudioMembershipCatalogue.

import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getBookingFlowOffers, resolveClassBookingFlowForLocation, type BookingFlowMode } from "@/lib/booking-flow-config"
import {
  classifyCustomerPurchase,
  normalizeProductName,
  segmentProductKey,
  type SegmentProduct,
  type SegmentProductType,
} from "@/lib/segment-purchases"

export type SegmentProductOption = {
  /** segmentProductKey(product): the picker's option value. */
  value: string
  product: SegmentProduct
  label: string
  group: string
  detail: string | null
}

const GROUPS: Record<SegmentProductType, { title: string; order: number }> = {
  intro: { title: "Intro offers", order: 0 },
  pack: { title: "Class packs", order: 1 },
  membership: { title: "Memberships", order: 2 },
  special: { title: "Special offers", order: 3 },
  gift: { title: "Gift vouchers", order: 4 },
  single: { title: "Drop-in classes", order: 5 },
}

const MODES: Array<[BookingFlowMode, SegmentProductType]> = [
  ["intro", "intro"],
  ["pack", "pack"],
  ["recurring", "membership"],
]

function isMissingTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

type Draft = { product: SegmentProduct; label: string; places: Set<string>; note: string | null }

export async function loadSegmentProductCatalogue(studioId: string): Promise<SegmentProductOption[]> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      appConfig: { select: { bookingFlowConfig: true } },
      locations: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } },
      classTypes: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, bookingFlowConfig: true } },
    },
  })
  if (!studio) return []

  const drafts: Draft[] = []
  const findDraft = (type: SegmentProductType, id: string | null, name: string | null) =>
    drafts.find(
      (draft) =>
        draft.product.t === type &&
        ((id && draft.product.id === id) || (name && normalizeProductName(draft.label) === normalizeProductName(name)))
    )

  // 1. The booking-flow catalogue: every location, with and without each class type's own override.
  const classOverrides: Array<unknown> = [null, ...studio.classTypes.map((classType) => classType.bookingFlowConfig)]
  const locations = studio.locations.length > 0 ? studio.locations : [{ id: "", name: "" }]
  for (const location of locations) {
    for (const classOverride of classOverrides) {
      const flow = resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride,
        locationId: location.id || null,
        locationName: location.name || null,
      })
      for (const [mode, type] of MODES) {
        if (!flow.enabledModes.includes(mode)) continue
        for (const offer of getBookingFlowOffers(flow, mode)) {
          if (!offer?.id || !offer.label) continue
          const existing = findDraft(type, offer.id, offer.label)
          if (existing) {
            if (location.name) existing.places.add(location.name)
            continue
          }
          drafts.push({
            product: { t: type, id: offer.id, n: offer.label },
            label: offer.label,
            places: new Set(location.name ? [location.name] : []),
            note: null,
          })
        }
      }
    }
  }

  // 2. Special offer links (the table arrives with the special-offers SQL).
  try {
    const offers = await db.specialOffer.findMany({
      where: { studioId },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, endedAt: true, endsAt: true },
    })
    const now = Date.now()
    for (const offer of offers) {
      const ended = Boolean(offer.endedAt || (offer.endsAt && offer.endsAt.getTime() < now))
      drafts.push({ product: { t: "special", id: offer.id, n: offer.name }, label: offer.name, places: new Set(), note: ended ? "Ended" : "Special offer link" })
    }
  } catch (error) {
    if (!isMissingTable(error)) throw error
  }

  // 3. Gift vouchers (any, and each gifted offer bought so far) and drop-in classes.
  drafts.push({ product: { t: "gift" }, label: "Any gift voucher", places: new Set(), note: "Bought as a gift for someone" })
  const gifts = await db.giftPurchase.findMany({
    where: { studioId, status: { notIn: ["REFUNDED", "VOID", "PENDING_PAYMENT"] } },
    distinct: ["offerId"],
    select: { offerId: true, offerLabel: true },
  })
  for (const gift of gifts) {
    if (!gift.offerId || findDraft("gift", gift.offerId, null)) continue
    drafts.push({ product: { t: "gift", id: gift.offerId, n: gift.offerLabel }, label: `Gift voucher: ${gift.offerLabel}`, places: new Set(), note: null })
  }
  drafts.push({ product: { t: "single" }, label: "Any drop-in class", places: new Set(), note: "A single class bought on its own" })

  // 4. Names from paid history, so renamed or retired products can still be picked.
  const history = await db.$queryRaw<
    Array<{ bookingType: string | null; kind: string | null; purchaseKind: string | null; action: string | null; offerId: string | null; name: string | null }>
  >`
    SELECT DISTINCT
           "bookingSettlementPlan"->>'bookingType' AS "bookingType",
           "bookingSettlementPlan"->>'kind' AS "kind",
           "bookingSettlementPlan"->>'purchaseKind' AS "purchaseKind",
           "bookingSettlementPlan"->>'action' AS "action",
           "bookingSettlementPlan"->>'offerId' AS "offerId",
           COALESCE("bookingSettlementPlan"->'benefit'->>'title', "bookingSettlementPlan"->>'offerLabel') AS "name"
    FROM "Payment"
    WHERE "studioId" = ${studioId}
      AND "status"::text IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
      AND "bookingSettlementPlan" IS NOT NULL
  `
  for (const row of history) {
    const kind = classifyCustomerPurchase({ status: "SUCCEEDED", ...row })
    if (!kind || kind === "gift" || kind === "single") continue
    if (row.offerId?.startsWith("special-offer:")) continue
    const name = row.name?.trim() || null
    if (!name && !row.offerId) continue
    const existing = findDraft(kind, row.offerId, name)
    if (existing) {
      // A book-and-pay purchase and a credit purchase of the same offer: one product, matched by id and name.
      if (!existing.product.id && row.offerId) existing.product = { ...existing.product, id: row.offerId }
      continue
    }
    drafts.push({
      product: { t: kind, id: row.offerId || null, n: name },
      label: name || row.offerId || "Product",
      places: new Set(),
      note: "No longer on sale, or renamed",
    })
  }

  return drafts
    .sort(
      (left, right) =>
        GROUPS[left.product.t].order - GROUPS[right.product.t].order ||
        left.label.localeCompare(right.label, undefined, { numeric: true })
    )
    .map((draft) => ({
      value: segmentProductKey(draft.product),
      product: draft.product,
      label: draft.label,
      group: GROUPS[draft.product.t].title,
      detail: draft.note || (draft.places.size > 0 ? [...draft.places].join(", ") : null),
    }))
}
