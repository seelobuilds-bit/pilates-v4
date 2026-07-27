"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Copy, Loader2, Plus, Tag } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"

type ScopeOption = { id: string; name: string }
type Promotion = {
  id: string
  name: string
  code: string
  description: string | null
  discountType: "PERCENT_OFF" | "AMOUNT_OFF"
  percentOff: number | null
  amountOffMinor: number | null
  currency: string | null
  active: boolean
  startsAt: string | null
  endsAt: string | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  newClientsOnly: boolean
  appliesTo: string[]
  _count: { redemptions: number; campaigns: number }
}

const PURCHASE_TYPES = [
  ["SINGLE", "Single classes"],
  ["INTRO", "Intro offers"],
  ["PACK", "Class packs"],
  ["MEMBERSHIP", "First membership payment"],
] as const

const initialForm = {
  name: "",
  code: "",
  description: "",
  discountType: "PERCENT_OFF" as "PERCENT_OFF" | "AMOUNT_OFF",
  percentOff: "20",
  amountOffMajor: "",
  currency: "eur",
  minimumSubtotalMajor: "",
  startsAt: "",
  endsAt: "",
  maxRedemptions: "",
  maxRedemptionsPerClient: "1",
  newClientsOnly: false,
  appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"],
  locationIds: [] as string[],
  classTypeIds: [] as string[],
}

