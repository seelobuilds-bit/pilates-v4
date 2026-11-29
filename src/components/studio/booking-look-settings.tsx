"use client"

// Settings > Branding > "Booking page look". Only shown while CURRENT has switched on the studio's
// own look on booking pages (`booking.studioBranding`). The studio picks a second colour and a
// background colour; its logo (above) and fonts (App Branding) are used as they are. A small
// preview shows the colours the pages will really use after the readability checks.

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { resolveBrandPalette } from "@/components/booking/brand-contrast"
import { buildStudioPageBranding } from "@/components/booking/studio-page-branding"
import { normalizeHexColor } from "@/lib/brand-color"

type LookResponse = {
  enabled: boolean
  secondaryColor: string | null
  backgroundColor: string | null
}

function ColourField({
  id,
  label,
  help,
  value,
  placeholder,
  onChange,
}: {
  id: string
  label: string
  help: string
  value: string
  placeholder: string
  onChange: (next: string) => void
}) {
  const valid = normalizeHexColor(value)
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={valid || placeholder}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 w-12 cursor-pointer rounded border"
        />
        <Input id={id} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className="w-32" />
        {value ? (
          <button type="button" className="text-xs font-medium text-gray-500 underline underline-offset-2" onClick={() => onChange("")}>
            Clear
          </button>
        ) : null}
      </div>
      <p className="text-xs text-gray-500">{help}</p>
      {value && !valid ? <p className="text-xs text-red-600">Use a colour code like #40644C.</p> : null}
    </div>
  )
}

export function BookingLookSettings({ primaryColor, readOnly = false }: { primaryColor: string; readOnly?: boolean }) {
  const [loaded, setLoaded] = useState<LookResponse | null>(null)
  const [secondary, setSecondary] = useState("")
  const [background, setBackground] = useState("")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)

  useEffect(() => {
    let active = true
    fetch("/api/studio/settings/booking-look", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: LookResponse | null) => {
        if (!active || !data) return
        setLoaded(data)
        setSecondary(data.secondaryColor || "")
        setBackground(data.backgroundColor || "")
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  if (!loaded?.enabled) return null

  const preview = buildStudioPageBranding({
    primaryColor,
    secondaryColor: normalizeHexColor(secondary),
    backgroundColor: normalizeHexColor(background),
  }).palette
  const brand = resolveBrandPalette(primaryColor)
  const backgroundAdjusted = Boolean(normalizeHexColor(background)) && preview.background !== normalizeHexColor(background)
  const secondaryAdjusted = Boolean(normalizeHexColor(secondary)) && preview.ink !== normalizeHexColor(secondary)
  const canSave = !readOnly && (!secondary || normalizeHexColor(secondary)) && (!background || normalizeHexColor(background))

  const save = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetch("/api/studio/settings/booking-look", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secondaryColor: secondary || null, backgroundColor: background || null }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Your booking page look couldn't be saved.")
      setLoaded(data)
      setSecondary(data.secondaryColor || "")
      setBackground(data.backgroundColor || "")
      setMessage({ type: "success", text: "Saved. Your booking pages use these colours now." })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Your booking page look couldn't be saved." })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 p-4" data-testid="booking-look-settings">
      <div>
        <p className="text-sm font-semibold text-gray-900">Booking page look</p>
        <p className="text-xs text-gray-500">
          Your booking, account and checkout pages use your logo (above), your main colour, the two colours below and
          your fonts from App Branding. Classes and studios can each have a photo: add them on each class and each location.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <ColourField
          id="booking-look-secondary"
          label="Second colour"
          help="For links, prices and small details. Leave empty to use your main colour."
          value={secondary}
          placeholder="#40644c"
          onChange={setSecondary}
        />
        <ColourField
          id="booking-look-background"
          label="Background colour"
          help="Behind the cards on every page. Leave empty for light grey."
          value={background}
          placeholder="#f2f2f2"
          onChange={setBackground}
        />
      </div>

      <div className="rounded-xl p-4" style={{ backgroundColor: preview.background }} aria-label="Preview">
        <div className="rounded-xl border p-4" style={{ backgroundColor: preview.surface, borderColor: preview.border }}>
          <p className="text-sm font-semibold text-gray-900">Reformer Classic</p>
          <p className="text-xs text-gray-500">Tomorrow 9:30 · 50 min</p>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-sm font-semibold" style={{ color: preview.ink }}>€24</span>
            <span className="rounded-lg px-3 py-1.5 text-sm font-semibold" style={{ backgroundColor: brand.primary, color: brand.onPrimary }}>
              Book
            </span>
          </div>
        </div>
      </div>

      {backgroundAdjusted || secondaryAdjusted || brand.isPale ? (
        <p className="text-xs text-gray-600">
          So everything stays easy to read, the pages use
          {backgroundAdjusted ? ` a slightly lighter background (${preview.background})` : ""}
          {backgroundAdjusted && secondaryAdjusted ? " and" : ""}
          {secondaryAdjusted ? ` a slightly darker second colour (${preview.ink})` : ""}
          {(backgroundAdjusted || secondaryAdjusted) && brand.isPale ? ", and" : ""}
          {brand.isPale ? " dark text on your main colour" : ""}.
        </p>
      ) : null}

      {message ? (
        <p className={`text-sm ${message.type === "success" ? "text-emerald-600" : "text-red-600"}`}>{message.text}</p>
      ) : null}
      <Button type="button" variant="outline" disabled={!canSave || saving} onClick={() => void save()}>
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        Save booking page look
      </Button>
    </div>
  )
}
