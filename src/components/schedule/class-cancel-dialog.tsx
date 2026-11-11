"use client"

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, CheckCircle, ChevronDown, ChevronUp, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  availableCancelScopes,
  describeWeekdays,
  selectSeriesClassIds,
  type SeriesCancelScope,
  type SeriesRelation,
} from "@/lib/class-series"

export interface ClassSeriesMember {
  id: string
  startTime: string
  started: boolean
  relation: SeriesRelation
  localDate: string
  localTime: string
  teacherName: string
  booked: number
  waiting: number
  // Has any booking (even attended or cancelled), review, automation or swap, so a cancel keeps it in the history.
  keepsHistory: boolean
}

export interface ClassSeriesInfo {
  classId: string
  kind: "series" | "weekly" | "single"
  timeZone: string
  viewed: {
    id: string
    startTime: string
    started: boolean
    localDate: string
    localTime: string
    weekday: number
    className: string
    locationName: string
  }
  repeat: {
    linked: boolean
    weekdays: number[]
    localTime: string
    upcomingCount: number
    lastStartTime: string | null
    lastLocalDate: string | null
  } | null
  members: ClassSeriesMember[]
}

export interface ClassCancelResult {
  cancelledClasses: number
  deletedEmptyClasses: number
  cancelledBookings: number
  notifiedClients: number
  notifiedWaitlist: number
  creditsNotRestored: number
}

