"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Check, Copy, Gift, Loader2, Pencil, Plus, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { MoreOptions } from "./more-options"
import { Textarea } from "@/components/ui/textarea"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"

type OfferLocation = { id: string; name: string; currency: string }
type Option = { id: string; name: string; clientCount?: number }
type Offer = {
  id: string
  name: string
  description: string | null
  credits: number
  validityDays: number | null
  unlimited?: boolean
  classTypeIds: string[]
  prices: Array<{ locationId: string; amountMinor: number; currency: string; locationName: string }>
  startsAt: string | null
  endsAt: string | null
  endedAt: string | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  audience: "ANYONE" | "RECIPIENTS"
  segmentIds: string[]
  creditsOnly?: boolean
  newClientsOnly?: boolean
  state: "SCHEDULED" | "LIVE" | "ENDED"
  url: string
  stats: { used: number; inCheckout: number; recipients: number; money: Record<string, number> }
}
type OfferUse = {
  id: string
  refunded: boolean
  amountMinor: number
  currency: string
  locationName: string | null
  usedAt: string | null
  client: { id: string; name: string; email: string }
}

const emptyForm = {
  name: "",
  description: "",
  credits: "4",
  validityDays: "35",
  // "Unlimited classes for N days" (one class a day) instead of a set number of classes.
  unlimited: false,
  prices: {} as Record<string, string>,
  startsAt: "",
  endsAt: "",
  maxRedemptions: "",
  maxRedemptionsPerClient: "1",
  classTypeIds: [] as string[],
  audience: "RECIPIENTS" as "ANYONE" | "RECIPIENTS",
  segmentIds: [] as string[],
  // How customers buy it: book their first class and pay, or just pay (classes booked later).
  creditsOnly: false,
  // Only customers who have never booked with the studio.
  newClientsOnly: false,
}
type OfferForm = typeof emptyForm

function toDateTimeLocal(value: string | null) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function money(amountMinor: number, currency: string) {
  return formatCurrency(toMajorCurrencyAmount(amountMinor, currency), currency, "en-IE")
}

function moneySummary(values: Record<string, number>) {
  const entries = Object.entries(values).filter(([, amount]) => amount > 0)
  return entries.length ? entries.map(([currency, amount]) => money(amount, currency)).join(" · ") : "No sales yet"
}

function formFromOffer(offer: Offer): OfferForm {
  return {
    name: offer.name,
    description: offer.description || "",
    credits: String(offer.credits),
    validityDays: offer.validityDays ? String(offer.validityDays) : "",
    unlimited: Boolean(offer.unlimited),
    prices: Object.fromEntries(offer.prices.map((price) => [price.locationId, String(toMajorCurrencyAmount(price.amountMinor, price.currency))])),
    startsAt: toDateTimeLocal(offer.startsAt),
    endsAt: toDateTimeLocal(offer.endsAt),
    maxRedemptions: offer.maxRedemptions ? String(offer.maxRedemptions) : "",
    maxRedemptionsPerClient: String(offer.maxRedemptionsPerClient),
    classTypeIds: [...offer.classTypeIds],
    audience: offer.audience,
    segmentIds: [...offer.segmentIds],
    creditsOnly: Boolean(offer.creditsOnly),
    newClientsOnly: Boolean(offer.newClientsOnly),
  }
}

function payload(form: OfferForm) {
  return {
    name: form.name,
    description: form.description,
    credits: form.credits,
    validityDays: form.validityDays,
    unlimited: form.unlimited,
    prices: Object.entries(form.prices).map(([locationId, amountMajor]) => ({ locationId, amountMajor })),
    startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
    endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
    maxRedemptions: form.maxRedemptions,
    maxRedemptionsPerClient: form.maxRedemptionsPerClient,
    classTypeIds: form.classTypeIds,
    audience: form.audience,
    segmentIds: form.segmentIds,
    creditsOnly: form.creditsOnly,
    newClientsOnly: form.newClientsOnly,
  }
}

