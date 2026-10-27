"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, Gift, HeartHandshake, Link2, QrCode, Sparkles, Tag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DiscountCodesSection } from "./discount-codes-section"
import { QrCodesSection } from "./qr-codes-section"
import { ReferFriendSection } from "./refer-friend-section"
import { SpecialOfferLinksSection } from "./special-offer-links-section"
import { WelcomeOfferSection } from "./welcome-offer-section"

// Marketing > Offers: every way a studio sells for less, in one place. The old Promotions and
// Offers pages (and ?tab=promotions / ?tab=offers) all land here, on the matching section.

export const OFFER_SECTIONS = [
  { key: "welcome", label: "Welcome offer", icon: Sparkles },
  { key: "links", label: "Special offer links", icon: Link2 },
  { key: "codes", label: "Discount codes", icon: Tag },
  { key: "gifts", label: "Gift vouchers", icon: Gift },
  // Shown only to studios that have the matching Features & rules switch on (asked from probe).
  { key: "qr", label: "QR codes", icon: QrCode, probe: "/api/studio/qr-codes?probe=1" },
  { key: "referrals", label: "Refer a friend", icon: HeartHandshake, probe: "/api/studio/referrals?probe=1" },
] as const

export type OfferSectionKey = (typeof OFFER_SECTIONS)[number]["key"]

export function resolveOfferSection(value: string | null | undefined): OfferSectionKey {
  return OFFER_SECTIONS.find((section) => section.key === value)?.key ?? "welcome"
}

function sectionProbe(section: (typeof OFFER_SECTIONS)[number]) {
  return "probe" in section ? section.probe : null
}

// Give it a key that changes with initialSection to reopen on a different section.
export function OffersHub({ initialSection }: { initialSection?: string | null }) {
  const [section, setSection] = useState<OfferSectionKey>(() => resolveOfferSection(initialSection))
  const [switchedOn, setSwitchedOn] = useState<Partial<Record<OfferSectionKey, boolean>>>({})

  useEffect(() => {
    let cancelled = false
    for (const item of OFFER_SECTIONS) {
      const probe = sectionProbe(item)
      if (!probe) continue
      void fetch(probe, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : { enabled: false }))
        .then((data) => {
          if (cancelled) return
          const enabled = data?.enabled === true
          setSwitchedOn((current) => ({ ...current, [item.key]: enabled }))
          // An old link to a section this studio doesn't have opens the first section instead.
          if (!enabled) setSection((current) => (current === item.key ? "welcome" : current))
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [])

  const visibleSections = OFFER_SECTIONS.filter((item) => !sectionProbe(item) || switchedOn[item.key] === true)

  function choose(next: OfferSectionKey) {
    setSection(next)
    // Keep the section in the address so a refresh or a shared link opens the same place.
    const url = new URL(window.location.href)
    url.searchParams.set("tab", "offers")
    url.searchParams.set("section", next)
    window.history.replaceState(window.history.state, "", url.toString())
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Offers">
        {visibleSections.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            onClick={() => choose(key)}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition ${
              section === key
                ? "border-violet-200 bg-violet-50 text-violet-700"
                : "border-gray-200 bg-white text-gray-600 hover:text-gray-900"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {section === "welcome" ? <WelcomeOfferSection /> : null}
      {section === "links" ? <SpecialOfferLinksSection /> : null}
      {section === "codes" ? <DiscountCodesSection /> : null}
      {section === "qr" && switchedOn.qr ? <QrCodesSection /> : null}
      {section === "referrals" && switchedOn.referrals ? <ReferFriendSection /> : null}
      {section === "gifts" ? (
        <div className="space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Gift vouchers</h2>
            <p className="mt-1 max-w-2xl text-sm text-gray-500">
              Customers buy credits as a gift and the person they choose gets a link to claim them.
            </p>
          </div>
          <Card className="border-0 shadow-sm">
            <CardContent className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="font-semibold text-gray-900">Gift settings</h3>
                <p className="mt-1 text-sm text-gray-500">Choose what can be gifted, whether buyers can add a message, and how gifts are sent.</p>
              </div>
              <Button asChild>
                <Link href="/studio/gifts">Open gift settings<ArrowRight className="ml-2 h-4 w-4" /></Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  )
}
