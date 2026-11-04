"use client"

import { useEffect, useState } from "react"
import { ArrowRightLeft, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { formatDateInTimeZone, formatTimeRangeInTimeZone } from "@/lib/timezone"

type MoveTarget = {
  id: string
  startTime: string
  endTime: string
  className: string
  teacherName: string
  locationName: string
  spotsLeft: number
}

// Instructor "Move to another class": lists their own upcoming classes with space and moves the
// client there with the same credit (the server does the cancel-and-rebook in one go).
export function MoveBookingDialog({
  classId,
  bookingId,
  clientName,
  timeZone,
  onClose,
  onMoved,
}: {
  classId: string
  bookingId: string
  clientName: string
  timeZone: string
  onClose: () => void
  onMoved: (message: string) => void
}) {
  const [loading, setLoading] = useState(true)
  const [blocker, setBlocker] = useState<string | null>(null)
  const [targets, setTargets] = useState<MoveTarget[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/teacher/schedule/${classId}/bookings/${bookingId}/move`, { cache: "no-store" })
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok) {
          setBlocker(data?.error || "Classes could not be loaded.")
          return
        }
        setBlocker(data?.blocker || null)
        setTargets(Array.isArray(data?.targets) ? data.targets : [])
      } catch {
        if (!cancelled) setBlocker("Classes could not be loaded.")
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bookingId, classId])

  const selected = targets.find((target) => target.id === selectedId) || null

  const submit = async () => {
    if (!selected) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch(`/api/teacher/schedule/${classId}/bookings/${bookingId}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toClassSessionId: selected.id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        // Some refusals still changed the class list (for example the client was put back), so refresh.
        if (data?.kind === "PUT_BACK" || data?.kind === "CANCELLED_CREDIT_KEPT" || data?.kind === "CANCELLED_NO_CREDIT") {
          onMoved(data.error)
          return
        }
        throw new Error(data?.error || "The booking could not be moved.")
      }
      onMoved(
        `${clientName} is now booked into ${selected.className} on ${formatDateInTimeZone(selected.startTime, timeZone, {
          weekday: "short",
          day: "numeric",
          month: "short",
        })}, using the same credit.`
      )
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The booking could not be moved.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-4">
      <Card className="mx-auto my-4 w-full max-w-[560px] shadow-xl sm:my-8">
        <CardContent className="p-4 sm:p-6">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
                <ArrowRightLeft className="h-5 w-5 text-violet-600" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Move {clientName}</h2>
                <p className="text-sm text-gray-500">Pick another of your classes. Their credit moves with them.</p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting} aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </div>

          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-violet-600" />
            </div>
          ) : blocker ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{blocker}</p>
          ) : targets.length === 0 ? (
            <p className="rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-600">
              None of your classes in the next four weeks has a free space for them.
            </p>
          ) : (
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {targets.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  onClick={() => setSelectedId(target.id)}
                  className={`w-full rounded-lg border p-3 text-left transition-colors ${
                    target.id === selectedId ? "border-violet-500 bg-violet-50" : "border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <p className="font-medium text-gray-900">{target.className}</p>
                  <p className="text-sm text-gray-600">
                    {formatDateInTimeZone(target.startTime, timeZone, { weekday: "short", day: "numeric", month: "short" })}
                    {" • "}
                    {formatTimeRangeInTimeZone(target.startTime, target.endTime, timeZone)}
                  </p>
                  <p className="text-xs text-gray-500">
                    {target.locationName} • {target.spotsLeft} space{target.spotsLeft === 1 ? "" : "s"} left
                  </p>
                </button>
              ))}
            </div>
          )}

          {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={submitting}>
              Close
            </Button>
            <Button
              className="bg-violet-600 hover:bg-violet-700"
              onClick={() => void submit()}
              disabled={!selected || submitting || Boolean(blocker)}
            >
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Move here
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
