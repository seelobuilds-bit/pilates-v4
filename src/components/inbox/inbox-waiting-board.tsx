"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, CornerUpLeft, Loader2, Mail, MapPin, MessageSquare, Phone } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { shortLinksText } from "@/components/ui/linkified-text"
import {
  INBOX_WAITING_TAGS,
  INBOX_WAITING_TAG_HINTS,
  INBOX_WAITING_TAG_LABELS,
  splitWaitingTime,
  type InboxWaitingTag,
} from "@/lib/inbox-waiting-board-logic"
import type { InboxWaitingBoard, InboxWaitingBoardItem } from "@/lib/inbox-waiting-board"
import { formatLocalDateTime } from "@/lib/date-locale"

// "Waiting for a reply": everyone waiting on the studio, longest wait first.
// - "wide" fills the inbox when no conversation is open: one calm card per person showing how
//   long they have waited, who they are, what they asked, and a Reply button.
// - "compact" is the same list in the left column while a conversation is open.
// Shown when the studio's "Waiting for a reply board" switch is on (polish round 1, 29 Nov 2026).

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

type BoardResponse = ({ enabled: true } & InboxWaitingBoard) | { enabled: false }

const TAG_CLASSES: Record<InboxWaitingTag, string> = {
  over_a_day: "bg-red-50 text-red-700 ring-red-100",
  new_lead: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  booking_question: "bg-sky-50 text-sky-700 ring-sky-100",
  payment_question: "bg-amber-50 text-amber-800 ring-amber-100",
  reopened: "bg-violet-50 text-violet-700 ring-violet-100",
  unassigned: "bg-gray-50 text-gray-600 ring-gray-200",
  mine: "bg-violet-50 text-violet-700 ring-violet-100",
}

// What each card shows as "what about". The wait colour already says "over a day", and the
// person following up is shown by name.
const ROW_TAGS: InboxWaitingTag[] = ["new_lead", "booking_question", "payment_question", "reopened"]

// Short chip names for the filter row.
const FILTER_LABELS: Record<InboxWaitingTag, string> = {
  over_a_day: "Over a day",
  new_lead: "New leads",
  booking_question: "Bookings",
  payment_question: "Payments",
  reopened: "Wrote again",
  unassigned: "Nobody following up",
  mine: "Mine",
}

const CHANNEL_LABELS = { CHAT: "Chat", EMAIL: "Email", SMS: "Text" } as const

function ChannelIcon({ channel, className = "h-3.5 w-3.5" }: { channel: "CHAT" | "EMAIL" | "SMS"; className?: string }) {
  if (channel === "EMAIL") return <Mail aria-hidden="true" className={`${className} shrink-0`} />
  if (channel === "SMS") return <Phone aria-hidden="true" className={`${className} shrink-0`} />
  return <MessageSquare aria-hidden="true" className={`${className} shrink-0`} />
}

type Urgency = "late" | "soon" | "fresh"

function urgencyOf(since: Date, now: Date): Urgency {
  const waited = now.getTime() - since.getTime()
  if (waited >= DAY_MS) return "late"
  if (waited >= 4 * HOUR_MS) return "soon"
  return "fresh"
}

const URGENCY_BLOCK: Record<Urgency, string> = {
  late: "bg-red-50 text-red-700",
  soon: "bg-amber-50 text-amber-800",
  fresh: "bg-gray-100 text-gray-700",
}

const URGENCY_TEXT: Record<Urgency, string> = {
  late: "text-red-700",
  soon: "text-amber-700",
  fresh: "text-gray-500",
}

function shortWait(since: Date, now: Date) {
  const { value, unit } = splitWaitingTime(since, now)
  if (!unit) return "now"
  const short = unit.startsWith("min") ? "m" : unit.startsWith("hour") ? "h" : unit.startsWith("day") ? "d" : unit.startsWith("week") ? "w" : "mo"
  return `${value}${short}`
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?"
}

