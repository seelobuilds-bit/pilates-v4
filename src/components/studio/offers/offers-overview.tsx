"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, type LucideIcon } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import {
  discountCodesStatus,
  giftStatus,
  qrCodesStatus,
  referralStatus,
  specialOffersStatus,
  welcomeStatus,
  type OfferSectionInfo,
  type OfferSectionKey,
  type OfferStatus,
} from "@/lib/offers-overview"
import { summarizeWelcomeOffers, welcomeOfferOnSaleAnywhere } from "@/lib/welcome-offer-config"
import { formatCurrency } from "@/lib/utils"

// Marketing > Offers > Overview: one card per thing a studio might be trying to do, each with a
// line saying what's live right now. Every line is read from the same place its own section reads.

type Section = OfferSectionInfo & { icon: LucideIcon }

async function getJson(url: string) {
  const response = await fetch(url, { cache: "no-store" })
  const data = await response.json().catch(() => null)
  return { ok: response.ok, data }
}

const LOADERS: Record<OfferSectionKey, () => Promise<OfferStatus>> = {
  async welcome() {
    const [settings, locations] = await Promise.all([getJson("/api/studio/settings"), getJson("/api/studio/locations")])
    if (!settings.ok) throw new Error()
    const config = parseStudioBookingFlowConfig(settings.data?.appConfig?.bookingFlowConfig)
    const currency = String(settings.data?.stripeCurrency || "eur").toLowerCase()
    const active = (Array.isArray(locations.data) ? locations.data : [])
      .filter((location) => location?.isActive !== false)
      .map((location) => ({ id: String(location.id), name: String(location.name || "Location"), currency }))
    // A price is only quoted when every location charges the same one.
    const summaries = summarizeWelcomeOffers(config, active)
    return welcomeStatus({
      onSale: welcomeOfferOnSaleAnywhere(config, active),
      offers: config.normal.introOffers.map((offer) => {
        const prices = new Set(
          summaries.map((summary) => {
            const entry = summary.offers.find((candidate) => candidate.id === offer.id)
            return entry ? (entry.locationFixedPrice ?? entry.fixedPrice) : null
          })
        )
        const shared = summaries.length === 0 ? offer.fixedPrice ?? null : prices.size === 1 ? [...prices][0] : null
        return { label: offer.label, packSize: offer.packSize, priceLabel: typeof shared === "number" ? formatCurrency(shared, currency) : null }
      }),
    })
  },
  async links() {
    const { ok, data } = await getJson("/api/studio/offers")
    if (!ok) return { text: data?.code === "OFFERS_OFF" ? "Not switched on for this studio" : "Couldn't be loaded", on: false }
    return specialOffersStatus(Array.isArray(data?.offers) ? data.offers : [])
  },
  async referrals() {
    const { data } = await getJson("/api/studio/referrals?probe=live")
    return referralStatus({ live: data?.live === true })
  },
  async gifts() {
    const { ok, data } = await getJson("/api/studio/gifts")
    if (!ok) throw new Error()
    return giftStatus({ enabled: data?.config?.enabled === true, giftsSold: Array.isArray(data?.gifts) ? data.gifts.length : 0 })
  },
  async codes() {
    const { ok, data } = await getJson("/api/studio/promotions")
    if (!ok) throw new Error()
    return discountCodesStatus(Array.isArray(data?.promotions) ? data.promotions : [])
  },
  async qr() {
    const { ok, data } = await getJson("/api/studio/qr-codes")
    if (!ok) throw new Error()
    return qrCodesStatus(Array.isArray(data?.codes) ? data.codes : [])
  },
}

export function OffersOverview({ sections, onOpen }: { sections: readonly Section[]; onOpen: (key: OfferSectionKey) => void }) {
  const [status, setStatus] = useState<Partial<Record<OfferSectionKey, OfferStatus | "failed">>>({})
  const keys = sections.map((section) => section.key).join(",")

  useEffect(() => {
    let cancelled = false
    for (const key of keys.split(",").filter(Boolean) as OfferSectionKey[]) {
      LOADERS[key]()
        .then((result) => {
          if (!cancelled) setStatus((current) => ({ ...current, [key]: result }))
        })
        .catch(() => {
          if (!cancelled) setStatus((current) => ({ ...current, [key]: "failed" }))
        })
    }
    return () => {
      cancelled = true
    }
  }, [keys])

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Offers</h2>
        <p className="mt-1 max-w-2xl text-sm text-gray-500">
          Every way you sell for less, by what you&apos;re trying to do. Pick one to set it up or change it.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="offers-overview">
        {sections.map(({ key, label, goal, blurb, icon: Icon }) => {
          const line = status[key]
          return (
            <button
              key={key}
              type="button"
              onClick={() => onOpen(key)}
              data-testid={`offers-card-${key}`}
              className="group rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <Card className="h-full border-0 shadow-sm transition group-hover:shadow-md">
                <CardContent className="flex h-full flex-col gap-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-100">
                      <Icon className="h-5 w-5 text-gray-700" />
                    </div>
                    <ArrowRight className="mt-1 h-4 w-4 text-gray-300 transition group-hover:text-gray-600" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900">{goal}</p>
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
                    <p className="mt-2 text-sm text-gray-500">{blurb}</p>
                  </div>
                  <p className="mt-auto flex items-center gap-2 text-sm" data-testid={`offers-status-${key}`}>
                    {line === undefined ? (
                      <span className="text-gray-400">Checking…</span>
                    ) : line === "failed" ? (
                      <span className="text-gray-400">Open to see</span>
                    ) : (
                      <>
                        <span className={`h-2 w-2 shrink-0 rounded-full ${line.on ? "bg-emerald-500" : "bg-gray-300"}`} aria-hidden="true" />
                        <span className={line.on ? "font-medium text-gray-900" : "text-gray-500"}>{line.text}</span>
                      </>
                    )}
                  </p>
                </CardContent>
              </Card>
            </button>
          )
        })}
      </div>

      <p className="text-sm text-gray-500">
        Looking for your memberships, class packs and prices? They&apos;re on{" "}
        <Link href="/studio/products" className="font-medium text-gray-900 underline">Products</Link>.
      </p>
    </div>
  )
}
