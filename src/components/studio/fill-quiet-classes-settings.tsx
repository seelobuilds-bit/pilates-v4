"use client"

import { useEffect, useState } from "react"
import { Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  FILL_QUIET_CLASSES_LIMITS,
  describeFillQuietClassesRule,
  normalizeFillQuietClassesSettings,
  type FillQuietClassesSettings,
} from "@/lib/marketing/fill-quiet-classes"

/** Whether CURRENT has switched "Fill quiet classes" on for this studio (null while checking). */
export function useFillQuietClassesAvailable() {
  const [available, setAvailable] = useState<boolean | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch("/api/studio/automations/fill-quiet-classes", { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as { available?: boolean }) : null))
      .then((data) => {
        if (!cancelled) setAvailable(Boolean(data?.available))
      })
      .catch(() => {
        if (!cancelled) setAvailable(false)
      })
    return () => {
      cancelled = true
    }
  }, [])
  return available
}

type PreviewClass = {
  classSessionId: string
  className: string
  when: string
  locationName: string
  booked: number
  capacity: number
  regulars: number
  alreadyEmailed: number
  wouldEmail: number
  sampleNames: string[]
}

type PreviewResult = { sendingNow: boolean; nextSendingStart: string | null; classes: PreviewClass[] }

function NumberField(props: {
  id: string
  label: string
  value: number
  limits: { min: number; max: number }
  suffix: string
  onChange: (value: number) => void
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={props.id}
          type="number"
          inputMode="numeric"
          value={props.value}
          min={props.limits.min}
          max={props.limits.max}
          onChange={(event) => {
            const parsed = Math.floor(Number(event.target.value || props.limits.min))
            props.onChange(Math.min(props.limits.max, Math.max(props.limits.min, Number.isFinite(parsed) ? parsed : props.limits.min)))
          }}
          className="w-24 bg-white"
        />
        <span className="text-sm text-gray-600">{props.suffix}</span>
      </div>
    </div>
  )
}

