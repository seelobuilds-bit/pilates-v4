"use client"

import { useEffect, useState } from "react"
import { Gift, HeartHandshake, LayoutGrid, Link2, QrCode, Sparkles, Tag, type LucideIcon } from "lucide-react"
import { OFFER_SECTION_INFO, resolveOfferView, type OfferSectionKey, type OfferViewKey } from "@/lib/offers-overview"
import { GiftCreditSettings } from "@/components/studio/gift-credit-settings"
import { DiscountCodesSection } from "./discount-codes-section"
import { OffersOverview } from "./offers-overview"
import { QrCodesSection } from "./qr-codes-section"
import { ReferFriendArea } from "./refer-friend-area"
import { SpecialOfferLinksSection } from "./special-offer-links-section"
import { WelcomeOfferSection } from "./welcome-offer-section"

// Marketing > Offers: every way a studio sells for less, in one place, grouped by what the studio
// is trying to do. It opens on an overview of what's live. The old Promotions, Offers and Gifts
// addresses (and ?tab=promotions / ?tab=offers&section=...) all land here, on the matching section.

const SECTION_ICONS: Record<OfferSectionKey, LucideIcon> = {
  welcome: Sparkles,
  links: Link2,
  referrals: HeartHandshake,
  gifts: Gift,
  codes: Tag,
  qr: QrCode,
}

export const OFFER_SECTIONS = OFFER_SECTION_INFO.map((section) => ({ ...section, icon: SECTION_ICONS[section.key] }))

export { resolveOfferView, type OfferSectionKey }

// Give it a key that changes with initialSection to reopen on a different section.
export function OffersHub({ initialSection }: { initialSection?: string | null }) {
  const [view, setView] = useState<OfferViewKey>(() => resolveOfferView(initialSection))
  const [switchedOn, setSwitchedOn] = useState<Partial<Record<OfferSectionKey, boolean>>>({})

  useEffect(() => {
    let cancelled = false
    for (const item of OFFER_SECTION_INFO) {
      if (!item.probe) continue
      void fetch(item.probe, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : { enabled: false }))
        .then((data) => {
          if (cancelled) return
          const enabled = data?.enabled === true
          setSwitchedOn((current) => ({ ...current, [item.key]: enabled }))
          // An old link to a section this studio doesn't have opens the overview instead.
          if (!enabled) setView((current) => (current === item.key ? "overview" : current))
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [])

  const visibleSections = OFFER_SECTIONS.filter((item) => !item.probe || switchedOn[item.key] === true)

  function choose(next: OfferViewKey) {
    setView(next)
    // Keep the section in the address so a refresh or a shared link opens the same place.
    const url = new URL(window.location.href)
    url.searchParams.set("tab", "offers")
    if (next === "overview") url.searchParams.delete("section")
    else url.searchParams.set("section", next)
    window.history.replaceState(window.history.state, "", url.toString())
  }

  const tabs: Array<{ key: OfferViewKey; label: string; icon: LucideIcon }> = [
    { key: "overview", label: "Overview", icon: LayoutGrid },
    ...visibleSections.map(({ key, label, icon }) => ({ key, label, icon })),
  ]

  return (
    <div className="space-y-6">
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible" role="tablist" aria-label="Offers">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            data-testid={`offers-tab-${key}`}
            onClick={() => choose(key)}
            className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition ${
              view === key
                ? "border-violet-200 bg-violet-50 text-violet-700"
                : "border-gray-200 bg-white text-gray-600 hover:text-gray-900"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {view === "overview" ? <OffersOverview sections={visibleSections} onOpen={choose} /> : null}
      {view === "welcome" ? <WelcomeOfferSection /> : null}
      {view === "links" ? <SpecialOfferLinksSection /> : null}
      {view === "codes" ? <DiscountCodesSection /> : null}
      {view === "qr" && switchedOn.qr ? <QrCodesSection /> : null}
      {view === "referrals" && switchedOn.referrals ? <ReferFriendArea /> : null}
      {view === "gifts" ? (
        <div className="space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Gift vouchers</h2>
            <p className="mt-1 max-w-2xl text-sm text-gray-500">
              Customers buy credits as a gift and the person they choose gets a link to claim them.
            </p>
          </div>
          <GiftCreditSettings />
        </div>
      ) : null}
    </div>
  )
}
