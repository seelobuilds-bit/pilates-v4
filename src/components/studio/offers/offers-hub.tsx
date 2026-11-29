"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowRight, Gift, HeartHandshake, LayoutGrid, Link2, QrCode, Sparkles, Tag, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { OFFERS_PATH, OFFER_SECTION_INFO, offersPath, resolveOfferView, type OfferSectionKey, type OfferViewKey } from "@/lib/offers-overview"
import { GiftCreditSettings } from "@/components/studio/gift-credit-settings"
import { DiscountCodesSection } from "./discount-codes-section"
import { OffersOverview } from "./offers-overview"
import { QrCodesSection } from "./qr-codes-section"
import { ReferFriendArea } from "./refer-friend-area"
import { SpecialOfferLinksSection } from "./special-offer-links-section"
import { WelcomeOfferSection } from "./welcome-offer-section"

// Offers & codes (/studio/offers): every way a studio sells for less, in one place, grouped by what
// the studio is trying to do. It opens on an overview of what's live. Marketing shows the same
// overview and opens this page; the old Promotions, Offers and Gifts addresses are sent on here.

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

/** The sections this studio has: two of them (refer a friend, QR codes) sit behind their own switch. */
export function useOfferSections() {
  const [switchedOn, setSwitchedOn] = useState<Partial<Record<OfferSectionKey, boolean>>>({})

  useEffect(() => {
    let cancelled = false
    for (const item of OFFER_SECTION_INFO) {
      if (!item.probe) continue
      void fetch(item.probe, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : { enabled: false }))
        .then((data) => {
          if (!cancelled) setSwitchedOn((current) => ({ ...current, [item.key]: data?.enabled === true }))
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [])

  return { switchedOn, visibleSections: OFFER_SECTIONS.filter((item) => !item.probe || switchedOn[item.key] === true) }
}

// Give it a key that changes with initialSection to reopen on a different section.
export function OffersHub({ initialSection }: { initialSection?: string | null }) {
  const [view, setView] = useState<OfferViewKey>(() => resolveOfferView(initialSection))
  const { switchedOn, visibleSections } = useOfferSections()

  // An old link to a section this studio doesn't have opens the overview instead.
  const sectionInfo = OFFER_SECTION_INFO.find((item) => item.key === view)
  const sectionMissing = Boolean(sectionInfo?.probe) && switchedOn[view as OfferSectionKey] === false
  useEffect(() => {
    if (sectionMissing) setView("overview")
  }, [sectionMissing])

  // On a phone the sections are one row that scrolls sideways: keep the open one in sight.
  const tabsRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const row = tabsRef.current
    const picked = row?.querySelector<HTMLElement>('[aria-checked="true"]')
    if (!row || !picked) return
    row.scrollTo({ left: Math.max(0, picked.offsetLeft - row.offsetLeft - 12) })
  }, [view, visibleSections.length])

  function choose(next: OfferViewKey) {
    setView(next)
    // Keep the section in the address so a refresh or a shared link opens the same place.
    const url = new URL(window.location.href)
    if (next === "overview") url.searchParams.delete("section")
    else url.searchParams.set("section", next)
    window.history.replaceState(window.history.state, "", url.toString())
  }

  return (
    <div className="space-y-6">
      {/* One row that scrolls sideways on a phone, so seven sections don't push the page down. */}
      <div ref={tabsRef} className="max-sm:-mx-3 max-sm:overflow-x-auto max-sm:px-3 max-sm:pb-1" data-testid="offers-tabs">
        <SegmentedControl
          label="Offers and codes"
          look="chips"
          className="max-sm:w-max max-sm:flex-nowrap"
          value={view}
          onChange={choose}
          options={[
            { value: "overview" as OfferViewKey, label: "Overview", icon: <LayoutGrid aria-hidden="true" /> },
            ...visibleSections.map(({ key, label, icon: Icon }) => ({ value: key as OfferViewKey, label, icon: <Icon aria-hidden="true" /> })),
          ]}
        />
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

// The Offers tab of Marketing: the same at-a-glance cards, each opening its section of the Offers
// & codes page. Nothing is set up here, so there is one place to change an offer, not two.
export function OffersInMarketing({ onOpen }: { onOpen: (href: string) => void }) {
  const { visibleSections } = useOfferSections()
  return (
    <OffersOverview
      sections={visibleSections}
      onOpen={(key) => onOpen(offersPath(key))}
      heading={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Offers &amp; codes</h2>
            <p className="mt-1 text-sm text-gray-500">What&apos;s live right now. Pick one to open it.</p>
          </div>
          <Button type="button" variant="outline" onClick={() => onOpen(OFFERS_PATH)} data-testid="marketing-open-offers">
            Open Offers &amp; codes
            <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      }
    />
  )
}
