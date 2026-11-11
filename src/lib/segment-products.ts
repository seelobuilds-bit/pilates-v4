// The product list for the "Bought a product" group rule: everything a studio
// sells, plus names found in its paid history so renamed or retired products
// can still be picked. Modelled on loadStudioMembershipCatalogue.
//
// One option can stand for several ids and names: the same offer copied into a
// location's own settings keeps its id but may keep an older name, and
// book-and-pay purchases only store the name. Every id and name merged into an
// option is saved in the rule, so no buyer is missed.

import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getBookingFlowOffers, parseStudioBookingFlowConfig, resolveClassBookingFlowForLocation, type BookingFlowMode } from "@/lib/booking-flow-config"
import { isMissingSpecialOfferTable } from "@/lib/special-offers"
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

type Draft = {
  type: SegmentProductType
  label: string
  ids: Set<string>
  names: Map<string, string>
  places: Set<string>
  note: string | null
}

type HistoryRow = {
  bookingType: string | null
  kind: string | null
  purchaseKind: string | null
  action: string | null
  offerId: string | null
  name: string | null
}

export type SegmentProductCatalogueSource = {
  bookingFlowConfig: unknown
  locations: Array<{ id: string; name: string }>
  classOverrides: unknown[]
  specialOffers: Array<{ id: string; name: string; ended: boolean }>
  gifts: Array<{ offerId: string; offerLabel: string }>
  history: HistoryRow[]
}

