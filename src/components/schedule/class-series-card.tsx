"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CalendarPlus, CheckCircle, Loader2, Repeat, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { shiftDateKey } from "@/lib/schedule-week-copy"
import { describeRepeat, formatDateKey, type ClassSeriesInfo } from "@/components/schedule/class-cancel-dialog"

interface ExtendPreview {
  willCreate: number
  firstStartTime: string | null
  lastStartTime: string | null
  skipped: number
  skippedByReason: { teacher_busy: number; location_busy: number; teacher_blocked: number }
  skippedDates: { startTime: string; reason: string }[]
  pattern?: { weekday: number; localTime: string; teacherName: string; capacity: number }[]
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const EXTEND_DEFAULT_WEEKS = 12
const EXTEND_MAX_DAYS = 731

function localDateKey(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
  return parts.slice(0, 10)
}

function formatInstant(value: string | null, timeZone: string) {
  if (!value) return ""
  return new Intl.DateTimeFormat("en-IE", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone })
    .format(new Date(value))
    .replace(",", "")
}

/**
 * "Repeats weekly on Tuesdays at 07:00 · until Tue 6 Jul 2027 · 40 still to come",
 * with Extend. Shown for linked series and for weekly classes found by their slot
 * (classes brought over from an old timetable). One-off classes show nothing.
 */
