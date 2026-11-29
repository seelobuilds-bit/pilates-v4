"use client"

import { useEffect, useState } from "react"
import { CalendarClock, Loader2, MapPin, Radio } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatLocalDateTime } from "@/lib/date-locale"

export function TrainingModuleRegistration({
  moduleId,
  isLive,
  isInPerson,
  liveDate,
  liveUrl,
  eventLocation,
  maxAttendees,
  viewerRole,
}: {
  moduleId: string
  isLive: boolean
  isInPerson: boolean
  liveDate: string | null
  liveUrl: string | null
  eventLocation: string | null
  maxAttendees: number | null
  viewerRole: "OWNER" | "TEACHER"
}) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [registered, setRegistered] = useState(false)
  const [canRegister, setCanRegister] = useState(false)
  const [registrationCount, setRegistrationCount] = useState(0)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function fetchState() {
      try {
        const res = await fetch(`/api/social-media/training/modules/${moduleId}/register`)
        if (!res.ok) {
          setError("Unable to load registration state right now.")
          return
        }
        const data = await res.json()
        setRegistered(Boolean(data.registered))
        setCanRegister(Boolean(data.canRegister))
        setRegistrationCount(Number(data.registrationCount || 0))
        setError(null)
      } catch (error) {
        console.error("Failed to fetch registration state:", error)
        setError("Unable to load registration state right now.")
      } finally {
        setLoading(false)
      }
    }

    if (isLive || isInPerson) {
      fetchState()
    } else {
      setLoading(false)
    }
  }, [moduleId, isInPerson, isLive])

  if (!isLive && !isInPerson) return null

  async function handleToggle() {
    try {
      setSaving(true)
      setError(null)
      const res = await fetch(`/api/social-media/training/modules/${moduleId}/register`, {
        method: registered ? "DELETE" : "POST",
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setError(typeof data?.error === "string" ? data.error : "Unable to update registration right now.")
        return
      }
      const data = await res.json()
      setRegistered(Boolean(data.registered))
      setRegistrationCount(Number(data.registrationCount || 0))
      setCanRegister(true)
    } catch (error) {
      console.error("Failed to toggle registration:", error)
      setError("Unable to update registration right now.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-2xl border border-violet-200 bg-violet-50 p-4">
      <div className="mb-3 flex items-center gap-2">
        {isLive ? <Radio className="h-4 w-4 text-violet-600" /> : <MapPin className="h-4 w-4 text-violet-600" />}
        <h3 className="font-semibold text-gray-900">{isLive ? "Live Academy Session" : "In-Person Workshop"}</h3>
      </div>
      <div className="space-y-2 text-sm text-gray-700">
        {liveDate ? (
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-gray-400" />
            <span>{formatLocalDateTime(new Date(liveDate))}</span>
          </div>
        ) : null}
        {eventLocation ? (
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-gray-400" />
            <span>{eventLocation}</span>
          </div>
        ) : null}
        <p>
          {registrationCount}
          {maxAttendees ? ` / ${maxAttendees}` : ""} registered
        </p>
      </div>
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      {!loading && !canRegister ? (
        <p className="mt-2 text-xs text-violet-700">Registration will go live once your studio session is fully recognized on this deploy.</p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {viewerRole === "OWNER" || viewerRole === "TEACHER" ? (
          <Button
            onClick={handleToggle}
            disabled={saving || loading}
            className="text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: "var(--studio-600, #e3120b)" }}
          >
            {saving || loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {registered ? "Cancel registration" : "Register"}
          </Button>
        ) : (
          <div className="rounded-lg border border-dashed border-violet-300 px-3 py-2 text-sm text-violet-900">
            Sign in with an active studio account to register for this event.
          </div>
        )}
        {liveUrl ? (
          <Button variant="outline" asChild>
            <a href={liveUrl} target="_blank" rel="noopener noreferrer">
              Open event link
            </a>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