/** Pure: build the picker options from what the studio sells and what it has sold. */
export function buildSegmentProductOptions(source: SegmentProductCatalogueSource): SegmentProductOption[] {
  const drafts: Draft[] = []
  // An id match wins over a name match, so a name later reused by a different offer
  // never pulls the old offer's id into the new one.
  const findDraft = (type: SegmentProductType, id: string | null, name: string | null) => {
    const key = normalizeProductName(name)
    return (
      (id ? drafts.find((draft) => draft.type === type && draft.ids.has(id)) : undefined) ||
      (key ? drafts.find((draft) => draft.type === type && draft.names.has(key)) : undefined)
    )
  }
  const addName = (draft: Draft, name: string | null) => {
    const key = normalizeProductName(name)
    if (key && name && !draft.names.has(key)) draft.names.set(key, name.trim())
  }

  // 1. The booking-flow catalogue: every location, with and without each class type's own override.
  const classOverrides: unknown[] = [null, ...source.classOverrides]
  const locations = source.locations.length > 0 ? source.locations : [{ id: "", name: "" }]
  for (const location of locations) {
    for (const classOverride of classOverrides) {
      const flow = resolveClassBookingFlowForLocation({
        studioConfig: source.bookingFlowConfig,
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
            existing.ids.add(offer.id)
            addName(existing, offer.label)
            if (location.name) existing.places.add(location.name)
            continue
          }
          const draft: Draft = { type, label: offer.label, ids: new Set([offer.id]), names: new Map(), places: new Set(), note: null }
          addName(draft, offer.label)
          if (location.name) draft.places.add(location.name)
          drafts.push(draft)
        }
      }
    }
  }

  // 1b. A location's saved copy of an offer can carry an older name (it is a snapshot from when the
  // location's own price was set). Customers there were sold it under that name, so it joins the same product.
  const savedOverrides = parseStudioBookingFlowConfig(source.bookingFlowConfig).normal.locationOverrides ?? []
  for (const override of savedOverrides) {
    const copies = { intro: override.introOffers, pack: override.packOffers, membership: override.subscriptionOffers }
    for (const [type, offers] of Object.entries(copies) as Array<[SegmentProductType, Array<{ id: string; label: string }> | null | undefined]>) {
      for (const offer of offers ?? []) {
        if (!offer?.id || !offer.label) continue
        const existing = drafts.find((draft) => draft.type === type && draft.ids.has(offer.id))
        if (existing) addName(existing, offer.label)
      }
    }
  }

  // 2. Special offer links. (Their own purchases are left out of the history below.)
  for (const offer of source.specialOffers) {
    const draft: Draft = {
      type: "special",
      label: offer.name,
      ids: new Set([offer.id]),
      names: new Map(),
      places: new Set(),
      note: offer.ended ? "Ended" : "Special offer link",
    }
    addName(draft, offer.name)
    drafts.push(draft)
  }

  // "Any intro offer" and "Any class pack": the ready-made "Just finished their intro offer" group
  // uses the first, and "Used up a product" rules often mean any pack at all.
  drafts.push({ type: "intro", label: "Any intro offer", ids: new Set(), names: new Map(), places: new Set(), note: "Every intro offer, whatever its name" })
  drafts.push({ type: "pack", label: "Any class pack", ids: new Set(), names: new Map(), places: new Set(), note: "Every class pack, not special offers" })

  // 3. Gift vouchers (any, and each gifted offer bought so far) and drop-in classes.
  drafts.push({ type: "gift", label: "Any gift voucher", ids: new Set(), names: new Map(), places: new Set(), note: "Bought as a gift for someone" })
  for (const gift of source.gifts) {
    if (!gift.offerId) continue
    const existing = drafts.find((draft) => draft.type === "gift" && draft.ids.has(gift.offerId))
    if (existing) {
      addName(existing, gift.offerLabel)
      continue
    }
    const draft: Draft = { type: "gift", label: `Gift voucher: ${gift.offerLabel}`, ids: new Set([gift.offerId]), names: new Map(), places: new Set(), note: null }
    addName(draft, gift.offerLabel)
    drafts.push(draft)
  }
  drafts.push({ type: "single", label: "Any drop-in class", ids: new Set(), names: new Map(), places: new Set(), note: "A single class bought on its own" })

  // 4. Names from paid history, so renamed or retired products can still be picked.
  for (const row of source.history) {
    const kind = classifyCustomerPurchase({ status: "SUCCEEDED", ...row })
    if (!kind || kind === "gift" || kind === "single") continue
    if (row.offerId?.startsWith("special-offer:")) continue
    const name = row.name?.trim() || null
    if (!name && !row.offerId) continue
    const existing = findDraft(kind, row.offerId, name)
    if (existing) {
      // A book-and-pay purchase and a credit purchase of the same offer: one product, every id and name kept.
      if (row.offerId) existing.ids.add(row.offerId)
      addName(existing, name)
      continue
    }
    const draft: Draft = {
      type: kind,
      label: name || row.offerId || "Product",
      ids: new Set(row.offerId ? [row.offerId] : []),
      names: new Map(),
      places: new Set(),
      note: "No longer on sale, or renamed",
    }
    addName(draft, name)
    drafts.push(draft)
  }

  // "Any …" options come first in their group.
  const isAny = (draft: Draft) => draft.ids.size === 0 && draft.names.size === 0
  return drafts
    .sort(
      (left, right) =>
        GROUPS[left.type].order - GROUPS[right.type].order ||
        Number(isAny(right)) - Number(isAny(left)) ||
        left.label.localeCompare(right.label, undefined, { numeric: true })
    )
    .map((draft) => {
      const ids = [...draft.ids]
      const ns = [...draft.names.values()]
      const product: SegmentProduct = {
        t: draft.type,
        id: ids[0] || null,
        n: draft.label.startsWith("Gift voucher: ") ? ns[0] || null : draft.label,
        ...(ids.length > 0 ? { ids } : {}),
        ...(ns.length > 0 ? { ns } : {}),
      }
      if (ids.length === 0 && ns.length === 0) {
        product.n = null
      }
      return {
        value: segmentProductKey(product),
        product,
        label: draft.label,
        group: GROUPS[draft.type].title,
        detail: draft.note || (draft.places.size > 0 ? [...draft.places].join(", ") : null),
      }
    })
}

