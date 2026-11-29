"use client"

import { useEffect, useState } from "react"
import { Check, Copy, Gift, Loader2, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { friendlyErrorMessage } from "@/lib/plain-words"

// "Refer a friend" in a member's account: their own link to share and the rewards it has earned.
// Hidden unless the studio runs a programme.

type Summary =
  | { enabled: false }
  | {
      enabled: true
      offer: string
      reward: string
      shareMessage: string
      link: { code: string; url: string } | null
      friendsJoined: number
      friendsCounted: number
      rewards: Array<{ id: string; code: string; description: string; expiryLabel: string; used: boolean; expired: boolean }>
    }

export function ReferFriendCard({ subdomain, studioName, primaryColor }: { subdomain: string; studioName: string; primaryColor: string }) {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/booking/${encodeURIComponent(subdomain)}/referral`, { headers: storedClientAuthHeaders(subdomain), cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { enabled: false }))
      .then((data: Summary) => {
        if (!cancelled) setSummary(data)
      })
      .catch(() => {
        if (!cancelled) setSummary({ enabled: false })
      })
    return () => {
      cancelled = true
    }
  }, [subdomain])

  if (!summary || !summary.enabled) return null

  const message = summary.shareMessage.replace(/\{\{\s*studioName\s*\}\}/g, studioName)
  const shareText = summary.link ? `${message} ${summary.link.url}` : ""

  async function makeLink() {
    setMaking(true)
    setError(null)
    try {
      const response = await fetch(`/api/booking/${encodeURIComponent(subdomain)}/referral`, {
        method: "POST",
        headers: storedClientAuthHeaders(subdomain),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "Your link could not be made.")
      setSummary(data)
    } catch (reason) {
      setError(friendlyErrorMessage(reason, "Your link could not be made."))
    } finally {
      setMaking(false)
    }
  }

  async function copy() {
    if (!summary?.enabled || !summary.link) return
    try {
      await navigator.clipboard.writeText(summary.link.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      window.prompt("Copy your link", summary.link.url)
    }
  }

  async function share() {
    if (!summary?.enabled || !summary.link) return
    if (typeof navigator.share === "function") {
      await navigator.share({ text: message, url: summary.link.url }).catch(() => undefined)
      return
    }
    void copy()
  }

  const liveRewards = summary.rewards.filter((reward) => !reward.used && !reward.expired)

  return (
    <Card className="mb-8 border-0 shadow-sm" data-testid="refer-friend-card">
      <CardContent className="flex flex-col gap-5 p-5 md:flex-row md:items-start md:justify-between md:p-6">
        <div className="flex min-w-0 gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${primaryColor}15` }}>
            <Gift className="h-5 w-5" style={{ color: primaryColor }} />
          </div>
          <div className="min-w-0 space-y-2">
            <h3 className="font-semibold text-gray-900">Refer a friend</h3>
            <p className="text-sm text-gray-600">{summary.offer}</p>
            {summary.link ? (
              <p className="break-all rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-sm text-gray-800">{summary.link.url}</p>
            ) : null}
            <p className="text-xs text-gray-500">
              Friends joined: {summary.friendsJoined} · Counted: {summary.friendsCounted}
            </p>
            {liveRewards.length ? (
              <div className="space-y-1">
                {liveRewards.map((reward) => (
                  <p key={reward.id} className="text-sm text-gray-700">
                    Your reward: <span className="font-mono font-semibold">{reward.code}</span> · {reward.description} · use by {reward.expiryLabel}
                  </p>
                ))}
              </div>
            ) : null}
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {summary.link ? (
            <>
              <Button type="button" style={{ backgroundColor: primaryColor }} className="text-white hover:opacity-90" onClick={() => void share()}>
                <Share2 className="mr-2 h-4 w-4" />Share
              </Button>
              <Button type="button" variant="outline" onClick={() => void copy()}>
                {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                {copied ? "Copied" : "Copy link"}
              </Button>
              <Button asChild variant="outline">
                <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
              </Button>
            </>
          ) : (
            <Button type="button" disabled={making} style={{ backgroundColor: primaryColor }} className="text-white hover:opacity-90" onClick={() => void makeLink()}>
              {making ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Gift className="mr-2 h-4 w-4" />}
              Get my link
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
