"use client"

import { useEffect, useState } from "react"
import { CalendarClock, Loader2, MapPin, Radio } from "lucide-react"
import { Button } from "@/components/ui/button"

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

  useEffect(() => {
    async function fetchState() {
      try {
        const res = await fetch(`/api/social-media/training/modules/${moduleId}/register`)
        if (!res.ok) return
        const data = await res.json()
        setRegistered(Boolean(data.registered))
        setCanRegister(Boolean(data.canRegister))
        setRegistrationCount(Number(data.registrationCount || 0))
      } catch (error) {
        console.error("Failed to fetch registration state:", error)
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
      const res = await fetch(`/api/social-media/training/modules/${moduleId}/register`, {
        method: registered ? "DELETE" : "POST",
      })
      if (!res.ok) return
      const data = await res.json()
      setRegistered(Boolean(data.registered))
      setRegistrationCount(Number(data.registrationCount || 0))
    } catch (error) {
      console.error("Failed to toggle registration:", error)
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
            <span>{new Date(liveDate).toLocaleString()}</span>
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
      <div className="mt-4 flex flex-wrap gap-2">
        {viewerRole === "TEACHER" && canRegister ? (
          <Button
            onClick={handleToggle}
            disabled={saving || loading}
            className="text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: "var(--studio-600, #e3120b)" }}
          >
            {saving || loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {registered ? "Cancel registration" : "Reserve my spot"}
          </Button>
        ) : (
          <div className="rounded-lg border border-dashed border-violet-300 px-3 py-2 text-sm text-violet-900">
            Studio owners can request support for this event via the 1:1 growth coaching panel below.
          </div>
        )}
        {viewerRole !== "TEACHER" ? (
          <Button variant="outline" asChild>
            <a href="#growth-coaching-request">Request via 1:1 coaching</a>
          </Button>
        ) : null}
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
