"use client"

import { useEffect, useState } from "react"
import { Check, Copy, Gift, Loader2, Mail } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { DEFAULT_GIFT_CREDIT_CONFIG, type GiftCreditConfig } from "@/lib/gift-credit-config"
import { MoreOptions } from "@/components/studio/offers/more-options"
import { friendlyErrorMessage } from "@/lib/plain-words"

// Marketing > Offers > Gift vouchers (moved here from Settings on 29 Nov 2026): the gift switches,
// the link that opens "buy as a gift", and the gifts sold. Saved through /api/studio/gifts as before.

const GIFT_SWITCHES: ReadonlyArray<[keyof GiftCreditConfig, string, string]> = [
  ["enabled", "Sell gift vouchers", "Customers buying credits can choose \"As a gift\" and send them to someone else."],
  ["allowSingleCredits", "Single classes can be gifted", "One or more class credits."],
  ["allowClassPacks", "Class packs can be gifted", "Any one-off class pack you sell."],
  ["allowPersonalMessage", "Buyers can add a message", "It goes in the email to the person receiving the gift."],
  ["notifyPurchaserOnClaim", "Tell the buyer when it's claimed", "An email to the buyer once the gift is picked up."],
]

type GiftRow = {
  id: string
  status: string
  deliveryStatus: string
  recipientFirstName: string
  recipientLastName: string
  recipientEmail: string
  offerLabel: string
  credits: number
  createdAt: string
  claimedAt: string | null
  payment: { id: string; amount: number; currency: string; status: string }
  purchaser: { firstName: string; lastName: string; email: string }
}

function money(amountMinor: number, currency: string) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amountMinor / 100)
}

export function GiftCreditSettings() {
  const [config, setConfig] = useState<GiftCreditConfig>(DEFAULT_GIFT_CREDIT_CONFIG)
  const [gifts, setGifts] = useState<GiftRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [resendingId, setResendingId] = useState<string | null>(null)
  const [giftLink, setGiftLink] = useState("")
  const [copied, setCopied] = useState(false)

  async function load() {
    const response = await fetch("/api/studio/gifts", { cache: "no-store" })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || "Could not load gifts")
    setConfig(data.config)
    setGifts(data.gifts)
  }

  useEffect(() => {
    load()
      .catch((error) => setMessage(friendlyErrorMessage(error, "Could not load gifts")))
      .finally(() => setLoading(false))
    // The link a studio can post anywhere: it opens buying credits already set to "As a gift".
    fetch("/api/studio/settings", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((settings) => {
        if (settings?.subdomain) setGiftLink(`${window.location.origin}/${encodeURIComponent(settings.subdomain)}/book?gift=1`)
      })
      .catch(() => undefined)
  }, [])

  async function copyGiftLink() {
    try {
      await navigator.clipboard.writeText(giftLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      window.prompt("Copy this link", giftLink)
    }
  }

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetch("/api/studio/gifts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Could not save gift settings")
      setConfig(data.config)
      setMessage("Gift settings saved.")
    } catch (error) {
      setMessage(friendlyErrorMessage(error, "Could not save gift settings"))
    } finally {
      setSaving(false)
    }
  }

  async function resend(giftId: string) {
    setResendingId(giftId)
    setMessage(null)
    try {
      const response = await fetch("/api/studio/gifts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resend", giftId }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Could not resend gift")
      setMessage("Gift email resent.")
      await load()
    } catch (error) {
      setMessage(friendlyErrorMessage(error, "Could not resend gift"))
    } finally {
      setResendingId(null)
    }
  }

  if (loading) {
    return (
      <Card id="gift-credits" className="scroll-mt-6 border-0 shadow-sm">
        <CardContent className="flex min-h-48 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin" />
        </CardContent>
      </Card>
    )
  }

  return (
    <section id="gift-credits" className="scroll-mt-6 space-y-6">
      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Gift className="h-5 w-5 text-gray-400" />
            Gift settings
          </CardTitle>
          <CardDescription>
            Single classes and one-off class packs can be given as a gift. Memberships, welcome offers and
            auto-refill packs can never be gifted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {message ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{message}</p> : null}

          {GIFT_SWITCHES.map(([key, title, description]) => (
            <div key={key} className={`flex items-center justify-between gap-4 ${key !== "enabled" && !config.enabled ? "opacity-60" : ""}`}>
              <div>
                <p className="font-medium">{title}</p>
                <p className="text-sm text-gray-500">{description}</p>
              </div>
              <Switch
                checked={Boolean(config[key])}
                data-testid={`gift-switch-${key}`}
                onCheckedChange={(checked) => setConfig({ ...config, [key]: checked })}
              />
            </div>
          ))}

          <MoreOptions hint="A deadline for claiming a gift" startOpen={config.claimExpiresAfterDays !== null}>
            <div className="max-w-xs">
              <Label htmlFor="gift-claim-deadline">Days to claim a gift</Label>
              <Input
                id="gift-claim-deadline"
                type="number"
                min={1}
                max={3650}
                placeholder="No deadline"
                value={config.claimExpiresAfterDays ?? ""}
                onChange={(event) =>
                  setConfig({
                    ...config,
                    claimExpiresAfterDays: event.target.value ? Number(event.target.value) : null,
                  })
                }
              />
              <p className="mt-1 text-xs text-gray-500">The credits&apos; own use-by time only starts once the gift is claimed.</p>
            </div>
          </MoreOptions>

          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save gift settings"}
          </Button>

          {giftLink ? (
            <div className="space-y-2 border-t border-gray-100 pt-5">
              <Label htmlFor="gift-link">Your gift link</Label>
              <p className="text-sm text-gray-500">
                Post it on Instagram or in an email. It opens buying credits already set to &quot;As a gift&quot;
                {config.enabled ? "." : " once gift vouchers are switched on and saved."}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input id="gift-link" readOnly value={giftLink} className="bg-gray-50" />
                <Button type="button" variant="outline" onClick={() => void copyGiftLink()}>
                  {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copied ? "Copied" : "Copy link"}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg">Gifts sold</CardTitle>
          <CardDescription>
            {gifts.length} recent gift{gifts.length === 1 ? "" : "s"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {gifts.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-500">No gifts have been bought yet.</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {gifts.map((gift) => (
                <div key={gift.id} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{gift.offerLabel}</p>
                      <Badge variant="outline">{gift.status.replaceAll("_", " ").toLowerCase()}</Badge>
                      {gift.deliveryStatus === "FAILED" ? (
                        <Badge className="bg-red-100 text-red-700">email failed</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-sm text-gray-600">
                      For {gift.recipientFirstName} {gift.recipientLastName} · {gift.recipientEmail}
                    </p>
                    <p className="text-xs text-gray-400">
                      From {gift.purchaser.firstName} {gift.purchaser.lastName} ·{" "}
                      {new Date(gift.createdAt).toLocaleDateString("en-GB")}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="font-medium">{money(gift.payment.amount, gift.payment.currency)}</p>
                      <p className="text-xs text-gray-500">
                        {gift.credits} credit{gift.credits === 1 ? "" : "s"}
                      </p>
                    </div>
                    {gift.status === "READY_TO_CLAIM" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={resendingId === gift.id}
                        onClick={() => resend(gift.id)}
                      >
                        {resendingId === gift.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Mail className="h-4 w-4" />
                        )}
                        <span className="ml-2">Resend</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  )
}
