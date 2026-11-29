// Offers & codes, grouped by what the studio is trying to do (balance push, 29 Nov 2026).
// It has its own page, /studio/offers, and Marketing shows a summary that opens it. The section
// keys are the ones old links and bookmarks already use (/studio/marketing?tab=offers&section=...),
// and every old address is sent on to the matching section of the new page.

export const OFFER_SECTION_KEYS = ["welcome", "links", "referrals", "gifts", "codes", "qr"] as const

export type OfferSectionKey = (typeof OFFER_SECTION_KEYS)[number]
export type OfferViewKey = OfferSectionKey | "overview"

/** Where Offers & codes lives. */
export const OFFERS_PATH = "/studio/offers"

/** The address of the Offers page, or of one of its sections. An unknown section opens the overview. */
export function offersPath(section?: string | null): string {
  return (OFFER_SECTION_KEYS as readonly string[]).includes(section || "") ? `${OFFERS_PATH}?section=${section}` : OFFERS_PATH
}

/**
 * Offers used to be a tab of Marketing. Given what follows the "?" of a Marketing address, returns
 * the Offers address an old link or bookmark should be sent on to, or null when it isn't one.
 */
export function offersPathForOldMarketingLink(search: string): string | null {
  const params = new URLSearchParams(search)
  const tab = params.get("tab")
  if (tab === "promotions") return offersPath("codes")
  if (tab === "offers") return offersPath(params.get("section"))
  return null
}

export type OfferSectionInfo = {
  key: OfferSectionKey
  /** The short name on the tab. */
  label: string
  /** What the studio is trying to do, shown on the overview card. */
  goal: string
  blurb: string
  /** Asked once to learn whether this studio has the section (its Features & rules switch). */
  probe?: string
}

export const OFFER_SECTION_INFO: readonly OfferSectionInfo[] = [
  {
    key: "welcome",
    label: "Welcome offer",
    goal: "Welcome new people",
    blurb: "A starter deal first-timers see at checkout.",
  },
  {
    key: "links",
    label: "Special offers",
    goal: "Win people back",
    blurb: "A deal with its own link, for past customers or anyone you send it to.",
  },
  {
    key: "referrals",
    label: "Refer a friend",
    goal: "Get members to bring a friend",
    blurb: "Each member gets a link to share, and a reward when their friend joins.",
    probe: "/api/studio/referrals?probe=1",
  },
  {
    key: "gifts",
    label: "Gift vouchers",
    goal: "Sell classes as a gift",
    blurb: "Customers buy credits for someone else, who gets a link to claim them.",
  },
  {
    key: "codes",
    label: "Discount codes",
    goal: "Give money off with a code",
    blurb: "Codes typed at checkout or sent in a link, including free-class vouchers.",
  },
  {
    key: "qr",
    label: "QR codes",
    goal: "Bring people in from print",
    blurb: "Codes for posters and leaflets that open your booking page, an event or an offer.",
    probe: "/api/studio/qr-codes?probe=1",
  },
]

/** Old links name a section; anything else (or nothing) opens the overview. */
export function resolveOfferView(value: string | null | undefined): OfferViewKey {
  return OFFER_SECTION_KEYS.find((key) => key === value) ?? "overview"
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

export type OfferStatus = { text: string; on: boolean }

/** "On · 3 classes for €45.00" or "Switched off". */
export function welcomeStatus(input: {
  onSale: boolean
  offers: ReadonlyArray<{ label: string; packSize: number; priceLabel: string | null }>
}): OfferStatus {
  const first = input.offers[0]
  if (!first) return { text: "Not set up yet", on: false }
  const what = `${plural(first.packSize, "class", "classes")}${first.priceLabel ? ` for ${first.priceLabel}` : ""}`
  if (!input.onSale) return { text: `Switched off · ${what}`, on: false }
  const more = input.offers.length > 1 ? ` · +${input.offers.length - 1} more` : ""
  return { text: `On · ${what}${more}`, on: true }
}

export function specialOffersStatus(offers: ReadonlyArray<{ state: string; stats?: { used?: number } | null }>): OfferStatus {
  const live = offers.filter((offer) => offer.state === "LIVE")
  if (offers.length === 0) return { text: "No offers yet", on: false }
  const used = offers.reduce((total, offer) => total + (offer.stats?.used || 0), 0)
  if (live.length === 0) return { text: `None live · ${plural(used, "use")} so far`, on: false }
  return { text: `${live.length} live · ${plural(used, "use")} so far`, on: true }
}

export function referralStatus(input: { live: boolean }): OfferStatus {
  return input.live ? { text: "On for members", on: true } : { text: "Not switched on for members", on: false }
}

export function giftStatus(input: { enabled: boolean; giftsSold: number }): OfferStatus {
  const sold = input.giftsSold > 0 ? ` · ${plural(input.giftsSold, "gift")} sold` : ""
  return input.enabled ? { text: `On${sold}`, on: true } : { text: `Off${sold}`, on: false }
}

export function discountCodesStatus(codes: ReadonlyArray<{ active: boolean }>): OfferStatus {
  if (codes.length === 0) return { text: "No codes yet", on: false }
  const active = codes.filter((code) => code.active).length
  const paused = codes.length - active
  return { text: `${active} active${paused > 0 ? ` · ${paused} paused` : ""}`, on: active > 0 }
}

export function qrCodesStatus(codes: ReadonlyArray<{ paused?: boolean }>): OfferStatus {
  if (codes.length === 0) return { text: "No codes yet", on: false }
  const working = codes.filter((code) => !code.paused).length
  const paused = codes.length - working
  return { text: `${working} working${paused > 0 ? ` · ${paused} paused` : ""}`, on: working > 0 }
}
