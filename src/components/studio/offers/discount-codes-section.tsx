"use client"

import { useEffect, useMemo, useState } from "react"
import { Check, Copy, Loader2, Pencil, Plus, Tag } from "lucide-react"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { MoreOptions } from "./more-options"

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
  minimumSubtotalMinor: number | null
  active: boolean
  startsAt: string | null
  endsAt: string | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  newClientsOnly: boolean
  releaseOnFreeCancel: boolean
  appliesTo: string[]
  locationIds: string[]
  classTypeIds: string[]
  _count: { redemptions: number; campaigns: number }
}

const PURCHASE_TYPES = [
  ["SINGLE", "Single classes"],
  ["INTRO", "Welcome offer"],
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
  releaseOnFreeCancel: true,
  appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"],
  locationIds: [] as string[],
  classTypeIds: [] as string[],
}

type PromotionForm = typeof initialForm

function toDateTimeLocal(value: string | null) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return localDate.toISOString().slice(0, 16)
}

function toPromotionForm(promotion: Promotion, studioCurrency: string): PromotionForm {
  const currency = promotion.currency || studioCurrency
  return {
    name: promotion.name,
    code: promotion.code,
    description: promotion.description || "",
    discountType: promotion.discountType,
    percentOff: promotion.percentOff === null ? "" : String(promotion.percentOff),
    amountOffMajor: promotion.amountOffMinor === null
      ? ""
      : String(toMajorCurrencyAmount(promotion.amountOffMinor, currency)),
    currency,
    minimumSubtotalMajor: promotion.minimumSubtotalMinor === null
      ? ""
      : String(toMajorCurrencyAmount(promotion.minimumSubtotalMinor, currency)),
    startsAt: toDateTimeLocal(promotion.startsAt),
    endsAt: toDateTimeLocal(promotion.endsAt),
    maxRedemptions: promotion.maxRedemptions === null ? "" : String(promotion.maxRedemptions),
    maxRedemptionsPerClient: String(promotion.maxRedemptionsPerClient),
    newClientsOnly: promotion.newClientsOnly,
    releaseOnFreeCancel: promotion.releaseOnFreeCancel !== false,
    appliesTo: [...promotion.appliesTo],
    locationIds: [...promotion.locationIds],
    classTypeIds: [...promotion.classTypeIds],
  }
}

function promotionPayload(form: PromotionForm) {
  return {
    ...form,
    startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
    endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
  }
}