function OfferFields({
  form,
  setForm,
  locations,
  classTypes,
  segments,
}: {
  form: OfferForm
  setForm: (next: OfferForm) => void
  locations: OfferLocation[]
  classTypes: Option[]
  segments: Option[]
}) {
  function toggle(field: "classTypeIds" | "segmentIds", value: string) {
    setForm({
      ...form,
      [field]: form[field].includes(value) ? form[field].filter((entry) => entry !== value) : [...form[field], value],
    })
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="offer-name">Name (customers see this)</Label>
          <Input id="offer-name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Welcome back: 4 classes" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-2">
            <Label htmlFor="offer-credits">Classes included</Label>
            {form.unlimited ? (
              <div id="offer-credits" className="flex h-10 items-center rounded-md border border-gray-200 bg-gray-50 px-3 text-sm font-medium text-gray-900">
                Unlimited
              </div>
            ) : (
              <Input id="offer-credits" required type="number" min="1" max="100" value={form.credits} onChange={(event) => setForm({ ...form, credits: event.target.value })} />
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="offer-validity">{form.unlimited ? "For how many days" : "Use within (days)"}</Label>
            <Input
              id="offer-validity"
              type="number"
              min="1"
              max={form.unlimited ? "100" : "730"}
              required={form.unlimited}
              value={form.validityDays}
              onChange={(event) => setForm({ ...form, validityDays: event.target.value })}
              placeholder={form.unlimited ? "e.g. 14" : "No limit"}
            />
          </div>
          <label className="col-span-2 flex items-start gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              data-testid="offer-unlimited"
              checked={form.unlimited}
              onChange={(event) =>
                setForm({
                  ...form,
                  unlimited: event.target.checked,
                  validityDays: event.target.checked && !form.validityDays ? "14" : form.validityDays,
                })
              }
            />
            <span>
              Unlimited classes
              <span className="block text-xs text-gray-500">One class a day for the days you set, counted from the customer&apos;s first booked class, e.g. 14 days = up to 14 classes.</span>
            </span>
          </label>
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor="offer-description">Description (customers see this)</Label>
          <Textarea id="offer-description" rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="We miss you! 4 classes to get back into it." />
        </div>
      </div>

      <div>
        <Label>Price at each location</Label>
        <p className="text-xs text-gray-500">Leave a location empty to not offer it there. Each price is in that location&apos;s currency.</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {locations.map((location) => (
            <div key={location.id} className="space-y-1">
              <Label htmlFor={`offer-price-${location.id}`} className="text-sm font-normal text-gray-700">
                {location.name} ({location.currency.toUpperCase()})
              </Label>
              <Input
                id={`offer-price-${location.id}`}
                type="number"
                min="0.5"
                step="0.01"
                value={form.prices[location.id] || ""}
                onChange={(event) => setForm({ ...form, prices: { ...form.prices, [location.id]: event.target.value } })}
                placeholder="Not offered"
              />
            </div>
          ))}
        </div>
      </div>

      <div>
        <Label>How customers buy it</Label>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          {([
            [false, "Book a class and pay", "They pick their first class, pay, and the rest of the classes wait in their account."],
            [true, "Buy without picking a class", "They pick a location and pay straight away. All the classes wait in their account to book whenever they like."],
          ] as const).map(([value, title, detail]) => {
            const selected = form.creditsOnly === value
            return (
              <label
                key={title}
                className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${selected ? "border-violet-500 bg-violet-50" : "border-gray-200 bg-white"}`}
              >
                <input
                  type="radio"
                  name="offer-purchase-mode"
                  className="mt-1"
                  checked={selected}
                  onChange={() => setForm({ ...form, creditsOnly: value })}
                  data-testid={value ? "offer-mode-credits-only" : "offer-mode-book-class"}
                />
                <span>
                  <span className="block text-sm font-semibold text-gray-900">{title}</span>
                  <span className="block text-xs text-gray-500">{detail}</span>
                </span>
              </label>
            )
          })}
        </div>
      </div>

      <div>
        <Label>Who can use it?</Label>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          {([
            ["ANYONE", "Anyone with the link", "Share it anywhere: email, Instagram, WhatsApp."],
            ["RECIPIENTS", "Only the people it was sent to", "Everyone a CURRENT email campaign sends the link to, plus anyone in the customer groups you tick below."],
          ] as const).map(([value, title, detail]) => {
            const selected = form.audience === value
            return (
              <label
                key={value}
                className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${selected ? "border-violet-500 bg-violet-50" : "border-gray-200 bg-white"}`}
              >
                <input type="radio" name="offer-audience" className="mt-1" checked={selected} onChange={() => setForm({ ...form, audience: value })} />
                <span>
                  <span className="block text-sm font-semibold text-gray-900">{title}</span>
                  <span className="block text-xs text-gray-500">{detail}</span>
                </span>
              </label>
            )
          })}
        </div>
        {form.audience === "RECIPIENTS" ? (
          <div className="mt-3 rounded-xl bg-gray-50 p-4">
            <p className="text-sm font-medium text-gray-900">Customer groups (optional)</p>
            <p className="text-xs text-gray-500">
              &quot;Sent to&quot; only covers email campaigns. If the link goes out in an automation, a text or a one-to-one message, tick the customer group it&apos;s for: anyone in it when they open the link can use it.
            </p>
            <div className="mt-2 grid max-h-40 gap-2 overflow-auto sm:grid-cols-2">
              {segments.length === 0 ? <p className="text-xs text-gray-500">No customer groups yet.</p> : null}
              {segments.map((option) => (
                <label key={option.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.segmentIds.includes(option.id)} onChange={() => toggle("segmentIds", option.id)} />
                  {option.name}
                  {typeof option.clientCount === "number" ? <span className="text-xs text-gray-400">({option.clientCount})</span> : null}
                </label>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <label className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 p-4">
        <span>
          <span className="block text-sm font-medium">New customers only</span>
          <span className="block text-xs text-gray-500">
            Only people who have never booked a class with you can use it (cancelled bookings don&apos;t count), the same as a discount code&apos;s &quot;New clients only&quot;.
          </span>
        </span>
        <Switch
          checked={form.newClientsOnly}
          onCheckedChange={(newClientsOnly) => setForm({ ...form, newClientsOnly })}
          data-testid="offer-new-clients-only"
        />
      </label>

      <MoreOptions
        hint="Start and end dates, how many times it can be used, which classes it covers"
        startOpen={Boolean(form.startsAt || form.endsAt || form.maxRedemptions || form.maxRedemptionsPerClient !== "1" || form.classTypeIds.length > 0)}
        testId="offer-more-options"
      >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="offer-starts">Starts</Label>
          <Input id="offer-starts" type="datetime-local" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="offer-ends">Ends</Label>
          <Input id="offer-ends" type="datetime-local" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="offer-max">Total uses</Label>
          <Input id="offer-max" type="number" min="1" value={form.maxRedemptions} onChange={(event) => setForm({ ...form, maxRedemptions: event.target.value })} placeholder="No limit" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="offer-per-customer">Uses per customer</Label>
          <Input id="offer-per-customer" type="number" min="1" max="50" value={form.maxRedemptionsPerClient} onChange={(event) => setForm({ ...form, maxRedemptionsPerClient: event.target.value })} />
        </div>
      </div>

      {form.creditsOnly ? null : (
      <div>
        <Label>Classes that can be booked from the offer page</Label>
        <p className="text-xs text-gray-500">None ticked means all class types. After buying, the rest of the classes work like a normal class pack at that location.</p>
        <div className="mt-2 grid max-h-40 gap-2 overflow-auto sm:grid-cols-2">
          {classTypes.map((option) => (
            <label key={option.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.classTypeIds.includes(option.id)} onChange={() => toggle("classTypeIds", option.id)} /> {option.name}
            </label>
          ))}
        </div>
      </div>
      )}
      </MoreOptions>
    </div>
  )
}

// Marketing > Offers > Special offers: an offer with its own link, sold through the booking page.
// The list comes first; "New offer" opens the form, and its rarely used settings are folded away.
export function SpecialOfferLinksSection() {
  const [offers, setOffers] = useState<Offer[]>([])
  const [locations, setLocations] = useState<OfferLocation[]>([])
  const [classTypes, setClassTypes] = useState<Option[]>([])
  const [segments, setSegments] = useState<Option[]>([])
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState<string | null>(null)
  const [form, setForm] = useState<OfferForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Offer | null>(null)
  const [editForm, setEditForm] = useState<OfferForm | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [usesFor, setUsesFor] = useState<Offer | null>(null)
  const [uses, setUses] = useState<OfferUse[] | null>(null)

  async function load() {
    setLoading(true)
    const response = await fetch("/api/studio/offers", { cache: "no-store" })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      setPageError(data.error || "Offers could not be loaded.")
    } else {
      setPageError(null)
      setOffers(data.offers || [])
      setLocations(data.locations || [])
      setClassTypes(data.classTypes || [])
      setSegments(data.segments || [])
    }
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  async function save(url: string, method: "POST" | "PATCH", body: unknown) {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || "The offer could not be saved.")
    return data
  }

  async function createOffer(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await save("/api/studio/offers", "POST", payload(form))
      setForm(emptyForm)
      setCreating(false)
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The offer could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  async function updateOffer(event: React.FormEvent) {
    event.preventDefault()
    if (!editing || !editForm) return
    setEditSaving(true)
    setEditError(null)
    try {
      await save(`/api/studio/offers/${editing.id}`, "PATCH", payload(editForm))
      setEditing(null)
      setEditForm(null)
      await load()
    } catch (reason) {
      setEditError(reason instanceof Error ? reason.message : "The offer could not be saved.")
    } finally {
      setEditSaving(false)
    }
  }

  async function setEnded(offer: Offer, ended: boolean) {
    try {
      await save(`/api/studio/offers/${offer.id}`, "PATCH", { action: ended ? "end" : "reopen" })
      await load()
    } catch (reason) {
      setPageError(reason instanceof Error ? reason.message : "The offer could not be saved.")
    }
  }

  async function copyLink(offer: Offer) {
    try {
      await navigator.clipboard.writeText(offer.url)
      setCopied(offer.id)
      window.setTimeout(() => setCopied(null), 1600)
    } catch {
      window.prompt("Copy this link", offer.url)
    }
  }

  async function openUses(offer: Offer) {
    setUsesFor(offer)
    setUses(null)
    const response = await fetch(`/api/studio/offers/${offer.id}`, { cache: "no-store" })
    const data = await response.json().catch(() => ({}))
    setUses(response.ok ? data.uses || [] : [])
  }

  function whoLabel(offer: Offer) {
    if (offer.audience === "ANYONE") return "Anyone with the link"
    const groups = segments.filter((segment) => offer.segmentIds.includes(segment.id)).map((segment) => segment.name)
    const sent = offer.stats.recipients > 0 ? `Sent to ${offer.stats.recipients.toLocaleString("en-IE")}` : "Not sent yet"
    return groups.length ? `${sent} + ${groups.join(", ")}` : sent
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Special offers</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            A deal with its own link, for winning people back or anything else you want to send out. The link opens your normal booking page with only that offer on sale. Welcome offer rules don&apos;t apply, so past customers can buy it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="outline" className="w-fit rounded-full">{offers.filter((offer) => offer.state === "LIVE").length} live</Badge>
          <Button type="button" onClick={() => { setError(null); setCreating(true) }} data-testid="offer-new">
            <Plus className="mr-2 h-4 w-4" />New offer
          </Button>
        </div>
      </div>

      {pageError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{pageError}</p> : null}

      <div className="space-y-3">
        <h2 className="font-semibold text-gray-900">Your offers</h2>
        {loading ? (
          <div className="py-8 text-center text-gray-500"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading offers…</div>
        ) : offers.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">No offers yet. Press &quot;New offer&quot; to make your first one.</p>
        ) : offers.map((offer) => (
          <Card key={offer.id} className="border-0 shadow-sm">
            <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-gray-900">{offer.name}</p>
                  <Badge variant={offer.state === "LIVE" ? "default" : "outline"}>
                    {offer.state === "LIVE" ? "Live" : offer.state === "SCHEDULED" ? "Starts later" : "Ended"}
                  </Badge>
                  {offer.creditsOnly ? <Badge variant="outline">No class needed to buy</Badge> : null}
                  {offer.newClientsOnly ? <Badge variant="outline">New customers only</Badge> : null}
                </div>
                <p className="text-sm text-gray-500">
                  {offer.unlimited ? "Unlimited classes" : `${offer.credits} class${offer.credits === 1 ? "" : "es"}`}
                  {offer.validityDays ? ` · ${offer.validityDays} days` : ""} ·{" "}
                  {offer.prices.map((price) => `${money(price.amountMinor, price.currency)} ${price.locationName}`).join(" · ")}
                </p>
                <p className="text-sm text-gray-500">
                  {whoLabel(offer)} · {offer.stats.used}{offer.maxRedemptions ? ` of ${offer.maxRedemptions}` : ""} used · {moneySummary(offer.stats.money)}
                  {offer.endsAt ? ` · ends ${new Date(offer.endsAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" onClick={() => void copyLink(offer)}>
                  {copied === offer.id ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copied === offer.id ? "Copied" : "Copy link"}
                </Button>
                <Button type="button" variant="outline" onClick={() => void openUses(offer)}>
                  <Users className="mr-2 h-4 w-4" />Uses
                </Button>
                <Button type="button" variant="outline" onClick={() => { setEditing(offer); setEditForm(formFromOffer(offer)); setEditError(null) }}>
                  <Pencil className="mr-2 h-4 w-4" />Edit
                </Button>
                {offer.endedAt ? (
                  <Button type="button" variant="ghost" onClick={() => void setEnded(offer, false)}>Reopen</Button>
                ) : (
                  <Button type="button" variant="ghost" onClick={() => void setEnded(offer, true)}>End offer</Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={creating} onOpenChange={(open) => { if (!open && !saving) setCreating(false) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>New offer</DialogTitle>
            <DialogDescription>You get its link as soon as it&apos;s made. Customers can&apos;t use discount codes on top of an offer.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createOffer} className="space-y-5">
            <OfferFields form={form} setForm={setForm} locations={locations} classTypes={classTypes} segments={segments} />
            {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreating(false)} disabled={saving}>Cancel</Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Gift className="mr-2 h-4 w-4" />}
                Create offer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open && !editSaving) { setEditing(null); setEditForm(null) } }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Edit offer</DialogTitle>
            <DialogDescription>Changes apply from now on. Anyone who already bought keeps what they paid for. The link stays the same.</DialogDescription>
          </DialogHeader>
          {editForm ? (
            <form onSubmit={updateOffer} className="space-y-5">
              <OfferFields form={editForm} setForm={setEditForm} locations={locations} classTypes={classTypes} segments={segments} />
              {editError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{editError}</p> : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => { setEditing(null); setEditForm(null) }} disabled={editSaving}>Cancel</Button>
                <Button type="submit" disabled={editSaving}>
                  {editSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Save changes
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(usesFor)} onOpenChange={(open) => { if (!open) { setUsesFor(null); setUses(null) } }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{usesFor?.name}</DialogTitle>
            <DialogDescription>Everyone who bought this offer, newest first. Refunded purchases are shown but don&apos;t count as a use.</DialogDescription>
          </DialogHeader>
          {uses === null ? (
            <div className="py-6 text-center text-gray-500"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div>
          ) : uses.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">Nobody has bought this offer yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Location</th><th className="py-2 text-right">Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {uses.map((use) => (
                    <tr key={use.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/studio/clients/${use.client.id}`} className="font-medium text-gray-900 hover:underline">{use.client.name}</Link>
                        <span className="block text-xs text-gray-500">{use.client.email}</span>
                      </td>
                      <td className="py-2 pr-3 text-gray-600">{use.usedAt ? new Date(use.usedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""}</td>
                      <td className="py-2 pr-3 text-gray-600">{use.locationName}</td>
                      <td className="py-2 text-right tabular-nums">{use.refunded ? <span className="text-gray-400">Refunded</span> : money(use.amountMinor, use.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
