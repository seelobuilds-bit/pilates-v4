"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, ChevronDown, ChevronUp, Clock, Loader2, Mail, MapPin, MessageSquare, Phone } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { shortLinksText } from "@/components/ui/linkified-text"
import { formatInboxWaitingTime } from "@/lib/inbox-follow-up-logic"
import {
  INBOX_WAITING_TAGS,
  INBOX_WAITING_TAG_HINTS,
  INBOX_WAITING_TAG_LABELS,
  type InboxWaitingTag,
} from "@/lib/inbox-waiting-board-logic"
import type { InboxWaitingBoard, InboxWaitingBoardItem } from "@/lib/inbox-waiting-board"
import { getBrowserLocalStorage, readStorageValue, writeStorageValue } from "@/lib/browser-storage"
import { formatLocalDateTime } from "@/lib/date-locale"

// "Waiting for a reply" board at the top of the studio inbox: everyone waiting on the studio,
// longest wait first, with tags, counts, tag and location filters, and one click to open the
// conversation. Shown when the studio's "Waiting for a reply board" switch is on.

const COLLAPSED_STORAGE_KEY = "current:studio-inbox:waiting-board-collapsed"
const DAY_MS = 24 * 60 * 60 * 1000

type BoardResponse = ({ enabled: true } & InboxWaitingBoard) | { enabled: false }

const TAG_CLASSES: Record<InboxWaitingTag, string> = {
  over_a_day: "bg-red-50 text-red-700",
  new_lead: "bg-emerald-50 text-emerald-700",
  booking_question: "bg-blue-50 text-blue-700",
  payment_question: "bg-amber-50 text-amber-800",
  reopened: "bg-violet-50 text-violet-700",
  unassigned: "bg-gray-100 text-gray-600",
  mine: "bg-violet-100 text-violet-800",
}

// Shown on each row; "Nobody following up" and "Mine" are shown as the name instead.
const ROW_TAGS: InboxWaitingTag[] = ["new_lead", "booking_question", "payment_question", "reopened"]

function ChannelIcon({ channel }: { channel: "CHAT" | "EMAIL" | "SMS" }) {
  if (channel === "EMAIL") return <Mail aria-label="Email" className="h-3.5 w-3.5 shrink-0 text-gray-400" />
  if (channel === "SMS") return <Phone aria-label="Text" className="h-3.5 w-3.5 shrink-0 text-gray-400" />
  return <MessageSquare aria-label="Chat" className="h-3.5 w-3.5 shrink-0 text-gray-400" />
}

