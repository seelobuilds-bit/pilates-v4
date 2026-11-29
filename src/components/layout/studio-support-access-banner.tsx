"use client"

import { useEffect, useState } from "react"
import { Clock3, Loader2, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { friendlyErrorMessage } from "@/lib/plain-words"

type StudioSupportAccessBannerProps = {
  studioId: string
  studioName: string
  actorEmail: string
  expiresAt: string
}

function formatRemaining(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

export function StudioSupportAccessBanner({
  studioId,
  studioName,
  actorEmail,
  expiresAt,
}: StudioSupportAccessBannerProps) {
  const [remainingMs, setRemainingMs] = useState(() => new Date(expiresAt).getTime() - Date.now())
  const [ending, setEnding] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let redirected = false
    const update = () => {
      const remaining = new Date(expiresAt).getTime() - Date.now()
      setRemainingMs(remaining)
      if (remaining <= 0 && !redirected) {
        redirected = true
        window.location.assign(`/hq/studios/${encodeURIComponent(studioId)}`)
      }
    }
    update()
    const interval = window.setInterval(update, 1000)
    return () => window.clearInterval(interval)
  }, [expiresAt, studioId])

  async function endAccess() {
    if (ending) return
    setEnding(true)
    setError(null)
    try {
      const response = await fetch("/api/support-access", {
        method: "DELETE",
        credentials: "include",
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.error || "Could not exit support access")
      }
      window.location.assign(`/hq/studios/${encodeURIComponent(studioId)}`)
    } catch (caught) {
      setError(friendlyErrorMessage(caught, "Could not exit support access"))
      setEnding(false)
    }
  }

  return (
    <div className="sticky top-0 z-[65] border-b border-amber-300 bg-amber-100 px-3 py-2 text-amber-950 shadow-sm sm:px-5">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            Full support access: <span className="truncate">{studioName}</span>
          </p>
          <p className="truncate text-xs text-amber-800">
            Acting as {actorEmail}. Payments, payouts, communications, and settings are live. Changes are audited.
          </p>
          {error ? <p role="alert" className="mt-1 text-xs font-semibold text-red-700">{error}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums">
            <Clock3 className="h-3.5 w-3.5" />
            {formatRemaining(remainingMs)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-amber-400 bg-white text-amber-950 hover:bg-amber-50"
            onClick={endAccess}
            disabled={ending}
          >
            {ending ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Exiting...</> : "Exit studio"}
          </Button>
        </div>
      </div>
    </div>
  )
}
