"use client"

import { useEffect, useState } from "react"

// Whether the email and text editors offer "Insert personal link" (each member's own refer a friend
// link): only while refer a friend is on for members (true). false = known to be off, so the editors
// warn about a personal link already in a message; null = still loading or unknown, so neither.
export function usePersonalReferralLinkAvailable() {
  const [live, setLive] = useState<boolean | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch("/api/studio/referrals?probe=live", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { live?: boolean } | null) => {
        if (!cancelled && data) setLive(data.live === true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return live
}
