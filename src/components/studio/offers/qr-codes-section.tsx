"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Check, Copy, Download, Loader2, Pause, Pencil, Play, Plus, QrCode, Trash2, Users } from "lucide-react"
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
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"

type Destination = "BOOKING_PAGE" | "EVENT" | "SPECIAL_OFFER" | "APP_DOWNLOAD"
type Stats = { scans: number; people: number; signups: number; booked: number; bookings: number; codeUses: number; money: Record<string, number> }
type QrCodeItem = {
  id: string
  name: string
  url: string
  destination: Destination
  locationId: string | null
  classSessionId: string | null
  specialOfferId: string | null
  promotionId: string | null
  emailCodeOnSignup: boolean
  iosAppUrl: string | null
  androidAppUrl: string | null
  paused: boolean
  stats: Stats
}
type Choices = {
  timeZone: string
  locations: Array<{ id: string; name: string }>
  events: Array<{ id: string; name: string; startTime: string; locationName: string | null }>
  offers: Array<{ id: string; name: string }>
  promotions: Array<{ id: string; name: string; code: string; value: string; newClientsOnly: boolean }>
}
type Signup = { id: string; signedUpAt: string; bookings: number; client: { id: string; name: string; email: string } }

const DESTINATIONS: ReadonlyArray<{ value: Destination; title: string; detail: string }> = [
  { value: "BOOKING_PAGE", title: "Booking page", detail: "Your timetable, at one location if you pick one." },
  { value: "EVENT", title: "One event", detail: "Opens that event, ready to book." },
  { value: "SPECIAL_OFFER", title: "A special offer", detail: "Opens one of your special offer links." },
  { value: "APP_DOWNLOAD", title: "Download the app", detail: "iPhones go to the App Store, Android phones to Google Play." },
]

const emptyForm = {
  name: "",
  destination: "BOOKING_PAGE" as Destination,
  locationId: "",
  classSessionId: "",
  specialOfferId: "",
  promotionId: "",
  emailCodeOnSignup: true,
  iosAppUrl: "",
  androidAppUrl: "",
}
type QrForm = typeof emptyForm

function formFromCode(code: QrCodeItem): QrForm {
  return {
    name: code.name,
    destination: code.destination,
    locationId: code.locationId || "",
    classSessionId: code.classSessionId || "",
    specialOfferId: code.specialOfferId || "",
    promotionId: code.promotionId || "",
    emailCodeOnSignup: code.emailCodeOnSignup || !code.promotionId,
    iosAppUrl: code.iosAppUrl || "",
    androidAppUrl: code.androidAppUrl || "",
  }
}

function moneySummary(values: Record<string, number>) {
  const entries = Object.entries(values).filter(([, amount]) => amount > 0)
  return entries.length
    ? entries.map(([currency, amount]) => formatCurrency(toMajorCurrencyAmount(amount, currency), currency, "en-IE")).join(" · ")
    : "No sales yet"
}

function eventLabel(event: Choices["events"][number], timeZone: string) {
  let when = ""
  try {
    when = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(event.startTime))
  } catch {
    when = new Date(event.startTime).toLocaleString("en-GB")
  }
  return `${event.name} · ${when}${event.locationName ? ` · ${event.locationName}` : ""}`
}

