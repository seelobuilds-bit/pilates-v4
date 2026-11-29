"use client"

import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2, PhoneOutgoing, X } from "lucide-react"
import {
  INBOX_FOLLOW_UP_STATUS_LABELS,
  INBOX_OUTSIDE_REPLY_METHODS,
  INBOX_OUTSIDE_REPLY_NOTE_MAX_LENGTH,
  type InboxFollowUpFilter,
  type InboxFollowUpStatus,
  describeInboxOutsideReplyMethod,
  formatInboxWaitingTime,
} from "@/lib/inbox-follow-up-logic"
import { formatLocalDateTime } from "@/lib/date-locale"

// Studio inbox follow-up tools (RRF-042): filters, tags, the "Following up" and state pickers,
// "Replied outside CURRENT" notes and the quiet refresh. Shown when the studio's
// "Inbox follow-up tools" switch is on.

export type InboxFollowUpInfo = {
  needsReply: boolean
  waitingSince: string | null
  lastCustomerMessageAt: string | null
  lastStudioReplyAt: string | null
  status: InboxFollowUpStatus | null
  reopened: boolean
  assignedTo: { id: string; name: string } | null
}

export type InboxFollowUpSettings = {
  enabled: true
  schemaReady: boolean
  team: Array<{ id: string; name: string; role: "Owner" | "Teacher" }>
  viewerUserId: string | null
}

export type InboxOutsideReplyNote = {
  id: string
  method: string | null
  body: string
  createdByName: string | null
  createdAt: string
}

const FILTER_LABELS: Record<InboxFollowUpFilter, string> = {
  needs_reply: "Needs a reply",
  mine: "Mine",
  open: "Open",
  waiting: "Waiting on customer",
  done: "Done",
  all: "All",
}
const FILTER_ORDER: InboxFollowUpFilter[] = ["needs_reply", "mine", "open", "waiting", "done", "all"]

const STATUS_TAG_CLASSES: Record<InboxFollowUpStatus, string> = {
  open: "bg-blue-50 text-blue-700",
  waiting: "bg-amber-50 text-amber-800",
  done: "bg-emerald-50 text-emerald-700",
}

/** Re-renders every minute so "Waiting 5 minutes" keeps counting. */
export function useMinuteClock(enabled: boolean) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [enabled])
  return now
}

/**
 * Asks the server for a small fingerprint of the inbox every few seconds while the page is on
 * screen, and calls onChange when it differs, so new messages and other staff changes appear
 * without pressing Refresh. Also checks straight away when the tab comes back into view.
 */
export function useInboxPulse(enabled: boolean, onChange: () => void | Promise<void>, intervalMs = 20_000) {
  const lastPulse = useRef<string | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let inFlight = false

    const check = async () => {
      if (inFlight || document.visibilityState !== "visible") return
      inFlight = true
      try {
        const res = await fetch("/api/studio/messages?pulse=1", { cache: "no-store" })
        if (!res.ok) return
        const data = (await res.json()) as { pulse?: string | null }
        if (cancelled || !data.pulse) return
        if (lastPulse.current !== null && lastPulse.current !== data.pulse) void onChangeRef.current()
        lastPulse.current = data.pulse
      } catch {
        // Offline for a moment: the next check tries again.
      } finally {
        inFlight = false
      }
    }

    void check()
    const timer = window.setInterval(check, intervalMs)
    const onVisible = () => {
      if (document.visibilityState === "visible") void check()
    }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onVisible)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
    }
  }, [enabled, intervalMs])

  /** Call after this page changed something itself, so it is not reported back as news. */
  return () => {
    lastPulse.current = null
  }
}