function PromotionFields({
  form,
  setForm,
  locations,
  classTypes,
  codeIsLocked = false,
}: {
  form: PromotionForm
  setForm: (next: PromotionForm) => void
  locations: ScopeOption[]
  classTypes: ScopeOption[]
  codeIsLocked?: boolean
}) {
  function toggleArray(field: "appliesTo" | "locationIds" | "classTypeIds", value: string) {
    setForm({
      ...form,
      [field]: form[field].includes(value)
        ? form[field].filter((entry) => entry !== value)
        : [...form[field], value],
    })
  }

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label>Name (only you see this)</Label>
          <Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Summer email offer" />
        </div>
        <div className="space-y-2">
          <Label>Code</Label>
          <Input
            required
            disabled={codeIsLocked}
            value={form.code}
            onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase().replace(/\s/g, "") })}
            placeholder="SUMMER20"
          />
          {codeIsLocked ? <p className="text-xs text-gray-500">The code stays fixed so existing links continue to work.</p> : null}
        </div>
        <div className="space-y-2">
          <Label>Discount type</Label>
          <Select value={form.discountType} onValueChange={(discountType) => setForm({ ...form, discountType: discountType as PromotionForm["discountType"] })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="PERCENT_OFF">Percentage off</SelectItem>
              <SelectItem value="AMOUNT_OFF">Fixed amount off</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {form.discountType === "PERCENT_OFF" ? (
          <div className="space-y-2">
            <Label>Percentage</Label>
            <Input required type="number" min="0.1" max="99.9" step="0.1" value={form.percentOff} onChange={(event) => setForm({ ...form, percentOff: event.target.value })} />
          </div>
        ) : (
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <div className="space-y-2">
              <Label>Amount off</Label>
              <Input required type="number" min="0.01" step="0.01" value={form.amountOffMajor} onChange={(event) => setForm({ ...form, amountOffMajor: event.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Currency</Label>
              <Input value={form.currency.toUpperCase()} onChange={(event) => setForm({ ...form, currency: event.target.value.toLowerCase() })} maxLength={3} />
            </div>
          </div>
        )}
      </div>

      <div>
        <Label>Works on</Label>
        <div className="mt-2 flex flex-wrap gap-2">
          {PURCHASE_TYPES.map(([value, label]) => {
            const on = form.appliesTo.includes(value)
            return (
              <button
                key={value}
                type="button"
                aria-pressed={on}
                onClick={() => toggleArray("appliesTo", value)}
                className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                  on ? "border-violet-200 bg-violet-50 text-violet-700" : "border-gray-200 bg-white text-gray-500"
                }`}
              >
                {on ? <Check className="mr-1 inline h-3.5 w-3.5" /> : null}
                {label}
              </button>
            )
          })}
        </div>
      </div>

      <label className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 p-4">
        <span>
          <span className="block text-sm font-medium">New customers only</span>
          <span className="block text-xs text-gray-500">Only people who have never booked a class with you (cancelled bookings don&apos;t count).</span>
        </span>
        <Switch checked={form.newClientsOnly} onCheckedChange={(newClientsOnly) => setForm({ ...form, newClientsOnly })} />
      </label>

      <MoreOptions
        hint="A note, minimum spend, how many times it can be used, dates, locations and classes"
        startOpen={Boolean(
          form.description ||
            form.minimumSubtotalMajor ||
            form.maxRedemptions ||
            form.maxRedemptionsPerClient !== "1" ||
            form.startsAt ||
            form.endsAt ||
            form.locationIds.length > 0 ||
            form.classTypeIds.length > 0 ||
            !form.releaseOnFreeCancel
        )}
        testId="code-more-options"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2 md:col-span-2">
            <Label>Note (only you see this)</Label>
            <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Optional" />
          </div>
          <div className="space-y-2">
            <Label>Minimum spend ({form.currency.toUpperCase()})</Label>
            <Input type="number" min="0" step="0.01" value={form.minimumSubtotalMajor} onChange={(event) => setForm({ ...form, minimumSubtotalMajor: event.target.value })} placeholder="No minimum" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label>Total uses</Label>
              <Input type="number" min="1" value={form.maxRedemptions} onChange={(event) => setForm({ ...form, maxRedemptions: event.target.value })} placeholder="No limit" />
            </div>
            <div className="space-y-2">
              <Label>Uses per customer</Label>
              <Input type="number" min="1" value={form.maxRedemptionsPerClient} onChange={(event) => setForm({ ...form, maxRedemptionsPerClient: event.target.value })} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Starts</Label>
            <Input type="datetime-local" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label>Ends</Label>
            <Input type="datetime-local" value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} />
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <Label>Locations</Label>
            <p className="text-xs text-gray-500">None ticked means all.</p>
            <div className="mt-2 max-h-32 space-y-2 overflow-auto">
              {locations.map((option) => (
                <label key={option.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.locationIds.includes(option.id)} onChange={() => toggleArray("locationIds", option.id)} /> {option.name}
                </label>
              ))}
            </div>
          </div>
          <div>
            <Label>Classes</Label>
            <p className="text-xs text-gray-500">None ticked means all.</p>
            <div className="mt-2 max-h-32 space-y-2 overflow-auto">
              {classTypes.map((option) => (
                <label key={option.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.classTypeIds.includes(option.id)} onChange={() => toggleArray("classTypeIds", option.id)} /> {option.name}
                </label>
              ))}
            </div>
          </div>
        </div>

        <label className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 p-4">
          <span>
            <span className="block text-sm font-medium">Give the use back if a free booking is cancelled in time</span>
            <span className="block text-xs text-gray-500">
              A fixed amount off that covers a drop-in class&apos;s whole price books it for free. If the customer cancels in time, they can use the code again. Late cancels and no-shows keep the use; the studio removing them or cancelling the class always gives it back.
            </span>
          </span>
          <Switch checked={form.releaseOnFreeCancel} onCheckedChange={(releaseOnFreeCancel) => setForm({ ...form, releaseOnFreeCancel })} />
        </label>
      </MoreOptions>
    </>
  )
}

// Marketing > Offers > Discount codes: codes customers type at checkout or get in a link.
// The list comes first; "New code" opens the form, and its rarely used settings are folded away.
export function DiscountCodesSection() {
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [locations, setLocations] = useState<ScopeOption[]>([])
  const [classTypes, setClassTypes] = useState<ScopeOption[]>([])
  const [subdomain, setSubdomain] = useState("")
  const [studioCurrency, setStudioCurrency] = useState("eur")
  const [form, setForm] = useState(initialForm)
  const [editingPromotion, setEditingPromotion] = useState<Promotion | null>(null)
  const [editForm, setEditForm] = useState<PromotionForm | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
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
      const currency = String(settings.stripeCurrency || "eur").toLowerCase()
      setSubdomain(settings.subdomain || "")
      setStudioCurrency(currency)
      setForm((current) => ({ ...current, currency }))
    }
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  const activeCount = useMemo(() => promotions.filter((promotion) => promotion.active).length, [promotions])

  async function createPromotion(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const response = await fetch("/api/studio/promotions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(promotionPayload(form)),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setError(data?.error || "Failed to create discount code")
        return
      }
      setForm({ ...initialForm, currency: studioCurrency })
      setCreating(false)
      await load()
    } catch {
      setError("Failed to create discount code")
    } finally {
      setSaving(false)
    }
  }

  function openEditor(promotion: Promotion) {
    setEditingPromotion(promotion)
    setEditForm(toPromotionForm(promotion, studioCurrency))
    setEditError(null)
  }

  function closeEditor() {
    if (editSaving) return
    setEditingPromotion(null)
    setEditForm(null)
    setEditError(null)
  }

  async function updatePromotion(event: React.FormEvent) {
    event.preventDefault()
    if (!editingPromotion || !editForm) return
    setEditSaving(true)
    setEditError(null)
    try {
      const response = await fetch(`/api/studio/promotions/${editingPromotion.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(promotionPayload(editForm)),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setEditError(data?.error || "Failed to update discount code")
        return
      }
      setEditingPromotion(null)
      setEditForm(null)
      await load()
    } catch {
      setEditError("Failed to update discount code")
    } finally {
      setEditSaving(false)
    }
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

  function discountLabel(promotion: Promotion) {
    if (promotion.discountType === "PERCENT_OFF") return `${promotion.percentOff}% off`
    const currency = promotion.currency || studioCurrency
    return `${currency.toUpperCase()} ${toMajorCurrencyAmount(promotion.amountOffMinor || 0, currency).toFixed(2)} off`
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Discount codes</h2>
          <p className="mt-1 text-sm text-gray-500">Codes customers type at checkout, or get in a booking link, email or text. Includes free-class voucher codes.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="outline" className="w-fit rounded-full">{activeCount} active</Badge>
          <Button type="button" onClick={() => { setError(null); setCreating(true) }} data-testid="code-new">
            <Plus className="mr-2 h-4 w-4" />New code
          </Button>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="font-semibold text-gray-900">Your codes</h2>
        {loading ? (
          <div className="py-8 text-center text-gray-500">
            <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading codes…
          </div>
        ) : promotions.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">No discount codes yet. Press &quot;New code&quot; to make your first one.</p>
        ) : promotions.map((promotion) => (
          <Card key={promotion.id} className="border-0 shadow-sm">
            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-gray-100 px-2 py-1 font-mono text-sm font-semibold">{promotion.code}</span>
                  <Badge variant={promotion.active ? "default" : "outline"}>{promotion.active ? "Active" : "Paused"}</Badge>
                </div>
                <p className="mt-2 font-medium text-gray-900">{promotion.name}</p>
                <p className="text-sm text-gray-500">{discountLabel(promotion)} · used {promotion._count.redemptions} time{promotion._count.redemptions === 1 ? "" : "s"} · in {promotion._count.campaigns} campaign{promotion._count.campaigns === 1 ? "" : "s"}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" onClick={() => openEditor(promotion)}>
                  <Pencil className="mr-2 h-4 w-4" />Edit
                </Button>
                <Button type="button" variant="outline" onClick={() => copyLink(promotion)}>
                  {copied === promotion.id ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copied === promotion.id ? "Copied" : "Copy booking link"}
                </Button>
                <Switch
                  checked={promotion.active}
                  aria-label={`${promotion.active ? "Pause" : "Activate"} ${promotion.code}`}
                  onCheckedChange={(active) => void setPromotionActive(promotion, active)}
                />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={creating} onOpenChange={(open) => { if (!open && !saving) setCreating(false) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>New discount code</DialogTitle>
            <DialogDescription>Capitals don&apos;t matter when a customer types it, and only one code can be used per purchase.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createPromotion} className="space-y-5">
            <PromotionFields form={form} setForm={setForm} locations={locations} classTypes={classTypes} />
            {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreating(false)} disabled={saving}>Cancel</Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Tag className="mr-2 h-4 w-4" />}
                Create code
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingPromotion)} onOpenChange={(open) => { if (!open) closeEditor() }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Edit discount code</DialogTitle>
            <DialogDescription>Changes apply to future uses. Completed redemptions keep their original discount details.</DialogDescription>
          </DialogHeader>
          {editForm ? (
            <form onSubmit={updatePromotion} className="space-y-5">
              <PromotionFields
                form={editForm}
                setForm={setEditForm}
                locations={locations}
                classTypes={classTypes}
                codeIsLocked
              />
              {editError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{editError}</p> : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeEditor} disabled={editSaving}>Cancel</Button>
                <Button type="submit" disabled={editSaving}>
                  {editSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Save changes
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