/** The trigger settings box for "Fill quiet classes", on the new and edit automation pages. */
export function FillQuietClassesSettingsPanel(props: {
  value: FillQuietClassesSettings
  onChange: (value: FillQuietClassesSettings) => void
  locationId: string | null
  segmentIds: string[]
}) {
  const { value } = props
  const L = FILL_QUIET_CLASSES_LIMITS
  const set = (patch: Partial<FillQuietClassesSettings>) => props.onChange({ ...value, ...patch })
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const runPreview = async () => {
    setPreviewing(true)
    setPreviewError(null)
    try {
      const res = await fetch("/api/studio/automations/fill-quiet-classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: normalizeFillQuietClassesSettings(value),
          locationId: props.locationId,
          segmentIds: props.segmentIds,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setPreviewError(data?.error || "Couldn't check right now. Try again.")
        return
      }
      setPreview(data as PreviewResult)
    } catch {
      setPreviewError("Couldn't check right now. Try again.")
    } finally {
      setPreviewing(false)
    }
  }

  const normalized = normalizeFillQuietClassesSettings(value)

  return (
    <div className="space-y-4 rounded-lg border border-violet-200 bg-violet-50 p-4">
      <div>
        <p className="text-sm font-semibold text-violet-900">Trigger setting</p>
        <p className="text-xs text-violet-700">
          Finds upcoming classes that are running low and emails the people who usually come to that same class (same
          class, same day, same time, same location) with a button to book it. It checks every few minutes between 9am
          and 9pm, and sends straight away when it finds one.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-violet-200 bg-white p-3">
          <p className="text-sm font-medium text-gray-900">Which classes</p>
          <div className="space-y-1.5">
            <Label htmlFor="fill-window-start">Starting in</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="fill-window-start"
                type="number"
                inputMode="numeric"
                value={value.windowStartHours}
                min={L.windowStartHours.min}
                max={L.windowStartHours.max}
                onChange={(event) =>
                  set({ windowStartHours: Math.min(L.windowStartHours.max, Math.max(L.windowStartHours.min, Math.floor(Number(event.target.value || 1)))) })
                }
                className="w-20 bg-white"
              />
              <span className="text-sm text-gray-600">to</span>
              <Input
                aria-label="Starting at most this many hours from now"
                type="number"
                inputMode="numeric"
                value={value.windowEndHours}
                min={L.windowEndHours.min}
                max={L.windowEndHours.max}
                onChange={(event) =>
                  set({ windowEndHours: Math.min(L.windowEndHours.max, Math.max(L.windowEndHours.min, Math.floor(Number(event.target.value || 2)))) })
                }
                className="w-20 bg-white"
              />
              <span className="text-sm text-gray-600">hours from now</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Running low means</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={value.quietRule} onValueChange={(quietRule) => set({ quietRule: quietRule === "people" ? "people" : "percent" })}>
                <SelectTrigger className="w-full bg-white sm:w-[200px]" aria-label="Running low means">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="percent">Less than this full</SelectItem>
                  <SelectItem value="people">Fewer people booked than</SelectItem>
                </SelectContent>
              </Select>
              {value.quietRule === "people" ? (
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="Fewer people booked than"
                    type="number"
                    value={value.fewerThanPeople}
                    min={L.fewerThanPeople.min}
                    max={L.fewerThanPeople.max}
                    onChange={(event) =>
                      set({ fewerThanPeople: Math.min(L.fewerThanPeople.max, Math.max(L.fewerThanPeople.min, Math.floor(Number(event.target.value || 1)))) })
                    }
                    className="w-24 bg-white"
                  />
                  <span className="text-sm text-gray-600">people</span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="Less than this full"
                    type="number"
                    value={value.fillBelowPercent}
                    min={L.fillBelowPercent.min}
                    max={L.fillBelowPercent.max}
                    onChange={(event) =>
                      set({ fillBelowPercent: Math.min(L.fillBelowPercent.max, Math.max(L.fillBelowPercent.min, Math.floor(Number(event.target.value || 1)))) })
                    }
                    className="w-24 bg-white"
                  />
                  <span className="text-sm text-gray-600">% full</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-violet-200 bg-white p-3">
          <p className="text-sm font-medium text-gray-900">Who counts as a regular</p>
          <div className="flex flex-wrap items-end gap-3">
            <NumberField
              id="fill-min-visits"
              label="Booked that class at least"
              value={value.minVisits}
              limits={L.minVisits}
              suffix="times"
              onChange={(minVisits) => set({ minVisits })}
            />
            <NumberField
              id="fill-lookback"
              label="In the last"
              value={value.lookbackWeeks}
              limits={L.lookbackWeeks}
              suffix="weeks"
              onChange={(lookbackWeeks) => set({ lookbackWeeks })}
            />
          </div>
          <p className="text-xs text-gray-500">
            Left out: anyone already booked or on the waiting list, anyone who hasn&apos;t said yes to marketing emails,
            and anyone whose emails bounced before.
          </p>
        </div>

        <div className="space-y-3 rounded-lg border border-violet-200 bg-white p-3 sm:col-span-2">
          <p className="text-sm font-medium text-gray-900">Limits</p>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <NumberField
              id="fill-max-per-class"
              label="Email at most"
              value={value.maxPerClass}
              limits={L.maxPerClass}
              suffix="people per class (best matches first)"
              onChange={(maxPerClass) => set({ maxPerClass })}
            />
            <NumberField
              id="fill-cooldown"
              label="No more than one of these emails every"
              value={value.cooldownDays}
              limits={L.cooldownDays}
              suffix="days per person"
              onChange={(cooldownDays) => set({ cooldownDays })}
            />
          </div>
          <p className="text-xs text-gray-500">
            Nobody gets two emails about the same class, and it stops sending once the class is full.
          </p>
        </div>
      </div>

      <p className="rounded-md bg-white/70 px-3 py-2 text-xs text-violet-900">{describeFillQuietClassesRule(normalized)}</p>

      <div className="space-y-2">
        <Button type="button" variant="outline" className="w-full bg-white sm:w-auto" onClick={() => void runPreview()} disabled={previewing}>
          {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
          Check which classes it would email about right now
        </Button>
        <p className="text-xs text-gray-500">Only a check: nothing is sent.</p>
        {previewError ? <p className="text-sm text-red-600">{previewError}</p> : null}
        {preview ? (
          <div className="space-y-2 rounded-lg border border-violet-200 bg-white p-3" data-testid="fill-quiet-classes-preview">
            {!preview.sendingNow ? (
              <p className="text-xs text-amber-700">
                It only sends between 9am and 9pm. If it were switched on, these would go out at {preview.nextSendingStart || "9am"}.
              </p>
            ) : null}
            {preview.classes.length === 0 ? (
              <p className="text-sm text-gray-600">No class in that window is running low right now.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {preview.classes.map((row) => (
                  <li key={row.classSessionId} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-medium text-gray-900">
                        {row.className} · {row.when}
                      </p>
                      <p className="text-xs text-gray-500">
                        {row.locationName} · {row.booked} of {row.capacity} booked · {row.regulars}{" "}
                        {row.regulars === 1 ? "regular" : "regulars"}
                        {row.alreadyEmailed > 0 ? ` · ${row.alreadyEmailed} already emailed` : ""}
                      </p>
                    </div>
                    <p className="text-sm text-violet-800">
                      {row.wouldEmail === 0
                        ? "Nobody to email"
                        : `Would email ${row.wouldEmail} ${row.wouldEmail === 1 ? "person" : "people"}${
                            row.sampleNames.length ? ` (${row.sampleNames.join(", ")}${row.wouldEmail > row.sampleNames.length ? "…" : ""})` : ""
                          }`}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}