function QrFields({ form, setForm, choices }: { form: QrForm; setForm: (next: QrForm) => void; choices: Choices }) {
  const takesCode = form.destination === "BOOKING_PAGE" || form.destination === "EVENT"
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="qr-name">Name</Label>
        <Input id="qr-name" value={form.name} maxLength={80} placeholder="Leaflets: cafés in town" onChange={(event) => setForm({ ...form, name: event.target.value })} />
        <p className="text-xs text-gray-500">Only you see this. Use a name per batch of leaflets or posters so you can compare them.</p>
      </div>

      <div>
        <Label>Where does it go?</Label>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          {DESTINATIONS.map((option) => {
            const selected = form.destination === option.value
            return (
              <label key={option.value} className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${selected ? "border-violet-500 bg-violet-50" : "border-gray-200 bg-white"}`}>
                <input type="radio" name="qr-destination" className="mt-1" checked={selected} onChange={() => setForm({ ...form, destination: option.value })} />
                <span>
                  <span className="block text-sm font-semibold text-gray-900">{option.title}</span>
                  <span className="block text-xs text-gray-500">{option.detail}</span>
                </span>
              </label>
            )
          })}
        </div>
      </div>

      {form.destination === "BOOKING_PAGE" && choices.locations.length > 1 ? (
        <div className="space-y-2">
          <Label htmlFor="qr-location">Location (optional)</Label>
          <select id="qr-location" className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" value={form.locationId} onChange={(event) => setForm({ ...form, locationId: event.target.value })}>
            <option value="">Let them choose</option>
            {choices.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
        </div>
      ) : null}

      {form.destination === "EVENT" ? (
        <div className="space-y-2">
          <Label htmlFor="qr-event">Event</Label>
          {choices.events.length === 0 && !form.classSessionId ? (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">No upcoming events. Tick &quot;This is an event&quot; on a class type and add a date first.</p>
          ) : (
            <select id="qr-event" className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" value={form.classSessionId} onChange={(event) => setForm({ ...form, classSessionId: event.target.value })}>
              <option value="">Choose an event</option>
              {form.classSessionId && !choices.events.some((event) => event.id === form.classSessionId) ? <option value={form.classSessionId}>The event already set (finished)</option> : null}
              {choices.events.map((event) => <option key={event.id} value={event.id}>{eventLabel(event, choices.timeZone)}</option>)}
            </select>
          )}
          <p className="text-xs text-gray-500">After the event, the code opens your booking page.</p>
        </div>
      ) : null}

      {form.destination === "SPECIAL_OFFER" ? (
        <div className="space-y-2">
          <Label htmlFor="qr-offer">Special offer</Label>
          {choices.offers.length === 0 && !form.specialOfferId ? (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">No special offers yet. Make one in Special offer links first.</p>
          ) : (
            <select id="qr-offer" className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" value={form.specialOfferId} onChange={(event) => setForm({ ...form, specialOfferId: event.target.value })}>
              <option value="">Choose an offer</option>
              {form.specialOfferId && !choices.offers.some((offer) => offer.id === form.specialOfferId) ? <option value={form.specialOfferId}>The offer already set (ended)</option> : null}
              {choices.offers.map((offer) => <option key={offer.id} value={offer.id}>{offer.name}</option>)}
            </select>
          )}
          <p className="text-xs text-gray-500">When the offer ends, the code opens your booking page.</p>
        </div>
      ) : null}

      {form.destination === "APP_DOWNLOAD" ? (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="qr-ios">App Store link</Label>
            <Input id="qr-ios" value={form.iosAppUrl} placeholder="https://apps.apple.com/..." onChange={(event) => setForm({ ...form, iosAppUrl: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="qr-android">Google Play link</Label>
            <Input id="qr-android" value={form.androidAppUrl} placeholder="https://play.google.com/store/apps/..." onChange={(event) => setForm({ ...form, androidAppUrl: event.target.value })} />
          </div>
          <p className="text-xs text-gray-500 md:col-span-2">Computers open your booking page.</p>
        </div>
      ) : null}

      {takesCode ? (
        <div className="space-y-2">
          <Label htmlFor="qr-promotion">Discount code (optional)</Label>
          <select id="qr-promotion" className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" value={form.promotionId} onChange={(event) => setForm({ ...form, promotionId: event.target.value })}>
            <option value="">No discount</option>
            {form.promotionId && !choices.promotions.some((promotion) => promotion.id === form.promotionId) ? <option value={form.promotionId}>The code already set (no longer active)</option> : null}
            {choices.promotions.map((promotion) => (
              <option key={promotion.id} value={promotion.id}>
                {promotion.code} · {promotion.value}{promotion.newClientsOnly ? " · new customers only" : ""}
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-500">
            The code is filled in at checkout for anyone who scans. Make the code in Discount codes first; tick &quot;New customers only&quot; there for leaflets.
          </p>
          {form.promotionId ? (
            <label className="flex items-start gap-2 text-sm text-gray-700">
              <input type="checkbox" className="mt-1" checked={form.emailCodeOnSignup} onChange={(event) => setForm({ ...form, emailCodeOnSignup: event.target.checked })} />
              <span>Also email the code to people who sign up after scanning, so they still have it if they book later.</span>
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

// Marketing > Offers > QR codes: printable codes for leaflets, posters and events, each with its figures.
export function QrCodesSection() {
  const [codes, setCodes] = useState<QrCodeItem[]>([])
  const [choices, setChoices] = useState<Choices>({ timeZone: "Europe/London", locations: [], events: [], offers: [], promotions: [] })
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState<string | null>(null)
  const [form, setForm] = useState<QrForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<QrCodeItem | null>(null)
  const [editForm, setEditForm] = useState<QrForm | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<QrCodeItem | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [signupsFor, setSignupsFor] = useState<QrCodeItem | null>(null)
  const [signups, setSignups] = useState<Signup[] | null>(null)

  async function load() {
    setLoading(true)
    const response = await fetch("/api/studio/qr-codes", { cache: "no-store" })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      setPageError(data.error || "QR codes could not be loaded.")
    } else {
      setPageError(null)
      setCodes(data.codes || [])
      setChoices({
        timeZone: data.timeZone || "Europe/London",
        locations: data.locations || [],
        events: data.events || [],
        offers: data.offers || [],
        promotions: data.promotions || [],
      })
    }
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  async function send(url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || "The QR code could not be saved.")
    return data
  }

  async function createCode(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await send("/api/studio/qr-codes", "POST", form)
      setForm(emptyForm)
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The QR code could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  async function updateCode(event: React.FormEvent) {
    event.preventDefault()
    if (!editing || !editForm) return
    setEditSaving(true)
    setEditError(null)
    try {
      await send(`/api/studio/qr-codes/${editing.id}`, "PATCH", editForm)
      setEditing(null)
      setEditForm(null)
      await load()
    } catch (reason) {
      setEditError(reason instanceof Error ? reason.message : "The QR code could not be saved.")
    } finally {
      setEditSaving(false)
    }
  }

  async function setPaused(code: QrCodeItem, paused: boolean) {
    try {
      await send(`/api/studio/qr-codes/${code.id}`, "PATCH", { paused })
      await load()
    } catch (reason) {
      setPageError(reason instanceof Error ? reason.message : "The QR code could not be saved.")
    }
  }

  async function deleteCode() {
    if (!deleting) return
    try {
      await send(`/api/studio/qr-codes/${deleting.id}`, "DELETE")
      setDeleting(null)
      await load()
    } catch (reason) {
      setDeleting(null)
      setPageError(reason instanceof Error ? reason.message : "The QR code could not be deleted.")
    }
  }

  async function copyLink(code: QrCodeItem) {
    try {
      await navigator.clipboard.writeText(code.url)
      setCopied(code.id)
      window.setTimeout(() => setCopied(null), 1600)
    } catch {
      window.prompt("Copy this link", code.url)
    }
  }

  async function openSignups(code: QrCodeItem) {
    setSignupsFor(code)
    setSignups(null)
    const response = await fetch(`/api/studio/qr-codes/${code.id}`, { cache: "no-store" })
    const data = await response.json().catch(() => ({}))
    setSignups(response.ok ? data.signups || [] : [])
  }

  function destinationLabel(code: QrCodeItem) {
    const promotion = choices.promotions.find((item) => item.id === code.promotionId)
    const withCode = code.promotionId ? ` · code ${promotion ? `${promotion.code} (${promotion.value})` : "no longer active"}` : ""
    if (code.destination === "EVENT") {
      const event = choices.events.find((item) => item.id === code.classSessionId)
      return `Event: ${event ? eventLabel(event, choices.timeZone) : "finished, opens the booking page"}${withCode}`
    }
    if (code.destination === "SPECIAL_OFFER") {
      const offer = choices.offers.find((item) => item.id === code.specialOfferId)
      return `Special offer: ${offer ? offer.name : "ended, opens the booking page"}`
    }
    if (code.destination === "APP_DOWNLOAD") {
      return `Download the app${code.iosAppUrl ? " · App Store" : ""}${code.androidAppUrl ? " · Google Play" : ""}`
    }
    const location = choices.locations.find((item) => item.id === code.locationId)
    return `Booking page${location ? ` · ${location.name}` : ""}${withCode}`
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">QR codes</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Print a code on leaflets, posters or flyers for an event. Each code shows how many people scanned it, signed up and booked, so you can see which leaflets work. You can change where a code goes after printing.
          </p>
        </div>
        <Badge variant="outline" className="w-fit rounded-full">{codes.filter((code) => !code.paused).length} live</Badge>
      </div>

      {pageError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{pageError}</p> : null}

      <Card className="border-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
              <Plus className="h-5 w-5 text-violet-700" />
            </div>
            <div>
              <h2 className="font-semibold text-gray-900">Make a QR code</h2>
              <p className="text-sm text-gray-500">Then download it as PNG or SVG for your printer or designer.</p>
            </div>
          </div>
          <form onSubmit={createCode} className="space-y-5">
            <QrFields form={form} setForm={setForm} choices={choices} />
            {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <QrCode className="mr-2 h-4 w-4" />}
              Make QR code
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="font-semibold text-gray-900">Your QR codes</h2>
        {loading ? (
          <div className="py-8 text-center text-gray-500"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading QR codes…</div>
        ) : codes.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">No QR codes yet.</p>
        ) : codes.map((code) => (
          <Card key={code.id} className="border-0 shadow-sm" data-testid="qr-code-card">
            <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center">
              <img src={`/api/studio/qr-codes/${code.id}/image?format=svg`} alt={`QR code for ${code.name}`} className={`h-28 w-28 shrink-0 rounded-lg border border-gray-100 bg-white ${code.paused ? "opacity-40" : ""}`} />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-gray-900">{code.name}</p>
                  <Badge variant={code.paused ? "outline" : "default"}>{code.paused ? "Paused" : "Live"}</Badge>
                </div>
                <p className="text-sm text-gray-500">{destinationLabel(code)}</p>
                <div className="flex flex-wrap gap-2 text-sm tabular-nums">
                  <span className="rounded-full bg-gray-100 px-3 py-1"><b>{code.stats.scans}</b> scans{code.stats.people !== code.stats.scans ? ` (${code.stats.people} people)` : ""}</span>
                  <span className="rounded-full bg-gray-100 px-3 py-1"><b>{code.stats.signups}</b> sign-ups</span>
                  <span className="rounded-full bg-gray-100 px-3 py-1"><b>{code.stats.booked}</b> booked</span>
                  {code.promotionId ? <span className="rounded-full bg-gray-100 px-3 py-1"><b>{code.stats.codeUses}</b> used the code</span> : null}
                  <span className="rounded-full bg-gray-100 px-3 py-1">{moneySummary(code.stats.money)}</span>
                </div>
                <p className="break-all font-mono text-xs text-gray-400">{code.url}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 lg:max-w-xs lg:justify-end">
                <Button asChild>
                  <a href={`/api/studio/qr-codes/${code.id}/image?format=png&download=1`}><Download className="mr-2 h-4 w-4" />PNG</a>
                </Button>
                <Button asChild variant="outline">
                  <a href={`/api/studio/qr-codes/${code.id}/image?format=svg&download=1`}><Download className="mr-2 h-4 w-4" />SVG</a>
                </Button>
                <Button type="button" variant="outline" onClick={() => void copyLink(code)}>
                  {copied === code.id ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copied === code.id ? "Copied" : "Copy link"}
                </Button>
                <Button type="button" variant="outline" onClick={() => void openSignups(code)}>
                  <Users className="mr-2 h-4 w-4" />Sign-ups
                </Button>
                <Button type="button" variant="outline" onClick={() => { setEditing(code); setEditForm(formFromCode(code)); setEditError(null) }}>
                  <Pencil className="mr-2 h-4 w-4" />Edit
                </Button>
                <Button type="button" variant="ghost" onClick={() => void setPaused(code, !code.paused)}>
                  {code.paused ? <Play className="mr-2 h-4 w-4" /> : <Pause className="mr-2 h-4 w-4" />}
                  {code.paused ? "Restart" : "Pause"}
                </Button>
                <Button type="button" variant="ghost" className="text-red-600 hover:text-red-700" onClick={() => setDeleting(code)}>
                  <Trash2 className="mr-2 h-4 w-4" />Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open && !editSaving) { setEditing(null); setEditForm(null) } }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Edit QR code</DialogTitle>
            <DialogDescription>Printed copies keep working: they open the new place from now on. The figures so far are kept.</DialogDescription>
          </DialogHeader>
          {editForm ? (
            <form onSubmit={updateCode} className="space-y-5">
              <QrFields form={editForm} setForm={setEditForm} choices={choices} />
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

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleting?.name}?</DialogTitle>
            <DialogDescription>
              It disappears from this list. Printed copies keep working but open your plain booking page, with no discount. To stop a code for a while instead, use Pause.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={() => void deleteCode()}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(signupsFor)} onOpenChange={(open) => { if (!open) { setSignupsFor(null); setSignups(null) } }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{signupsFor?.name}</DialogTitle>
            <DialogDescription>New customers who made an account within 30 days of scanning this code, newest first.</DialogDescription>
          </DialogHeader>
          {signups === null ? (
            <div className="py-6 text-center text-gray-500"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div>
          ) : signups.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">Nobody has signed up from this code yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Signed up</th><th className="py-2 text-right">Bookings</th>
                  </tr>
                </thead>
                <tbody>
                  {signups.map((signup) => (
                    <tr key={signup.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/studio/clients/${signup.client.id}`} className="font-medium text-gray-900 hover:underline">{signup.client.name}</Link>
                        <span className="block text-xs text-gray-500">{signup.client.email}</span>
                      </td>
                      <td className="py-2 pr-3 text-gray-600">{new Date(signup.signedUpAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td>
                      <td className="py-2 text-right tabular-nums">{signup.bookings}</td>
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