function previewOf(item: InboxWaitingBoardItem) {
  const preview = item.preview
  if (!preview) return ""
  const body = shortLinksText(preview.body).replace(/\s+/g, " ").trim()
  const subject = preview.subject?.trim()
  // Emails: the subject alone ("Question") says little, so show the words they wrote.
  if (subject && body && !/^re:/i.test(subject) && subject.length > 24) return `${subject}: ${body}`
  return body || subject || ""
}

export function InboxWaitingBoardPanel({
  layout,
  refreshKey,
  now,
  selectedClientId,
  onOpen,
  onShowAll,
}: {
  /** "wide" when no conversation is open; "compact" beside an open conversation. */
  layout: "wide" | "compact"
  /** Change it to reload the list (new messages, a reply sent, a state changed). */
  refreshKey: number
  now: Date
  selectedClientId: string | null
  onOpen: (item: InboxWaitingBoardItem) => void
  /** "See all conversations" when nobody is waiting. */
  onShowAll: () => void
}) {
  const [board, setBoard] = useState<InboxWaitingBoard | null>(null)
  const [tag, setTag] = useState<InboxWaitingTag | null>(null)
  const [locationId, setLocationId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef(0)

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
        if (!res.ok || !data || !("enabled" in data) || !data.enabled) {
          setError((data && "error" in data && data.error) || "Could not load who is waiting for a reply.")
          return
        }
        setError(null)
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

  const wide = layout === "wide"
  const total = board?.total ?? 0
  const visibleTags = INBOX_WAITING_TAGS.filter((value) => value === tag || (board?.tagCounts[value] ?? 0) > 0)
  const showLocations = (board?.locations.length ?? 0) > 1
  const oldest = board?.items[0] && !tag && !locationId ? splitWaitingTime(new Date(board.items[0].waitingSince), now) : null
  const oldestText = oldest && oldest.unit ? `${oldest.value} ${oldest.unit}` : null

  return (
    <section
      aria-label="Waiting for a reply"
      data-testid="inbox-waiting-board"
      data-layout={layout}
      className="flex min-h-0 w-full flex-1 flex-col bg-gray-50"
    >
      {/* Header: what this is, how many, and the location picker. */}
      <div className={wide ? "px-4 pt-5 sm:px-6" : "border-b border-gray-200 bg-white px-4 pt-3"}>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className={wide ? "text-lg font-semibold text-gray-900" : "text-sm font-semibold text-gray-900"}>
              Waiting for a reply
            </h2>
            {wide ? (
              <p className="text-sm text-gray-500">
                {board === null
                  ? "Everyone who wrote in and has not had an answer yet."
                  : total === 0
                    ? "Everyone has had an answer."
                    : `${total} ${total === 1 ? "person" : "people"}${oldestText ? `, the longest for ${oldestText}` : ""}. Longest wait first.`}
              </p>
            ) : null}
          </div>
          {showLocations && board ? (
            <Select value={locationId ?? "all"} onValueChange={(value) => setLocationId(value === "all" ? null : value)}>
              <SelectTrigger
                className={`bg-white ${wide ? "h-9 w-full text-sm sm:w-56" : "h-8 w-full text-xs"}`}
                aria-label="Location"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden="true" />
                  <SelectValue />
                </span>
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

        {/* What about: one row of chips with counts. */}
        {board && (total > 0 || tag || locationId) ? (
          <div className={`app-scrollbar -mx-1 overflow-x-auto px-1 ${wide ? "mt-4 pb-1" : "mt-2 pb-2"}`}>
            <div className="flex min-w-max gap-1.5" role="group" aria-label="Show only">
              <FilterChip active={tag === null} label="Everyone" count={board.totalInLocation} onClick={() => setTag(null)} small={!wide} />
              {visibleTags.map((value) => (
                <FilterChip
                  key={value}
                  active={tag === value}
                  label={FILTER_LABELS[value]}
                  hint={INBOX_WAITING_TAG_HINTS[value]}
                  count={board.tagCounts[value]}
                  urgent={value === "over_a_day"}
                  small={!wide}
                  onClick={() => setTag(tag === value ? null : value)}
                />
              ))}
            </div>
          </div>
        ) : null}
        {wide && tag ? <p className="mt-1 text-xs text-gray-500">{INBOX_WAITING_TAG_HINTS[tag]}</p> : null}
      </div>

      {error ? (
        <p className={`text-sm text-red-600 ${wide ? "px-4 pt-3 sm:px-6" : "px-4 pt-2"}`} role="alert">
          {error}
        </p>
      ) : null}

      <div className={`min-h-0 flex-1 overflow-y-auto ${wide ? "px-4 pb-24 pt-3 sm:px-6 sm:pb-6" : ""}`}>
        {loading && !board ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : board && board.items.length === 0 ? (
          <AllCaughtUp filtered={total > 0} onShowAll={onShowAll} onClearFilters={() => { setTag(null); setLocationId(null) }} wide={wide} />
        ) : board ? (
          <ul
            className={`${wide ? "grid gap-2" : "divide-y divide-gray-100 bg-white"} transition-opacity ${loading ? "opacity-60" : ""}`}
          >
            {board.items.map((item) => (
              <li key={item.clientId}>
                {wide ? (
                  <WaitingCard item={item} now={now} onOpen={onOpen} />
                ) : (
                  <WaitingCompactRow item={item} now={now} selected={item.clientId === selectedClientId} onOpen={onOpen} />
                )}
              </li>
            ))}
            {board.nextCursor ? (
              <li className={wide ? "pt-1" : ""}>
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void load({ cursor: board.nextCursor })}
                  className={`flex w-full items-center justify-center gap-1.5 text-sm font-medium text-violet-700 transition-colors hover:bg-violet-50 ${
                    wide ? "rounded-xl border border-dashed border-gray-300 py-2.5" : "px-3 py-3"
                  }`}
                >
                  {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Show {Math.min(25, board.matching - board.items.length)} more
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>
    </section>
  )
}

function FilterChip({
  active,
  label,
  count,
  hint,
  urgent,
  small,
  onClick,
}: {
  active: boolean
  label: string
  count: number
  hint?: string
  urgent?: boolean
  small?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={hint}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
        small ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
      } ${
        active
          ? "border-gray-900 bg-gray-900 text-white"
          : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
      }`}
    >
      {label}
      <span
        className={`tabular-nums ${
          active ? "text-white/80" : urgent && count > 0 ? "font-semibold text-red-600" : "text-gray-400"
        }`}
      >
        {count}
      </span>
    </button>
  )
}

function RowTags({ item, small }: { item: InboxWaitingBoardItem; small?: boolean }) {
  const tags = item.tags.filter((tag) => ROW_TAGS.includes(tag))
  if (tags.length === 0) return null
  return (
    <>
      {tags.map((tag) => (
        <span
          key={tag}
          className={`rounded-md px-1.5 py-0.5 font-medium ring-1 ring-inset ${small ? "text-[11px]" : "text-xs"} ${TAG_CLASSES[tag]}`}
        >
          {INBOX_WAITING_TAG_LABELS[tag]}
        </span>
      ))}
    </>
  )
}

function WaitingCard({
  item,
  now,
  onOpen,
}: {
  item: InboxWaitingBoardItem
  now: Date
  onOpen: (item: InboxWaitingBoardItem) => void
}) {
  const since = new Date(item.waitingSince)
  const urgency = urgencyOf(since, now)
  const wait = splitWaitingTime(since, now)
  const text = previewOf(item)
  const mine = item.tags.includes("mine")
  return (
    <button
      type="button"
      data-testid="waiting-row"
      onClick={() => onOpen(item)}
      className="group flex w-full items-stretch gap-3 rounded-xl border border-gray-200 bg-white p-3 text-left sm:px-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all duration-150 hover:border-gray-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 motion-reduce:transition-none sm:gap-4"
    >
      {/* How long: the first thing the eye lands on. */}
      <span
        className={`flex w-14 shrink-0 flex-col items-center justify-center rounded-lg py-1.5 sm:w-[4.5rem] ${URGENCY_BLOCK[urgency]}`}
        title={`Waiting since ${formatLocalDateTime(since)}`}
      >
        <span className="text-xl font-semibold leading-none tabular-nums sm:text-2xl">{wait.value}</span>
        {wait.unit ? <span className="mt-1 text-[11px] font-medium leading-none">{wait.unit}</span> : null}
      </span>

      <span className="min-w-0 flex-1">
        {/* Who */}
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-[15px] font-semibold text-gray-900">{item.clientName}</span>
          <span className="inline-flex items-center gap-1 text-xs text-gray-500">
            {item.preview ? (
              <>
                <ChannelIcon channel={item.preview.channel} className="h-3.5 w-3.5" />
                {CHANNEL_LABELS[item.preview.channel]}
              </>
            ) : null}
            {item.location ? (
              <>
                <span aria-hidden="true">·</span>
                {item.location.name}
              </>
            ) : null}
            {item.assignedTo ? (
              <>
                <span aria-hidden="true">·</span>
                {mine ? "You are following up" : `${item.assignedTo.name} is following up`}
              </>
            ) : null}
          </span>
          <RowTags item={item} />
        </span>
        {/* What about */}
        <span className="mt-1 line-clamp-2 block text-sm leading-snug text-gray-600">{text || "No text"}</span>
      </span>

      {/* One click to reply */}
      <span className="hidden shrink-0 items-center self-center rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors group-hover:border-violet-600 group-hover:bg-violet-600 group-hover:text-white sm:inline-flex">
        <CornerUpLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Reply
      </span>
    </button>
  )
}

function WaitingCompactRow({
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
  const urgency = urgencyOf(since, now)
  const text = previewOf(item)
  return (
    <button
      type="button"
      data-testid="waiting-row"
      onClick={() => onOpen(item)}
      aria-current={selected ? "true" : undefined}
      className={`flex w-full gap-3 border-l-[3px] px-4 py-3 text-left transition-colors hover:bg-gray-50 ${
        selected ? "border-l-violet-600 bg-violet-50/60" : "border-l-transparent"
      }`}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600">
        {initials(item.clientName)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-semibold text-gray-900">{item.clientName}</span>
          <span
            className={`shrink-0 text-xs font-semibold tabular-nums ${URGENCY_TEXT[urgency]}`}
            title={`Waiting since ${formatLocalDateTime(since)}`}
          >
            {shortWait(since, now)}
          </span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1 text-sm text-gray-600">
          {item.preview ? <ChannelIcon channel={item.preview.channel} className="h-3.5 w-3.5 text-gray-400" /> : null}
          <span className="truncate">{text || "No text"}</span>
        </span>
        {item.tags.some((tag) => ROW_TAGS.includes(tag)) ? (
          <span className="mt-1.5 flex flex-wrap gap-1">
            <RowTags item={item} small />
          </span>
        ) : null}
      </span>
    </button>
  )
}

function AllCaughtUp({
  filtered,
  wide,
  onShowAll,
  onClearFilters,
}: {
  filtered: boolean
  wide: boolean
  onShowAll: () => void
  onClearFilters: () => void
}) {
  return (
    <div className={`flex flex-col items-center justify-center text-center ${wide ? "py-20" : "px-4 py-10"}`}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50">
        <CheckCircle2 className="h-6 w-6 text-emerald-600" aria-hidden="true" />
      </span>
      <p className="mt-3 font-semibold text-gray-900">{filtered ? "Nobody here" : "All caught up"}</p>
      <p className="mt-1 text-sm text-gray-500">
        {filtered ? "Nobody waiting matches this filter." : "Nobody is waiting for a reply."}
      </p>
      <button
        type="button"
        onClick={filtered ? onClearFilters : onShowAll}
        className="mt-4 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        {filtered ? "Show everyone waiting" : "See all conversations"}
      </button>
    </div>
  )
}
