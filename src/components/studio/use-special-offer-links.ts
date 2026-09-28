"use client"

import { useEffect, useState } from "react"
import type { MarketingOfferLink } from "@/components/studio/marketing-message-composer"

// Live and upcoming special offers (Marketing > Offers) the campaign editor can link to.
// Studios without offers, or with offer links switched off, simply get none.
export function useSpecialOfferLinks() {
  const [links, setLinks] = useState<MarketingOfferLink[]>([])
  useEffect(() => {
    let cancelled = false
    fetch("/api/studio/offers", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { offers: [] }))
      .then((data: { offers?: Array<{ name: string; url: string; state: string }> }) => {
        if (cancelled) return
        setLinks(
          (data.offers || [])
            .filter((offer) => offer.state !== "ENDED")
            .map((offer) => ({ label: offer.name, url: offer.url }))
        )
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return links
}
