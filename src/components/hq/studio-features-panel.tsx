"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, RotateCcw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import type { StudioFeatureArea, StudioFeatureDefinition, StudioFeatureValue, StudioFeatureValues } from "@/lib/studio-features/types"
import { friendlyErrorMessage } from "@/lib/plain-words"

type FeaturesPayload = {
  studio: { id: string; name: string }
  areas: { id: StudioFeatureArea; label: string; description: string }[]
  features: StudioFeatureDefinition[]
  values: StudioFeatureValues
  changes: Record<string, { updatedAt: string; updatedBy: string | null }>
  schemaReady: boolean
}

const selectClass = "h-10 max-w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 disabled:opacity-50"
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

function isValidDraft(feature: StudioFeatureDefinition, value: StudioFeatureValue | undefined) {
  if (feature.type === "boolean") return typeof value === "boolean"
  if (feature.type === "choice") return feature.options.some((option) => option.value === value)
  if (feature.type === "number") return typeof value === "number" && Number.isInteger(value) && value >= feature.min && value <= feature.max
  return typeof value === "string" && value.trim().length <= feature.maxLength
}

function displayValue(feature: StudioFeatureDefinition, value: StudioFeatureValue) {
  if (feature.type === "boolean") return value ? "On" : "Off"
  if (feature.type === "choice") return feature.options.find((option) => option.value === value)?.label ?? String(value)
  if (feature.type === "number") return `${value}${feature.unit ? ` ${feature.unit}` : ""}`
  return String(value) || "Empty"
}

