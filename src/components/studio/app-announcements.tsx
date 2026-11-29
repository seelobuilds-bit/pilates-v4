"use client"

import { useCallback, useEffect, useState } from "react"
import { Bell, CheckCircle2, Loader2, Send, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatLocalDateTime } from "@/lib/date-locale"

// Marketing > App notifications: the owner writes a short announcement and it pops up on the
// phones of members who have the studio's app. Sending asks "are you sure?" on the page.

type Reach = { members: number; phones: number; iphones: number; androidPhones: number; iphonesReady: boolean }
type Announcement = { id: string; title: string; body: string; attempted: number; sent: number; failed: number; createdAt: string }
type Limits = { title: number; body: number; perDay: number }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return formatLocalDateTime(date, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

export function AppAnnouncements() {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reach, setReach] = useState<Reach | null>(null)
  const [limits, setLimits] = useState<Limits>({ title: 50, body: 170, perDay: 3 })
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [sentNote, setSentNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/studio/announcements", { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setLoadError(data?.error || "App notifications could not be loaded. Please try again.")
        return
      }
      setReach(data.reach)
      setLimits(data.limits)
      setAnnouncements(data.announcements || [])
      setLoadError(null)
    } catch {
      setLoadError("App notifications could not be loaded. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const cleanTitle = title.replace(/\s+/g, " ").trim()
  const cleanBody = body.replace(/\s+/g, " ").trim()
  const ready = Boolean(cleanTitle && cleanBody && cleanTitle.length <= limits.title && cleanBody.length <= limits.body)
  const phones = reach?.phones ?? 0

  async function send() {
    setSending(true)
    setSendError(null)
    try {
      const response = await fetch("/api/studio/announcements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: cleanTitle, body: cleanBody }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setSendError(data?.error || "The announcement could not be sent. Please try again.")
        return
      }
      if (Array.isArray(data.announcements)) setAnnouncements(data.announcements)
      setSentNote(
        data.sent > 0
          ? `Sent to ${plural(data.sent, "phone", "phones")}.${data.failed > 0 ? ` ${plural(data.failed, "phone", "phones")} could not be reached.` : ""}`
          : "It went out, but no phone could be reached this time."
      )
      setTitle("")
      setBody("")
      void load()
    } catch {
      setSendError("The announcement could not be sent. Please try again.")
    } finally {
      setSending(false)
      setConfirming(false)
    }
  }

  if (loading) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="flex items-center gap-2 p-6 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading app notifications…
        </CardContent>
      </Card>
    )
  }

  if (loadError) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6 text-sm text-gray-700">{loadError}</CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-5 p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-50">
              <Bell className="h-5 w-5 text-violet-600" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Send an announcement to members&apos; phones</h2>
              <p className="mt-1 text-sm text-gray-500">
                It pops up as a notification for every member who has your app with notifications switched on. Good for a
                timetable change, a new class or studio news.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
            <div>
              {phones > 0 ? (
                <p>
                  Right now this reaches <strong>{plural(reach?.members ?? 0, "member", "members")}</strong> on{" "}
                  {plural(phones, "phone", "phones")}.
                </p>
              ) : (
                <p>No member has the app with notifications switched on yet, so there is nobody to send to.</p>
              )}
              {reach && !reach.iphonesReady ? (
                <p className="mt-1 text-gray-500">iPhones can&apos;t be reached yet. They will be counted here once that is set up.</p>
              ) : null}
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="announcement-title">Title</Label>
                <span className={`text-xs ${cleanTitle.length > limits.title ? "text-red-600" : "text-gray-400"}`}>
                  {cleanTitle.length}/{limits.title}
                </span>
              </div>
              <Input
                id="announcement-title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  setSentNote(null)
                  setConfirming(false)
                }}
                placeholder="New Saturday class"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="announcement-body">Message</Label>
                <span className={`text-xs ${cleanBody.length > limits.body ? "text-red-600" : "text-gray-400"}`}>
                  {cleanBody.length}/{limits.body}
                </span>
              </div>
              <Textarea
                id="announcement-body"
                value={body}
                onChange={(event) => {
                  setBody(event.target.value)
                  setSentNote(null)
                  setConfirming(false)
                }}
                rows={3}
                placeholder="We've added a 9am Reformer class on Saturdays. Book in the app."
              />
            </div>
          </div>

          {sendError ? <p className="text-sm text-red-600">{sendError}</p> : null}
          {sentNote ? (
            <p className="flex items-center gap-2 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> {sentNote}
            </p>
          ) : null}

          {confirming ? (
            <div className="rounded-lg border border-violet-200 bg-violet-50 p-4">
              <p className="text-sm font-medium text-gray-900">
                Send this to {plural(phones, "phone", "phones")} now? It can&apos;t be taken back once it&apos;s sent.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={send} disabled={sending} className="bg-violet-600 hover:bg-violet-700">
                  {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Yes, send it
                </Button>
                <Button variant="outline" onClick={() => setConfirming(false)} disabled={sending}>
                  Not yet
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => {
                  setSendError(null)
                  setConfirming(true)
                }}
                disabled={!ready || phones === 0}
                className="bg-violet-600 hover:bg-violet-700"
              >
                <Send className="mr-2 h-4 w-4" />
                Send announcement
              </Button>
              <span className="text-xs text-gray-500">Up to {limits.perDay} a day, so members keep their notifications on.</span>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardContent className="p-6">
          <h3 className="font-semibold text-gray-900">Sent announcements</h3>
          {announcements.length === 0 ? (
            <p className="mt-2 text-sm text-gray-500">Nothing sent yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {announcements.map((item) => (
                <li key={item.id} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <p className="font-medium text-gray-900">{item.title}</p>
                    <p className="text-xs text-gray-500">{formatWhen(item.createdAt)}</p>
                  </div>
                  <p className="mt-0.5 text-sm text-gray-600">{item.body}</p>
                  <p className="mt-1 text-xs text-gray-500">
                    Reached {plural(item.sent, "phone", "phones")}
                    {item.failed > 0 ? `, ${item.failed} could not be reached` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