const dateKeyFormatter = new Intl.DateTimeFormat("en-IE", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

export function formatDateKey(dateKey: string | null | undefined) {
  if (!dateKey) return ""
  return dateKeyFormatter.format(new Date(`${dateKey}T12:00:00.000Z`)).replace(",", "")
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

// Several batches may have finished before an error, and a lost connection says nothing about the server.
const UNCERTAIN_SERIES_CANCEL =
  "We couldn't confirm the cancellation. Some classes may already be cancelled and their customers emailed: open the class again to see what is left before trying again."
const UNCERTAIN_BULK_CANCEL =
  "We couldn't confirm the cancellation. Refresh the schedule to see which classes are cancelled before trying again."

function waitlistPeople(count: number) {
  return count === 1 ? "1 person on the waitlist" : `${count} people on waitlists`
}

export function describeRepeat(series: ClassSeriesInfo) {
  if (!series.repeat) return null
  if (new Set(series.repeat.weekdays).size >= 7) {
    return `${series.repeat.linked ? "Repeats every day" : "Every day"} at ${series.repeat.localTime}`
  }
  const days = describeWeekdays(series.repeat.weekdays)
  const lead = series.repeat.linked ? "Repeats weekly on" : "Weekly on"
  return `${lead} ${days} at ${series.repeat.localTime}`
}

function describeRemoval(count: number, kept: number) {
  if (count === 0) return ""
  if (kept === 0) return count === 1 ? "The class will be removed from the timetable." : "They will be removed from the timetable."
  if (kept === count) {
    return count === 1
      ? "It stays in the history, marked cancelled, because it has past bookings or messages."
      : "They stay in the history, marked cancelled, because they have past bookings or messages."
  }
  return `${count - kept} will be removed from the timetable; ${kept} with past bookings or messages stay in the history, marked cancelled.`
}

function summarize(members: readonly ClassSeriesMember[], ids: readonly string[]) {
  const chosen = new Set(ids)
  const selected = members.filter((member) => chosen.has(member.id))
  return {
    count: selected.length,
    firstDate: selected[0]?.localDate ?? null,
    lastDate: selected[selected.length - 1]?.localDate ?? null,
    booked: selected.reduce((sum, member) => sum + member.booked, 0),
    waiting: selected.reduce((sum, member) => sum + member.waiting, 0),
    kept: selected.filter((member) => member.keepsHistory).length,
  }
}

const SCOPE_LABELS: Record<SeriesCancelScope, string> = {
  this: "Only this class",
  following: "This and all later ones",
  upcoming: "All upcoming ones",
}

/**
 * The cancel box: only this class, this and all later ones, or all upcoming ones,
 * with the number of classes, bookings and waitlists shown before anything happens.
 * `seriesApiPath` is written out by the page so the demo copy of the page points
 * at the demo API.
 */
export function ClassCancelDialog({
  open,
  seriesApiPath,
  onClose,
  onCancelled,
}: {
  open: boolean
  seriesApiPath: string
  onClose: () => void
  onCancelled: (result: ClassCancelResult) => void
}) {
  const [series, setSeries] = useState<ClassSeriesInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [scope, setScope] = useState<SeriesCancelScope>("this")
  const [includeCover, setIncludeCover] = useState(false)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [showDates, setShowDates] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [result, setResult] = useState<ClassCancelResult | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setSeries(null)
    setLoadError(null)
    setScope("this")
    setIncludeCover(false)
    setExcluded(new Set())
    setSubmitError(null)
    setResult(null)
    fetch(seriesApiPath, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "Could not load this class.")
        if (!cancelled) {
          setSeries(data as ClassSeriesInfo)
          setShowDates((data as ClassSeriesInfo).kind === "weekly")
        }
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message || "Could not load this class.")
      })
    return () => {
      cancelled = true
    }
  }, [open, seriesApiPath])

  const scopes = useMemo(
    () => (series ? availableCancelScopes({ members: series.members, viewedId: series.viewed.id, includeCover }) : ["this" as const]),
    [series, includeCover]
  )
  const activeScope: SeriesCancelScope = scopes.includes(scope) ? scope : "this"
  const idsByScope = useMemo(() => {
    const map = new Map<SeriesCancelScope, string[]>()
    if (!series) return map
    for (const option of scopes) {
      map.set(option, selectSeriesClassIds({ members: series.members, viewedId: series.viewed.id, scope: option, includeCover }))
    }
    return map
  }, [series, scopes, includeCover])

  const scopeIds = idsByScope.get(activeScope) ?? []
  const selectedIds = activeScope === "this" ? scopeIds : scopeIds.filter((id) => !excluded.has(id))
  const selection = series ? summarize(series.members, selectedIds) : null
  const coverCount = series ? series.members.filter((member) => member.relation === "cover" && !member.started).length : 0
  const membersById = useMemo(() => new Map((series?.members ?? []).map((member) => [member.id, member])), [series])

  const toggleDate = (id: string) => {
    setExcluded((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const submit = async () => {
    if (!series || selectedIds.length === 0) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const response = await fetch(seriesApiPath, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: activeScope, includeCover, classIds: selectedIds }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setSubmitError(data.error || UNCERTAIN_SERIES_CANCEL)
        return
      }
      setResult(data as ClassCancelResult)
    } catch {
      setSubmitError(UNCERTAIN_SERIES_CANCEL)
    } finally {
      setSubmitting(false)
    }
  }

  const close = () => {
    if (submitting) return
    if (result) onCancelled(result)
    else onClose()
  }

  const repeatText = series ? describeRepeat(series) : null
  const viewedMember = series ? membersById.get(series.viewed.id) : undefined

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
                {result.cancelledClasses === 1 ? "Class cancelled" : `${result.cancelledClasses} classes cancelled`}
              </DialogTitle>
              <DialogDescription>
                {result.notifiedClients > 0
                  ? `${plural(result.notifiedClients, "booking")} cancelled and the people booked were emailed.`
                  : "Nobody was booked, so nobody needed an email."}
                {result.notifiedWaitlist > 0 ? ` ${waitlistPeople(result.notifiedWaitlist)} ${result.notifiedWaitlist === 1 ? "was" : "were"} told.` : ""}
              </DialogDescription>
            </DialogHeader>
            {result.creditsNotRestored > 0 && (
              <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                {plural(result.creditsNotRestored, "credit")} could not be returned automatically. Open those customers&apos; activity
                to check and add a credit by hand if needed.
              </p>
            )}
            <DialogFooter>
              <Button type="button" onClick={() => onCancelled(result)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{series ? `Cancel ${series.viewed.className}` : "Cancel class"}</DialogTitle>
              <DialogDescription>
                {series
                  ? `${formatDateKey(series.viewed.localDate)} · ${series.viewed.localTime} · ${series.viewed.locationName}${
                      repeatText ? ` · ${repeatText}${series.kind === "weekly" ? " (not linked as a series)" : ""}` : ""
                    }`
                  : "Loading the class…"}
              </DialogDescription>
            </DialogHeader>

            {loadError ? (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{loadError}</p>
            ) : !series ? (
              <div className="flex items-center gap-2 py-6 text-sm text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking the timetable…
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-2" role="radiogroup" aria-label="Which classes to cancel">
                  {scopes.map((option) => {
                    const ids = idsByScope.get(option) ?? []
                    const summary = summarize(series.members, ids)
                    const selected = option === activeScope
                    const detail =
                      option === "this"
                        ? `1 class · ${summary.booked ? `${summary.booked} booked` : "nobody booked"}${summary.waiting ? ` · ${summary.waiting} waiting` : ""}`
                        : `${plural(summary.count, "class", "classes")} · ${formatDateKey(summary.firstDate)}${
                            summary.lastDate && summary.lastDate !== summary.firstDate ? ` → ${formatDateKey(summary.lastDate)}` : ""
                          } · ${summary.booked} booked · ${summary.waiting} waiting`
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setScope(option)
                          setExcluded(new Set())
                        }}
                        className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                          selected ? "border-violet-500 bg-violet-50" : "border-gray-200 hover:border-violet-300"
                        }`}
                      >
                        <span
                          className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${
                            selected ? "border-violet-600 bg-violet-600 shadow-[inset_0_0_0_3px_white]" : "border-gray-300"
                          }`}
                        />
                        <span>
                          <span className="block text-sm font-semibold text-gray-900">{SCOPE_LABELS[option]}</span>
                          <span className="block text-xs text-gray-600">{detail}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>

                {coverCount > 0 && (
                  <label className="flex items-start gap-2 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
                    <input
                      id="include-cover-weeks"
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-violet-600"
                      checked={includeCover}
                      onChange={(event) => {
                        setIncludeCover(event.target.checked)
                        setExcluded(new Set())
                      }}
                    />
                    <span>
                      Also cancel weeks taught by a different instructor ({coverCount})
                      <span className="block text-xs text-gray-500">Same class, time and room, usually a cover week.</span>
                    </span>
                  </label>
                )}

                {activeScope !== "this" && scopeIds.length > 0 && (
                  <div className="rounded-xl border border-gray-200">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium text-gray-700"
                      onClick={() => setShowDates((value) => !value)}
                      aria-expanded={showDates}
                    >
                      {showDates ? "Hide the dates" : `Check the ${plural(scopeIds.length, "date")}`}
                      {showDates ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    {showDates && (
                      <ul className="max-h-48 divide-y divide-gray-100 overflow-y-auto border-t border-gray-100">
                        {scopeIds.map((id) => {
                          const member = membersById.get(id)
                          if (!member) return null
                          return (
                            <li key={id}>
                              <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm tabular-nums">
                                <span className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    className="h-4 w-4 accent-violet-600"
                                    checked={!excluded.has(id)}
                                    onChange={() => toggleDate(id)}
                                  />
                                  <span>
                                    {formatDateKey(member.localDate)} · {member.localTime}
                                    {member.relation === "this" && <span className="text-violet-700"> · this class</span>}
                                    {member.relation === "cover" && <span className="text-gray-500"> · {member.teacherName || "other instructor"}</span>}
                                  </span>
                                </span>
                                <span className="shrink-0 text-xs text-gray-500">
                                  {member.booked ? `${member.booked} booked` : "—"}
                                  {member.waiting ? ` · ${member.waiting} waiting` : ""}
                                </span>
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )}

                {selection && (
                  <p
                    className={`flex items-start gap-2 rounded-lg p-3 text-sm ${
                      selection.booked || selection.waiting ? "bg-amber-50 text-amber-800" : "bg-gray-50 text-gray-600"
                    }`}
                  >
                    {selection.booked || selection.waiting ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : null}
                    <span>
                      {selection.booked
                        ? `${plural(selection.booked, "person", "people")} booked will be emailed and get their credit back under your usual rules.`
                        : selection.count === 1
                          ? "Nobody is booked into this class."
                          : "Nobody is booked into these classes."}
                      {selection.waiting ? ` ${waitlistPeople(selection.waiting)} will be told.` : ""}{" "}
                      {describeRemoval(selection.count, selection.kept)}
                      {viewedMember?.started && activeScope === "this" ? " This class has already started." : ""}
                    </span>
                  </p>
                )}

                {submitError && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{submitError}</p>}
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={close} disabled={submitting}>
                Keep {selectedIds.length > 1 ? "classes" : "class"}
              </Button>
              <Button
                type="button"
                className="bg-red-600 text-white hover:bg-red-700"
                onClick={submit}
                disabled={!series || submitting || selectedIds.length === 0}
              >
                {submitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Cancelling…
                  </>
                ) : selectedIds.length > 1 ? (
                  `Cancel ${selectedIds.length} classes`
                ) : (
                  "Cancel this class"
                )}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * "Select multiple → Delete" on the Schedule page: the same in-page check, with
 * the numbers from the existing preview, instead of a browser pop-up.
 */
export function BulkClassCancelDialog({
  open,
  classIds,
  onClose,
  onCancelled,
}: {
  open: boolean
  classIds: string[]
  onClose: () => void
  onCancelled: (result: ClassCancelResult) => void
}) {
  const [preview, setPreview] = useState<{ classes: number; totalBookings: number; totalWaitlist: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ClassCancelResult | null>(null)
  const idsKey = classIds.join(",")

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setPreview(null)
    setError(null)
    setResult(null)
    fetch("/api/studio/schedule", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classIds: idsKey.split(",").filter(Boolean), preview: true }),
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "Could not check the selected classes.")
        if (!cancelled) setPreview(data)
      })
      .catch((loadError: Error) => {
        if (!cancelled) setError(loadError.message)
      })
    return () => {
      cancelled = true
    }
  }, [open, idsKey])

  const submit = async () => {
    setSubmitting(true)
    setError(null)
    try {
      const response = await fetch("/api/studio/schedule", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classIds }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error || data.message || UNCERTAIN_BULK_CANCEL)
        return
      }
      setResult(data as ClassCancelResult)
    } catch {
      setError(UNCERTAIN_BULK_CANCEL)
    } finally {
      setSubmitting(false)
    }
  }

  const close = () => {
    if (submitting) return
    if (result) onCancelled(result)
    else onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent className="sm:max-w-md">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
                {result.cancelledClasses === 1 ? "Class cancelled" : `${result.cancelledClasses} classes cancelled`}
              </DialogTitle>
              <DialogDescription>
                {result.notifiedClients > 0
                  ? `${plural(result.notifiedClients, "booking")} cancelled and the people booked were emailed.`
                  : "Nobody was booked, so nobody needed an email."}
              </DialogDescription>
            </DialogHeader>
            {result.creditsNotRestored > 0 && (
              <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                {plural(result.creditsNotRestored, "credit")} could not be returned automatically. Open those customers&apos; activity
                to check and add a credit by hand if needed.
              </p>
            )}
            <DialogFooter>
              <Button type="button" onClick={() => onCancelled(result)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Cancel {plural(classIds.length, "selected class", "selected classes")}?</DialogTitle>
              <DialogDescription>
                {preview
                  ? `${
                      preview.totalBookings > 0
                        ? `${plural(preview.totalBookings, "booking")} in these classes: people still booked will be emailed and get their credit back under your usual rules.`
                        : "Nobody is booked into these classes."
                    }${
                      preview.totalWaitlist ? ` ${waitlistPeople(preview.totalWaitlist)} will be told.` : ""
                    } Classes with past bookings or messages stay in the history, marked cancelled; the rest are removed from the timetable.`
                  : error
                    ? ""
                    : "Checking the selected classes…"}
              </DialogDescription>
            </DialogHeader>
            {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={close} disabled={submitting}>
                Keep classes
              </Button>
              <Button
                type="button"
                className="bg-red-600 text-white hover:bg-red-700"
                onClick={submit}
                disabled={!preview || submitting}
              >
                {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Cancel {plural(classIds.length, "class", "classes")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