export function StudioFeaturesPanel({ studioId }: { studioId: string }) {
  const [data, setData] = useState<FeaturesPayload | null>(null)
  const [draft, setDraft] = useState<StudioFeatureValues>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/hq/studios/${studioId}/features`, { cache: "no-store" })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "Could not load this studio's features.")
      setData(payload)
      setDraft(payload.values)
    } catch (loadError) {
      setError(friendlyErrorMessage(loadError, "Could not load this studio's features."))
    } finally {
      setLoading(false)
    }
  }, [studioId])

  useEffect(() => {
    void load()
  }, [load])

  const editable = useMemo(() => (data ? data.features.filter((feature) => !feature.planned) : []), [data])
  const changedKeys = useMemo(
    () => (data ? editable.filter((feature) => draft[feature.key] !== data.values[feature.key]).map((feature) => feature.key) : []),
    [data, draft, editable]
  )
  const invalidKeys = editable.filter((feature) => !isValidDraft(feature, draft[feature.key])).map((feature) => feature.key)

  function setValue(key: string, value: StudioFeatureValue) {
    setNotice("")
    setDraft((current) => ({ ...current, [key]: value }))
  }

  async function save() {
    if (!data || saving || changedKeys.length === 0 || invalidKeys.length > 0) return
    setSaving(true)
    setError("")
    setNotice("")
    try {
      const values = Object.fromEntries(changedKeys.map((key) => [key, draft[key]]))
      const response = await fetch(`/api/hq/studios/${studioId}/features`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values }),
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "Could not save these settings.")
      setData({ ...data, values: payload.values, changes: payload.changes, schemaReady: payload.schemaReady })
      setDraft(payload.values)
      setNotice(`Saved ${changedKeys.length === 1 ? "1 change" : `${changedKeys.length} changes`} for ${data.studio.name}. They apply straight away.`)
    } catch (saveError) {
      setError(friendlyErrorMessage(saveError, "Could not save these settings."))
    } finally {
      setSaving(false)
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center gap-3 p-8 text-gray-600">
        <Loader2 className="h-5 w-5 animate-spin" />
        Loading features…
      </div>
    )
  }
  if (!data) {
    return (
      <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {error || "Could not load this studio's features."}{" "}
        <button className="underline" onClick={() => void load()}>Try again</button>
      </div>
    )
  }

  function control(feature: StudioFeatureDefinition) {
    const value = draft[feature.key]
    const id = `feature-${feature.key.replace(/\./g, "-")}`
    if (feature.type === "boolean") {
      return <Switch id={id} checked={value === true} disabled={saving} onCheckedChange={(checked) => setValue(feature.key, checked)} aria-label={feature.label} />
    }
    if (feature.type === "choice") {
      return (
        <select id={id} className={selectClass} value={String(value)} disabled={saving} onChange={(event) => setValue(feature.key, event.target.value)} aria-label={feature.label}>
          {feature.options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      )
    }
    if (feature.type === "number") {
      return (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            className="w-24"
            min={feature.min}
            max={feature.max}
            step={1}
            value={typeof value === "number" && Number.isFinite(value) ? value : ""}
            disabled={saving}
            onChange={(event) => setValue(feature.key, event.target.value === "" ? Number.NaN : Number(event.target.value))}
            aria-label={feature.label}
          />
          {feature.unit && <span className="text-sm text-gray-500">{feature.unit}</span>}
        </div>
      )
    }
    return <Input id={id} className="max-w-xs" maxLength={feature.maxLength} value={String(value ?? "")} placeholder={feature.placeholder} disabled={saving} onChange={(event) => setValue(feature.key, event.target.value)} aria-label={feature.label} />
  }

  return (
    <div className="space-y-6 pb-6">
      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Features &amp; rules</CardTitle>
          <CardDescription>
            Switch features on or off for {data.studio.name} and set its rules. Changes apply straight away and only affect this studio. Switches marked
            &nbsp;&ldquo;Being built&rdquo; can be set once that work is released.
          </CardDescription>
        </CardHeader>
        {!data.schemaReady && (
          <CardContent>
            <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              The database update for this page has not been applied yet. Until it is, every studio uses the default for each switch and changes cannot be saved.
            </div>
          </CardContent>
        )}
      </Card>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">{notice}</div>}

      {data.areas.map((area) => {
        const features = data.features.filter((feature) => feature.area === area.id)
        if (features.length === 0) return null
        const ready = features.filter((feature) => !feature.planned)
        const planned = features.filter((feature) => feature.planned)
        return (
          <Card key={area.id} className="border-0 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{area.label}</CardTitle>
              <CardDescription>{area.description}</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-gray-100 p-0">
              {ready.map((feature) => {
                const value = draft[feature.key]
                const changed = changedKeys.includes(feature.key)
                const invalid = invalidKeys.includes(feature.key)
                const lastChange = data.changes[feature.key]
                const atDefault = data.values[feature.key] === feature.default
                return (
                  <div key={feature.key} className={`flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-start sm:justify-between ${changed ? "bg-violet-50/60" : ""}`}>
                    <div className="max-w-2xl space-y-1">
                      <label htmlFor={`feature-${feature.key.replace(/\./g, "-")}`} className="font-medium text-gray-900">{feature.label}</label>
                      <p className="text-sm leading-relaxed text-gray-600">{feature.description}</p>
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-gray-500">
                        {atDefault ? <span>Default: {displayValue(feature, feature.default)}</span> : <span>Studio setting. Default is {displayValue(feature, feature.default)}.</span>}
                        {lastChange?.updatedBy && <span>· Changed {shortDate(lastChange.updatedAt)} by {lastChange.updatedBy}</span>}
                        {feature.refs?.map((ref) => <Badge key={ref} variant="outline" className="font-normal">{ref}</Badge>)}
                      </div>
                      {invalid && <p className="text-sm text-red-700">{feature.type === "number" ? `Enter a whole number from ${feature.min} to ${feature.max}.` : "This value is not allowed."}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {value !== feature.default && (
                        <Button variant="ghost" size="sm" disabled={saving} onClick={() => setValue(feature.key, feature.default)} aria-label={`Reset ${feature.label} to its default`}>
                          <RotateCcw className="mr-1 h-4 w-4" />Default
                        </Button>
                      )}
                      {control(feature)}
                    </div>
                  </div>
                )
              })}
              {planned.map((feature) => (
                <div key={feature.key} className="flex flex-col gap-2 px-6 py-4 opacity-70 sm:flex-row sm:items-start sm:justify-between">
                  <div className="max-w-2xl space-y-1">
                    <p className="font-medium text-gray-900">{feature.label}</p>
                    <p className="text-sm leading-relaxed text-gray-600">{feature.description}</p>
                    {feature.refs?.length ? <div className="flex flex-wrap gap-2 pt-1">{feature.refs.map((ref) => <Badge key={ref} variant="outline" className="font-normal">{ref}</Badge>)}</div> : null}
                  </div>
                  <Badge variant="secondary" className="w-fit shrink-0">Being built</Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        )
      })}

      {changedKeys.length > 0 && (
        <div className="sticky bottom-4 z-40 mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-xl bg-gray-900 px-4 py-3 text-sm text-white shadow-lg">
          <span>{changedKeys.length === 1 ? "1 unsaved change" : `${changedKeys.length} unsaved changes`} for {data.studio.name}</span>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" disabled={saving} onClick={() => { setDraft(data.values); setNotice("") }}>Discard</Button>
            <Button size="sm" className="bg-white text-gray-900 hover:bg-gray-100" disabled={saving || invalidKeys.length > 0 || !data.schemaReady} onClick={() => void save()}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save changes
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