export function InboxWaitingBoardPanel({
  refreshKey,
  now,
  selectedClientId,
  onOpen,
  onAvailabilityChange,
}: {
  /** Change it to reload the board (new messages, a reply sent, a state changed). */
  refreshKey: number
  now: Date
  selectedClientId: string | null
  onOpen: (item: InboxWaitingBoardItem) => void
  /** Tells the page whether the board is switched on for this studio. */
  onAvailabilityChange?: (enabled: boolean) => void
}) {
  const [board, setBoard] = useState<InboxWaitingBoard | null>(null)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [tag, setTag] = useState<InboxWaitingTag | null>(null)
  const [locationId, setLocationId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const requestRef = useRef(0)
  const availabilityRef = useRef(onAvailabilityChange)
  availabilityRef.current = onAvailabilityChange

  useEffect(() => {
    setCollapsed(readStorageValue(getBrowserLocalStorage(), COLLAPSED_STORAGE_KEY) === "1")
  }, [])

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      writeStorageValue(getBrowserLocalStorage(), COLLAPSED_STORAGE_KEY, current ? "0" : "1")
      return !current
    })
  }

  const load = useCallback(
    async (options: { cursor?: string | null; quiet?: boolean } = {}) => {
      const requestId = ++requestRef.current
      const params = new URLSearchParams()
      if (tag) params.set("tag", tag)
      if (locationId) params.set("location", locationId)
      if (options.cursor) params.set("cursor", options.cursor)
      if (options.cursor) setLoadingMore(true)
      else if (!options.quiet) setLoading(true)
      try {
        const res = await fetch(`/api/studio/inbox/waiting?${params.toString()}`, { cache: "no-store" })
        const data = (await res.json().catch(() => null)) as BoardResponse | { error?: string } | null
        if (requestId !== requestRef.current) return
        if (!res.ok || !data || !("enabled" in data)) {
          setError((data && "error" in data && data.error) || "Could not load who is waiting for a reply.")
          return
        }
        setError(null)
        setEnabled(data.enabled)
        availabilityRef.current?.(data.enabled)
        if (!data.enabled) return
        setBoard((current) =>
          options.cursor && current ? { ...data, items: [...current.items, ...data.items] } : data
        )
      } catch {
        if (requestId === requestRef.current) setError("Could not load who is waiting for a reply. Check your connection.")
      } finally {
        if (requestId === requestRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [tag, locationId]
  )

  // Filters changed: load from the top.
  useEffect(() => {
    void load()
  }, [load])

  // Something changed in the inbox: reload quietly, keeping the filters.
  const firstRefresh = useRef(true)
  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false
      return
    }
    void load({ quiet: true })
  }, [refreshKey])

  if (enabled === false || (enabled === null && !error)) return null

  const total = board?.total ?? 0
  const visibleTags = INBOX_WAITING_TAGS.filter((value) => value === tag || (board?.tagCounts[value] ?? 0) > 0)
  const showLocations = (board?.locations.length ?? 0) > 1

  return (
    <section
      aria-label="Waiting for a reply"
      className="shrink-0 border-b border-gray-200 bg-white px-4 py-3"
      data-testid="inbox-waiting-board"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          className="flex min-w-0 items-center gap-2 rounded-md text-left"
        >
          <Clock className="h-4 w-4 shrink-0 text-violet-600" aria-hidden="true" />
          <span className="text-sm font-semibold text-gray-900">Waiting for a reply</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
              total > 0 ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {total}
          </span>
          {total > 0 && !collapsed ? <span className="hidden text-xs text-gray-500 sm:inline">Longest wait first</span> : null}
          {collapsed ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronUp className="h-4 w-4 text-gray-400" />}
        </button>
        {!collapsed && showLocations && board ? (
          <Select value={locationId ?? "all"} onValueChange={(value) => setLocationId(value === "all" ? null : value)}>
            <SelectTrigger className="h-8 w-full bg-white text-xs sm:w-48" aria-label="Location">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All locations ({board.total})</SelectItem>
              {board.locations.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.name} ({location.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      {collapsed ? null : (
        <>
          {board && (total > 0 || tag || locationId) ? (
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Show only">
              <TagChip active={tag === null} label="All" count={board.totalInLocation} onClick={() => setTag(null)} />
              {visibleTags.map((value) => (
                <TagChip
                  key={value}
                  active={tag === value}
                  label={INBOX_WAITING_TAG_LABELS[value]}
                  hint={INBOX_WAITING_TAG_HINTS[value]}
                  count={board.tagCounts[value]}
                  urgent={value === "over_a_day"}
                  onClick={() => setTag(tag === value ? null : value)}
                />
              ))}
            </div>
          ) : null}

          {error ? (
            <p className="mt-2 text-xs text-red-600" role="alert">
              {error}
            </p>
          ) : null}

          {loading && !board ? (
            <div className="flex items-center gap-2 py-3 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : board && board.items.length === 0 ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-gray-500">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              {total === 0 ? "Nobody is waiting for a reply." : "Nobody here. Try another tag or location."}
            </p>
          ) : board ? (
            <ul className={`mt-2 max-h-[min(14rem,20vh)] divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-100 ${loading ? "opacity-60" : ""}`}>
              {board.items.map((item) => (
                <li key={item.clientId}>
                  <WaitingRow item={item} now={now} selected={item.clientId === selectedClientId} onOpen={onOpen} />
                </li>
              ))}
              {board.nextCursor ? (
                <li>
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void load({ cursor: board.nextCursor })}
                    className="flex w-full items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-violet-700 hover:bg-violet-50"
                  >
                    {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Show more ({board.matching - board.items.length} more)
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
        </>
      )}
    </section>
  )
}

function TagChip({
  active,
  label,
  count,
  hint,
  urgent,
  onClick,
}: {
  active: boolean
  label: string
  count: number
  hint?: string
  urgent?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={hint}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
        active
          ? "border-violet-600 bg-violet-600 text-white"
          : urgent && count > 0
            ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
            : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
      }`}
    >
      {label}
      <span className="font-semibold tabular-nums">{count}</span>
    </button>
  )
}

function WaitingRow({
  item,
  now,
  selected,
  onOpen,
}: {
  item: InboxWaitingBoardItem
  now: Date
  selected: boolean
  onOpen: (item: InboxWaitingBoardItem) => void
}) {
  const since = new Date(item.waitingSince)
  const overADay = now.getTime() - since.getTime() > DAY_MS
  const preview = item.preview
  const previewText = preview ? shortLinksText(preview.subject?.trim() || preview.body).replace(/\s+/g, " ").trim() : ""
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-current={selected ? "true" : undefined}
      className={`grid w-full grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 px-3 py-2 text-left transition-colors hover:bg-gray-50 sm:grid-cols-[11rem_1fr_auto] ${
        selected ? "bg-violet-50" : ""
      }`}
    >
      <span className="truncate text-sm font-medium text-gray-900">{item.clientName}</span>
      <span className="col-span-2 row-start-2 flex min-w-0 items-center gap-1.5 text-sm text-gray-600 sm:col-span-1 sm:col-start-2 sm:row-start-1">
        {preview ? <ChannelIcon channel={preview.channel} /> : null}
        <span className="truncate">{previewText || "No text"}</span>
      </span>
      <span
        className={`col-start-2 row-start-1 whitespace-nowrap text-xs font-semibold tabular-nums sm:col-start-3 ${
          overADay ? "text-red-700" : "text-gray-500"
        }`}
        title={`First unanswered message: ${formatLocalDateTime(since)}`}
      >
        {formatInboxWaitingTime(since, now)}
      </span>
      <span className="col-span-2 row-start-3 flex flex-wrap items-center gap-1 sm:col-span-2 sm:col-start-2 sm:row-start-2">
        {item.tags
          .filter((tag) => ROW_TAGS.includes(tag))
          .map((tag) => (
            <span key={tag} className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${TAG_CLASSES[tag]}`}>
              {INBOX_WAITING_TAG_LABELS[tag]}
            </span>
          ))}
        {item.assignedTo ? (
          <span className={`rounded-md px-1.5 py-0.5 text-[11px] ${item.tags.includes("mine") ? TAG_CLASSES.mine : "bg-gray-100 text-gray-600"}`}>
            {item.tags.includes("mine") ? "You" : item.assignedTo.name}
          </span>
        ) : null}
        {item.location ? (
          <span className="inline-flex items-center gap-0.5 text-[11px] text-gray-500">
            <MapPin className="h-3 w-3" aria-hidden="true" />
            {item.location.name}
          </span>
        ) : null}
      </span>
    </button>
  )
}