async function loadCatalogueSource(studioId: string, options: { history: boolean }): Promise<SegmentProductCatalogueSource | null> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      appConfig: { select: { bookingFlowConfig: true } },
      locations: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } },
      classTypes: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, bookingFlowConfig: true } },
    },
  })
  if (!studio) return null

  // Special offer links (the tables arrive with the special-offers SQL).
  let specialOffers: SegmentProductCatalogueSource["specialOffers"] = []
  let specialOfferTablesReady = true
  try {
    const offers = await db.specialOffer.findMany({
      where: { studioId },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, endedAt: true, endsAt: true },
    })
    const now = Date.now()
    specialOffers = offers.map((offer) => ({
      id: offer.id,
      name: offer.name,
      ended: Boolean(offer.endedAt || (offer.endsAt && offer.endsAt.getTime() < now)),
    }))
  } catch (error) {
    if (!isMissingSpecialOfferTable(error)) throw error
    specialOfferTablesReady = false
  }

  const gifts = await db.giftPurchase.findMany({
    where: { studioId, status: { notIn: ["REFUNDED", "VOID", "PENDING_PAYMENT"] } },
    distinct: ["offerId"],
    orderBy: { offerId: "asc" },
    select: { offerId: true, offerLabel: true },
  })

  let history: HistoryRow[] = []
  if (options.history) {
    // Paid history, leaving out special offer purchases (book-and-pay plans carry no offer id,
    // only the offer's name, which would otherwise look like a retired class pack).
    const withoutSpecialOffers = specialOfferTablesReady
      ? Prisma.sql`AND NOT EXISTS (SELECT 1 FROM "SpecialOfferRedemption" r WHERE r."paymentId" = p."id")`
      : Prisma.empty
    history = await db.$queryRaw<HistoryRow[]>`
      SELECT DISTINCT
             p."bookingSettlementPlan"->>'bookingType' AS "bookingType",
             p."bookingSettlementPlan"->>'kind' AS "kind",
             p."bookingSettlementPlan"->>'purchaseKind' AS "purchaseKind",
             p."bookingSettlementPlan"->>'action' AS "action",
             p."bookingSettlementPlan"->>'offerId' AS "offerId",
             COALESCE(p."bookingSettlementPlan"->'benefit'->>'title', p."bookingSettlementPlan"->>'offerLabel') AS "name"
      FROM "Payment" p
      WHERE p."studioId" = ${studioId}
        AND p."status"::text IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
        AND p."bookingSettlementPlan" IS NOT NULL
        ${withoutSpecialOffers}
      ORDER BY "bookingType", "kind", "offerId", "name"
    `
  }

  return {
    bookingFlowConfig: studio.appConfig?.bookingFlowConfig,
    locations: studio.locations,
    classOverrides: studio.classTypes.map((classType) => classType.bookingFlowConfig),
    specialOffers,
    gifts,
    history,
  }
}

/** The picker's list: today's offers plus names found in paid history. */
export async function loadSegmentProductCatalogue(studioId: string): Promise<SegmentProductOption[]> {
  const source = await loadCatalogueSource(studioId, { history: true })
  return source ? buildSegmentProductOptions(source) : []
}

// Group checks run on every sign-up and booking, so today's offers are kept for a
// short while per studio instead of being rebuilt for each check.
const OFFER_PRODUCTS_TTL_MS = 60 * 1000
const offerProductsCache = new Map<string, { at: number; products: SegmentProduct[] }>()

export function clearSegmentOfferProductsCache() {
  offerProductsCache.clear()
}

/**
 * Today's offers only (booking flow, special offers, gift offers): what a saved
 * "Bought a product" rule is widened with when a group is checked. Renames and
 * new ids come from settings, so the paid-history scan is not needed here.
 */
export async function loadSegmentOfferProducts(studioId: string): Promise<SegmentProduct[]> {
  const cached = offerProductsCache.get(studioId)
  if (cached && Date.now() - cached.at < OFFER_PRODUCTS_TTL_MS) return cached.products
  const source = await loadCatalogueSource(studioId, { history: false })
  const products = source ? buildSegmentProductOptions(source).map((option) => option.product) : []
  offerProductsCache.set(studioId, { at: Date.now(), products })
  return products
}