export default function PromotionsPage() {
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [locations, setLocations] = useState<ScopeOption[]>([])
  const [classTypes, setClassTypes] = useState<ScopeOption[]>([])
  const [subdomain, setSubdomain] = useState("")
  const [form, setForm] = useState(initialForm)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    const [promotionsRes, locationsRes, classTypesRes, settingsRes] = await Promise.all([
      fetch("/api/studio/promotions", { cache: "no-store" }),
      fetch("/api/studio/locations"),
      fetch("/api/studio/class-types"),
      fetch("/api/studio/settings"),
    ])
    if (promotionsRes.ok) setPromotions((await promotionsRes.json()).promotions || [])
    if (locationsRes.ok) setLocations(await locationsRes.json())
    if (classTypesRes.ok) setClassTypes(await classTypesRes.json())
    if (settingsRes.ok) {
      const settings = await settingsRes.json()
      setSubdomain(settings.subdomain || "")
      setForm((current) => ({ ...current, currency: String(settings.stripeCurrency || "eur").toLowerCase() }))
    }
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  const activeCount = useMemo(() => promotions.filter((promotion) => promotion.active).length, [promotions])

  function toggleArray(field: "appliesTo" | "locationIds" | "classTypeIds", value: string) {
    setForm((current) => ({
      ...current,
      [field]: current[field].includes(value)
        ? current[field].filter((entry) => entry !== value)
        : [...current[field], value],
    }))
  }

  async function createPromotion(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    const response = await fetch("/api/studio/promotions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      }),
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      setError(data?.error || "Failed to create discount code")
      setSaving(false)
      return
    }
    setForm((current) => ({ ...initialForm, currency: current.currency }))
    await load()
    setSaving(false)
  }

  async function setPromotionActive(promotion: Promotion, active: boolean) {
    setPromotions((current) => current.map((item) => item.id === promotion.id ? { ...item, active } : item))
    const response = await fetch(`/api/studio/promotions/${promotion.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    })
    if (!response.ok) {
      setPromotions((current) => current.map((item) => item.id === promotion.id ? { ...item, active: promotion.active } : item))
    }
  }

  async function copyLink(promotion: Promotion) {
    if (!subdomain) return
    const url = `${window.location.origin}/${encodeURIComponent(subdomain)}/book?promo=${encodeURIComponent(promotion.code)}`
    await navigator.clipboard.writeText(url)
    setCopied(promotion.id)
    window.setTimeout(() => setCopied(null), 1600)
  }

  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <Link href="/studio/marketing" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" /> Back to Marketing
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Promotions & Discount Codes</h1>
            <p className="mt-1 text-sm text-gray-500">Create controlled codes for booking links, embeds, email, and SMS campaigns.</p>
          </div>
          <Badge variant="outline" className="w-fit rounded-full">{activeCount} active</Badge>
        </div>
      </div>

      <Card className="border-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100"><Plus className="h-5 w-5 text-violet-700" /></div>
            <div><h2 className="font-semibold text-gray-900">Create discount code</h2><p className="text-sm text-gray-500">Codes are case-insensitive and cannot stack.</p></div>
          </div>
          <form onSubmit={createPromotion} className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2"><Label>Internal name</Label><Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Summer email offer" /></div>
              <div className="space-y-2"><Label>Code</Label><Input required value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase().replace(/\s/g, "") })} placeholder="SUMMER20" /></div>
              <div className="space-y-2 md:col-span-2"><Label>Description</Label><Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Optional internal note" /></div>
              <div className="space-y-2"><Label>Discount type</Label><Select value={form.discountType} onValueChange={(value) => setForm({ ...form, discountType: value as typeof form.discountType })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="PERCENT_OFF">Percentage off</SelectItem><SelectItem value="AMOUNT_OFF">Fixed amount off</SelectItem></SelectContent></Select></div>
              {form.discountType === "PERCENT_OFF" ? (
                <div className="space-y-2"><Label>Percentage</Label><Input required type="number" min="0.1" max="99.9" step="0.1" value={form.percentOff} onChange={(event) => setForm({ ...form, percentOff: event.target.value })} /></div>
              ) : (
                <div className="grid grid-cols-[1fr_110px] gap-2"><div className="space-y-2"><Label>Amount off</Label><Input required type="number" min="0.01" step="0.01" value={form.amountOffMajor} onChange={(event) => setForm({ ...form, amountOffMajor: event.target.value })} /></div><div className="space-y-2"><Label>Currency</Label><Input value={form.currency.toUpperCase()} onChange={(event) => setForm({ ...form, currency: event.target.value.toLowerCase() })} maxLength={3} /></div></div>
              )}
              <div className="space-y-2"><Label>Minimum spend ({form.currency.toUpperCase()})</Label><Input type="number" min="0" step="0.01" value={form.minimumSubtotalMajor} onChange={(event) => setForm({ ...form, minimumSubtotalMajor: event.target.value })} placeholder="No minimum" /></div>
              <div className="grid grid-cols-2 gap-2"><div className="space-y-2"><Label>Total uses</Label><Input type="number" min="1" value={form.maxRedemptions} onChange={(event) => setForm({ ...form, maxRedemptions: event.target.value })} placeholder="Unlimited" /></div><div className="space-y-2"><Label>Per client</Label><Input type="number" min="1" value={form.maxRedemptionsPerClient} onChange={(event) => setForm({ ...form, maxRedemptionsPerClient: event.target.value })} /></div></div>
              <div className="space-y-2"><Label>Starts</Label><Input type="datetime-local" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></div>
              <div className="space-y-2"><Label>Ends</Label><Input type="datetime-local" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} /></div>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              <div><Label>Eligible purchases</Label><div className="mt-2 space-y-2">{PURCHASE_TYPES.map(([value, label]) => <label key={value} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.appliesTo.includes(value)} onChange={() => toggleArray("appliesTo", value)} /> {label}</label>)}</div></div>
              <div><Label>Locations</Label><p className="text-xs text-gray-500">None selected means all.</p><div className="mt-2 max-h-32 space-y-2 overflow-auto">{locations.map((option) => <label key={option.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.locationIds.includes(option.id)} onChange={() => toggleArray("locationIds", option.id)} /> {option.name}</label>)}</div></div>
              <div><Label>Class types</Label><p className="text-xs text-gray-500">None selected means all.</p><div className="mt-2 max-h-32 space-y-2 overflow-auto">{classTypes.map((option) => <label key={option.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.classTypeIds.includes(option.id)} onChange={() => toggleArray("classTypeIds", option.id)} /> {option.name}</label>)}</div></div>
            </div>
            <label className="flex items-center justify-between rounded-xl border border-gray-200 p-4"><span><span className="block text-sm font-medium">New clients only</span><span className="block text-xs text-gray-500">Requires no previous non-cancelled booking.</span></span><Switch checked={form.newClientsOnly} onCheckedChange={(newClientsOnly) => setForm({ ...form, newClientsOnly })} /></label>
            {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
            <Button type="submit" disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Tag className="mr-2 h-4 w-4" />}Create code</Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="font-semibold text-gray-900">Existing codes</h2>
        {loading ? <div className="py-8 text-center text-gray-500"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading codes…</div> : promotions.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">No discount codes yet.</p> : promotions.map((promotion) => (
          <Card key={promotion.id} className="border-0 shadow-sm"><CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="rounded-md bg-gray-100 px-2 py-1 font-mono text-sm font-semibold">{promotion.code}</span><Badge variant={promotion.active ? "default" : "outline"}>{promotion.active ? "Active" : "Paused"}</Badge></div><p className="mt-2 font-medium text-gray-900">{promotion.name}</p><p className="text-sm text-gray-500">{promotion.discountType === "PERCENT_OFF" ? `${promotion.percentOff}% off` : `${promotion.currency?.toUpperCase()} ${((promotion.amountOffMinor || 0) / 100).toFixed(2)} off`} · {promotion._count.redemptions} redeemed · {promotion._count.campaigns} campaigns</p></div><div className="flex items-center gap-3"><Button type="button" variant="outline" onClick={() => copyLink(promotion)}>{copied === promotion.id ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied === promotion.id ? "Copied" : "Copy booking link"}</Button><Switch checked={promotion.active} onCheckedChange={(active) => void setPromotionActive(promotion, active)} /></div></CardContent></Card>
        ))}
      </div>
    </div>
  )
}