export function InboxFollowUpFilterChips({
  counts,
  value,
  onChange,
}: {
  counts: Record<InboxFollowUpFilter, number>
  value: InboxFollowUpFilter
  onChange: (filter: InboxFollowUpFilter) => void
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Show conversations">
      {FILTER_ORDER.map((filter) => {
        const active = filter === value
        const count = counts[filter]
        const urgent = filter === "needs_reply" && count > 0
        return (
          <button
            key={filter}
            type="button"
            onClick={() => onChange(filter)}
            aria-pressed={active}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              active
                ? "border-violet-600 bg-violet-600 text-white"
                : urgent
                  ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
            }`}
          >
            {FILTER_LABELS[filter]}
            {filter !== "all" ? <span className="font-semibold tabular-nums">{count}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

export function InboxFollowUpTags({ followUp, now }: { followUp: InboxFollowUpInfo; now: Date }) {
  return (
    <>
      {followUp.needsReply ? (
        <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700">
          Needs a reply
          {followUp.waitingSince ? ` · ${formatInboxWaitingTime(new Date(followUp.waitingSince), now)}` : ""}
        </span>
      ) : null}
      {followUp.status ? (
        <span className={`rounded-md px-1.5 py-0.5 text-xs font-medium ${STATUS_TAG_CLASSES[followUp.status]}`}>
          {INBOX_FOLLOW_UP_STATUS_LABELS[followUp.status]}
        </span>
      ) : null}
      {followUp.assignedTo ? (
        <span className="truncate rounded-md bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">{followUp.assignedTo.name}</span>
      ) : null}
    </>
  )
}

export function describeInboxWaiting(followUp: InboxFollowUpInfo, now: Date) {
  if (followUp.needsReply && followUp.waitingSince) {
    return `Waiting for a reply for ${formatInboxWaitingTime(new Date(followUp.waitingSince), now)}`
  }
  if (followUp.lastStudioReplyAt) {
    const ago = formatInboxWaitingTime(new Date(followUp.lastStudioReplyAt), now)
    return ago === "just now" ? "Replied just now" : `Replied ${ago} ago`
  }
  return null
}

export function InboxFollowUpBar({
  clientId,
  followUp,
  settings,
  onChanged,
}: {
  clientId: string
  followUp: InboxFollowUpInfo | null
  settings: InboxFollowUpSettings
  onChanged: () => Promise<void> | void
}) {
  const [saving, setSaving] = useState<"status" | "assignee" | "note" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [method, setMethod] = useState<string>("phone")
  const [noteText, setNoteText] = useState("")

  useEffect(() => {
    setNoteOpen(false)
    setNoteText("")
    setMethod("phone")
    setError(null)
  }, [clientId])

  const locked = !settings.schemaReady
  const lockedMessage = "Following up, states and notes are being switched on for your studio. Please try again later."

  const save = async (kind: "status" | "assignee", body: Record<string, unknown>) => {
    setSaving(kind)
    setError(null)
    try {
      const res = await fetch(`/api/studio/inbox/conversations/${encodeURIComponent(clientId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || "Could not save the change. Please try again.")
        return
      }
      await onChanged()
    } catch {
      setError("Could not save the change. Please check your connection and try again.")
    } finally {
      setSaving(null)
    }
  }

  const saveNote = async () => {
    setSaving("note")
    setError(null)
    try {
      const res = await fetch(`/api/studio/inbox/conversations/${encodeURIComponent(clientId)}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, body: noteText }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || "Could not save the note. Please try again.")
        return
      }
      setNoteOpen(false)
      setNoteText("")
      await onChanged()
    } catch {
      setError("Could not save the note. Please check your connection and try again.")
    } finally {
      setSaving(null)
    }
  }

  const assignedId = followUp?.assignedTo?.id ?? "none"
  const assignedIsFormer = Boolean(followUp?.assignedTo && !settings.team.some((member) => member.id === followUp.assignedTo?.id))

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
          Following up
          <Select
            value={assignedId}
            disabled={locked || saving !== null}
            onValueChange={(value) => void save("assignee", { assignedToUserId: value === "none" ? null : value })}
          >
            <SelectTrigger className="h-8 w-[10.5rem] bg-white text-xs text-gray-900" aria-label="Who is following up">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Nobody yet</SelectItem>
              {assignedIsFormer && followUp?.assignedTo ? (
                <SelectItem value={followUp.assignedTo.id}>{followUp.assignedTo.name}</SelectItem>
              ) : null}
              {settings.team.map((member) => (
                <SelectItem key={member.id} value={member.id}>
                  {member.name}
                  {member.id === settings.viewerUserId ? " (you)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
          State
          <Select
            value={followUp?.status ?? undefined}
            disabled={locked || saving !== null}
            onValueChange={(value) => void save("status", { status: value })}
          >
            <SelectTrigger className="h-8 w-[11.5rem] bg-white text-xs text-gray-900" aria-label="Conversation state">
              <SelectValue placeholder="Not set" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="waiting">Waiting on customer</SelectItem>
              <SelectItem value="done">Done</SelectItem>
            </SelectContent>
          </Select>
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          disabled={locked || saving !== null}
          onClick={() => setNoteOpen((open) => !open)}
          aria-expanded={noteOpen}
        >
          <PhoneOutgoing className="mr-1.5 h-3.5 w-3.5" />
          Replied outside CURRENT
        </Button>
        {saving && saving !== "note" ? <Loader2 className="h-4 w-4 animate-spin text-violet-600" aria-label="Saving" /> : null}
      </div>
      {followUp?.reopened ? (
        <p className="text-xs text-blue-700">Reopened because the customer wrote again.</p>
      ) : null}
      {locked ? <p className="text-xs text-gray-500">{lockedMessage}</p> : null}
      {noteOpen ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-gray-900">Record a reply sent outside CURRENT</p>
            <button type="button" onClick={() => setNoteOpen(false)} className="rounded p-1 text-gray-500 hover:bg-gray-200" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className="bg-white text-sm" aria-label="How you replied">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INBOX_OUTSIDE_REPLY_METHODS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Textarea
              id={`outside-reply-${clientId}`}
              value={noteText}
              onChange={(event) => setNoteText(event.target.value.slice(0, INBOX_OUTSIDE_REPLY_NOTE_MAX_LENGTH))}
              placeholder="What was said or agreed (optional)"
              rows={2}
              className="bg-white text-sm"
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-gray-500">Saved in this conversation with your name and the time. The customer does not see it.</p>
            <Button type="button" size="sm" className="bg-violet-600 hover:bg-violet-700" disabled={saving !== null} onClick={() => void saveNote()}>
              {saving === "note" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Save note
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <p className="text-xs text-red-600" role="alert">{error}</p> : null}
    </div>
  )
}

export function InboxOutsideReplyNoteCard({ note }: { note: InboxOutsideReplyNote }) {
  return (
    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-100 px-4 py-3 text-sm text-gray-700">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        Replied outside CURRENT · {describeInboxOutsideReplyMethod(note.method)}
      </p>
      {note.body ? <p className="mt-1 whitespace-pre-wrap break-words">{note.body}</p> : null}
      <p className="mt-1 text-xs text-gray-500">
        {note.createdByName || "Studio team"} · {formatLocalDateTime(new Date(note.createdAt))}
      </p>
    </div>
  )
}
