"use client"

import { useEffect, useState } from "react"

// Whether the email and text editors offer "Insert personal link" (each member's own refer a friend
// link): only while refer a friend is on for members. Off, unknown or still loading = not offered.
export function usePersonalReferralLinkAvailable() {
  const [live, setLive] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetch("/api/studio/referrals?probe=live", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { live: false }))
      .then((data: { live?: boolean }) => {
        if (!cancelled) setLive(data.live === true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return live
}
