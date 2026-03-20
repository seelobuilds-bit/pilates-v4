"use client"

import { useEffect, useMemo, useState } from "react"
import { CalendarClock, Loader2, Radio, Sparkles } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

type TrainingRequestRecord = {
  id: string
  title: string
  status: string
  trainingSubtype?: string | null
  scheduledDate?: string | null
}

const REQUEST_TYPES = [
  { value: "social-1-1", label: "1:1 growth coaching" },
  { value: "weekly-qa", label: "Weekly Q&A" },
  { value: "workshop-online", label: "Online workshop" },
  { value: "workshop-in-person", label: "In-person workshop" },
  { value: "teacher-content-session", label: "Teacher content training session" },
] as const

export function GrowthAcademyBookingPanel({
  role,
  prefilledTitle,
}: {
  role: "OWNER" | "TEACHER"
  prefilledTitle?: string | null
}) {
  const [requestType, setRequestType] = useState<(typeof REQUEST_TYPES)[number]["value"]>("social-1-1")
  const [description, setDescription] = useState("")
  const [preferredDate1, setPreferredDate1] = useState("")
  const [preferredDate2, setPreferredDate2] = useState("")
  const [preferredDate3, setPreferredDate3] = useState("")
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [requests, setRequests] = useState<TrainingRequestRecord[]>([])

  useEffect(() => {
    async function fetchRequests() {
      try {
        const res = await fetch("/api/class-flows/training-requests")
        if (!res.ok) return
        const data = await res.json()
        setRequests(Array.isArray(data) ? data : [])
      } catch (error) {
        console.error("Failed to fetch training requests:", error)
      } finally {
        setLoading(false)
      }
    }
    fetchRequests()
  }, [])

  const title = useMemo(() => {
    const matched = REQUEST_TYPES.find((type) => type.value === requestType)?.label || "Training request"
    if (prefilledTitle) {
      return `${matched}: ${prefilledTitle}`
    }
    return matched
  }, [prefilledTitle, requestType])

  async function handleSubmit() {
    if (!description.trim()) return
    try {
      setSaving(true)
      const res = await fetch("/api/class-flows/training-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKind: "TRAINING",
          requestSource: role === "OWNER" ? "OWNER" : "TEACHER",
          title,
          description,
          trainingType: requestType,
          preferredDate1: preferredDate1 || null,
          preferredDate2: preferredDate2 || null,
          preferredDate3: preferredDate3 || null,
        }),
      })
      if (!res.ok) return
      const data = await res.json()
      setRequests((prev) => [data, ...prev])
      setDescription("")
      setPreferredDate1("")
      setPreferredDate2("")
      setPreferredDate3("")
    } catch (error) {
      console.error("Failed to create training request:", error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <CalendarClock className="h-5 w-5 text-gray-400" />
          <div>
            <h3 className="font-semibold text-gray-900">Book Growth Support</h3>
            <p className="text-sm text-gray-500">
              Request 1:1 content support, Q&As, workshops, or training sessions without leaving the academy.
            </p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Training type</Label>
              <Select value={requestType} onValueChange={(value) => setRequestType(value as (typeof REQUEST_TYPES)[number]["value"])}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REQUEST_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>What do you want help with?</Label>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Tell us what you want covered, the module/topic, your goal, and anything we should prep for."
                className="min-h-32"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label>Preferred date 1</Label>
                <Input type="datetime-local" value={preferredDate1} onChange={(event) => setPreferredDate1(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Preferred date 2</Label>
                <Input type="datetime-local" value={preferredDate2} onChange={(event) => setPreferredDate2(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Preferred date 3</Label>
                <Input type="datetime-local" value={preferredDate3} onChange={(event) => setPreferredDate3(event.target.value)} />
              </div>
            </div>

            <div className="flex justify-end">
              <Button onClick={handleSubmit} disabled={saving || !description.trim()}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                Send request
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-gray-900">Recent training requests</h4>
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading requests
              </div>
            ) : requests.length > 0 ? (
              requests.slice(0, 5).map((request) => (
                <div key={request.id} className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-gray-900">{request.title}</p>
                    <span className="text-xs uppercase tracking-wide text-gray-500">{request.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {request.scheduledDate
                      ? `Scheduled ${new Date(request.scheduledDate).toLocaleString()}`
                      : request.trainingSubtype || "Awaiting scheduling"}
                  </p>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-gray-300 p-4 text-sm text-gray-500">
                No academy bookings yet.
              </div>
            )}

            <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900">
              <div className="mb-1 flex items-center gap-2 font-medium">
                <Radio className="h-4 w-4" />
                Live events and workshops
              </div>
              <p className="text-violet-700">
                Teachers can also reserve live event seats directly from the module card when a session is marked live or in-person.
              </p>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