export function ClassSeriesCard({
  seriesApiPath,
  extendApiPath,
  onLoaded,
  onReassign,
  onExtended,
}: {
  seriesApiPath: string
  extendApiPath: string
  onLoaded?: (series: ClassSeriesInfo | null) => void
  onReassign?: () => void
  onExtended?: () => void
}) {
  const [series, setSeries] = useState<ClassSeriesInfo | null>(null)
  const [showExtend, setShowExtend] = useState(false)
  const [untilDate, setUntilDate] = useState("")
  const [preview, setPreview] = useState<ExtendPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [added, setAdded] = useState<number | null>(null)
  const autoOpened = useRef(false)
  const onLoadedRef = useRef(onLoaded)
  useEffect(() => {
    onLoadedRef.current = onLoaded
  }, [onLoaded])

  const loadSeries = useCallback(async () => {
    try {
      const response = await fetch(seriesApiPath, { cache: "no-store" })
      const data = response.ok ? ((await response.json()) as ClassSeriesInfo) : null
      setSeries(data)
      onLoadedRef.current?.(data)
    } catch {
      setSeries(null)
      onLoadedRef.current?.(null)
    }
  }, [seriesApiPath])

  useEffect(() => {
    void loadSeries()
  }, [loadSeries])

  const lastDate = series?.repeat?.lastLocalDate ?? null
  const timeZone = series?.timeZone ?? "Europe/Dublin"
  const minDate = lastDate ? shiftDateKey(lastDate, 7) : ""
  const maxDate = shiftDateKey(localDateKey(new Date(), timeZone), EXTEND_MAX_DAYS)

  const openExtend = useCallback(() => {
    if (!lastDate) return
    const suggested = shiftDateKey(lastDate, EXTEND_DEFAULT_WEEKS * 7)
    setUntilDate(suggested > maxDate ? maxDate : suggested)
    setPreview(null)
    setPreviewError(null)
    setAdded(null)
    setShowExtend(true)
  }, [lastDate, maxDate])

  // The schedule page's "timetable runs out" warning links here with ?extend=1.
  useEffect(() => {
    if (!series?.repeat || autoOpened.current) return
    autoOpened.current = true
    if (new URLSearchParams(window.location.search).get("extend") === "1") openExtend()
  }, [series, openExtend])

  useEffect(() => {
    if (!showExtend || !untilDate) return
    let cancelled = false
    setPreviewLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`${extendApiPath}?until=${encodeURIComponent(untilDate)}`, { cache: "no-store" })
        const data = await response.json().catch(() => ({}))
        if (cancelled) return
        if (!response.ok) {
          setPreview(null)
          setPreviewError(data.error || "Could not check those weeks.")
        } else {
          setPreview(data as ExtendPreview)
          setPreviewError(null)
        }
      } catch {
        if (!cancelled) setPreviewError("Could not check those weeks.")
      } finally {
        if (!cancelled) setPreviewLoading(false)
      }
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [showExtend, untilDate, extendApiPath])

  const saveExtension = async () => {
    if (!preview || preview.willCreate === 0) return
    setSaving(true)
    setPreviewError(null)
    try {
      const response = await fetch(extendApiPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ until: untilDate }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "Could not add the classes. Nothing was changed.")
      setAdded(typeof data.created === "number" ? data.created : preview.willCreate)
      setShowExtend(false)
      await loadSeries()
      onExtended?.()
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : "Could not add the classes. Nothing was changed.")
    } finally {
      setSaving(false)
    }
  }

  if (!series?.repeat) return null
  const repeat = series.repeat
  const busy = preview ? preview.skippedByReason.teacher_busy + preview.skippedByReason.location_busy : 0

  return (
    <Card className="border-0 shadow-sm border-l-4 border-l-blue-500">
      <CardContent className="p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-100">
              <Repeat className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <h2 className="font-semibold text-gray-900">{describeRepeat(series)}</h2>
              <p className="text-sm text-gray-500">
                {repeat.upcomingCount > 0
                  ? `Until ${formatDateKey(repeat.lastLocalDate)} · ${repeat.upcomingCount} still to come`
                  : `No more classes on the timetable after ${formatDateKey(repeat.lastLocalDate)}`}
              </p>
              {!repeat.linked && (
                <p className="text-xs text-gray-400">Not linked as a series: found by day, time, class and room.</p>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            {repeat.linked && onReassign && repeat.upcomingCount > 0 && (
              <Button variant="outline" size="sm" className="text-violet-600 border-violet-200 hover:bg-violet-50" onClick={onReassign}>
                <Users className="mr-2 h-4 w-4" />
                Reassign all
              </Button>
            )}
            <Button size="sm" onClick={() => (showExtend ? setShowExtend(false) : openExtend())} disabled={!lastDate}>
              <CalendarPlus className="mr-2 h-4 w-4" />
              {showExtend ? "Close" : "Extend"}
            </Button>
          </div>
        </div>

        {added !== null && (
          <p className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
            <CheckCircle className="h-4 w-4" />
            Added {added} class{added === 1 ? "" : "es"}. Bookings were not touched.
          </p>
        )}

        {showExtend && (
          <div className="mt-4 space-y-3 rounded-xl border border-gray-100 bg-gray-50 p-4">
            <div className="space-y-2">
              <Label htmlFor="series-extend-until">Extend until</Label>
              <Input
                id="series-extend-until"
                type="date"
                value={untilDate}
                min={minDate}
                max={maxDate}
                onChange={(event) => setUntilDate(event.target.value)}
                className="max-w-[220px] bg-white"
              />
              <p className="text-xs text-gray-500">
                Uses the usual time, instructor, room and size from recent weeks, not one-off changes. Weeks that already have a
                class at that time are skipped, so nothing is doubled up.
              </p>
            </div>
            {previewLoading ? (
              <p className="flex items-center gap-2 text-sm text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking those weeks…
              </p>
            ) : previewError ? (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{previewError}</p>
            ) : preview ? (
              <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
                <p className="font-medium">
                  {preview.willCreate > 0
                    ? `Adds ${preview.willCreate} class${preview.willCreate === 1 ? "" : "es"}: ${formatInstant(preview.firstStartTime, timeZone)}${
                        preview.lastStartTime && preview.lastStartTime !== preview.firstStartTime ? ` → ${formatInstant(preview.lastStartTime, timeZone)}` : ""
                      }`
                    : "Nothing to add for those weeks."}
                </p>
                {preview.pattern?.map((item) => (
                  <p key={`${item.weekday}-${item.localTime}`} className="mt-0.5 text-blue-800">
                    Every {WEEKDAY_NAMES[item.weekday]} at {item.localTime}
                    {item.teacherName ? ` with ${item.teacherName}` : ""}, {item.capacity} place{item.capacity === 1 ? "" : "s"}
                  </p>
                ))}
                {preview.skipped > 0 && (
                  <p className="mt-1 text-blue-800">
                    Skips {preview.skipped} date{preview.skipped === 1 ? "" : "s"}
                    {busy > 0 ? `: ${busy} where the room or instructor already has a class` : ""}
                    {preview.skippedByReason.teacher_blocked > 0
                      ? `${busy > 0 ? "," : ":"} ${preview.skippedByReason.teacher_blocked} during the instructor's time off`
                      : ""}
                    {" "}({preview.skippedDates.slice(0, 4).map((item) => formatInstant(item.startTime, timeZone)).join(", ")}
                    {preview.skippedDates.length > 4 ? ", …" : ""}).
                  </p>
                )}
              </div>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setShowExtend(false)} disabled={saving}>
                Not now
              </Button>
              <Button type="button" onClick={saveExtension} disabled={saving || previewLoading || !preview || preview.willCreate === 0}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {preview && preview.willCreate > 0 ? `Add ${preview.willCreate} class${preview.willCreate === 1 ? "" : "es"}` : "Add classes"}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
