"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, type LucideIcon } from "lucide-react"
import { IconTile } from "@/components/ui/icon-tile"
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

// Offers & codes > Overview (also shown on Marketing's Offers tab): one card per thing a studio might be trying to do, each with a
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

export function OffersOverview({
  sections,
  onOpen,
  heading,
}: {
  sections: readonly Section[]
  onOpen: (key: OfferSectionKey) => void
  /** Replaces the default title (Marketing shows its own, with a button to the Offers page). */
  heading?: ReactNode
}) {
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
      {heading ?? (
        <p className="max-w-2xl text-sm text-gray-500">Every way you sell for less. Pick one to set it up or change it.</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="offers-overview">
        {sections.map(({ key, label, goal, icon: Icon }, index) => {
          const line = status[key]
          return (
            <button
              key={key}
              type="button"
              onClick={() => onOpen(key)}
              data-testid={`offers-card-${key}`}
              style={{ animationDelay: `${index * 40}ms` }}
              className="group flex h-full flex-col rounded-xl border border-gray-200 bg-white p-5 text-left shadow-sm transition duration-200 animate-in fade-in slide-in-from-bottom-1 fill-mode-both hover:-translate-y-0.5 hover:border-gray-300 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none motion-reduce:animate-none"
            >
              <div className="flex items-center justify-between gap-3">
                <IconTile>
                  <Icon />
                </IconTile>
                <ArrowRight className="h-4 w-4 shrink-0 text-gray-300 transition group-hover:translate-x-0.5 group-hover:text-gray-700 motion-reduce:transform-none" aria-hidden="true" />
              </div>
              <p className="mt-4 text-base font-semibold text-gray-900">{label}</p>
              <p className="mb-5 mt-0.5 text-sm text-gray-500">{goal}</p>
              <p className="mt-auto flex items-center gap-2 border-t border-gray-100 pt-4 text-sm" data-testid={`offers-status-${key}`}>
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
            </button>
          )
        })}
      </div>

      <p className="text-sm text-gray-500">
        Memberships, class packs and prices are on{" "}
        <Link href="/studio/products" className="font-medium text-gray-900 underline">Products</Link>.
      </p>
    </div>
  )
}
