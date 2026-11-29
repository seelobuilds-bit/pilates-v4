"use client"

import { useEffect, useState } from "react"
import { Gift, Loader2, Mail } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { DEFAULT_GIFT_CREDIT_CONFIG, type GiftCreditConfig } from "@/lib/gift-credit-config"
import { friendlyErrorMessage } from "@/lib/plain-words"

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
  }, [])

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
            Gift Credits
          </CardTitle>
          <CardDescription>
            Let clients purchase one-time credits and class packs for somebody else. Recurring memberships,
            introductory offers and auto-renew packs are always excluded.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {message ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{message}</p> : null}

          {[
            ["enabled", "Enable gift credits", "Show the gifting option in credit-only checkout."],
            ["allowSingleCredits", "Allow single credits", "Customers can gift one or more class credits."],
            ["allowClassPacks", "Allow class packs", "Customers can gift any available one-time class pack."],
            ["allowPersonalMessage", "Allow personal messages", "Include an optional message in the recipient email."],
            ["notifyPurchaserOnClaim", "Claim notifications", "Email the purchaser when the recipient claims the gift."],
          ].map(([key, title, description]) => (
            <div key={key} className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium">{title}</p>
                <p className="text-sm text-gray-500">{description}</p>
              </div>
              <Switch
                checked={Boolean(config[key as keyof GiftCreditConfig])}
                onCheckedChange={(checked) => setConfig({ ...config, [key]: checked })}
              />
            </div>
          ))}

          <div className="max-w-xs">
            <Label htmlFor="gift-claim-deadline">Claim deadline in days</Label>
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
            <p className="mt-1 text-xs text-gray-500">Credit expiry starts only after the recipient claims.</p>
          </div>

          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save gift settings"}
          </Button>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg">Gift Purchases</CardTitle>
          <CardDescription>
            {gifts.length} recent gift{gifts.length === 1 ? "" : "s"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {gifts.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-500">No gift credits have been purchased yet.</div>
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
