"use client"

// One class on the studio schedule (week, day and list views): time, class, instructor,
// location, how full it is, the waiting list and, when the studio shows them, who is booked
// as small initials with the full list on hover or tap.

import { useEffect, useRef, useState, type ReactNode } from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"
import { AlertTriangle, CheckSquare, Copy, Square } from "lucide-react"
import { formatTimeInTimeZone, resolveClassSessionTimeZone } from "@/lib/timezone"

export type ScheduleCardBooking = {
  id: string
  status: string
  attendeeName?: string | null
  client: { id: string; firstName: string; lastName: string }
}

export type ScheduleCardClass = {
  id: string
  startTime: string
  endTime: string
  timezone?: string | null
  capacity: number
  classType: { id: string; name: string }
  teacher: { id: string; user: { firstName: string; lastName: string } }
  location: { name: string; timezone?: string | null }
  bookings?: ScheduleCardBooking[]
  _count: { bookings: number }
  waitlistCount?: number
  isEvent?: boolean
  healthAlertCount?: number
  noteAlertCount?: number
}

export type BookedPerson = { key: string; name: string; initials: string; status: string }

/** What the initials and their list need: also fits the instructor schedule's classes. */
export type BookedFacesClass = {
  id: string
  capacity: number
  classType: { name: string }
  bookings?: ScheduleCardBooking[]
  _count: { bookings: number }
  waitlistCount?: number
}

export function getClassTimeZone(cls: Pick<ScheduleCardClass, "timezone" | "location">) {
  return resolveClassSessionTimeZone({
    classSessionTimeZone: cls.timezone,
    locationTimeZone: cls.location?.timezone,
  })
}

/** "7:00 – 7:50 AM", or "11:30 AM – 12:20 PM" when the class runs past noon. */
export function formatCompactTimeRange(
  cls: Pick<ScheduleCardClass, "startTime" | "endTime" | "timezone" | "location">,
  tight = false
) {
  const timeZone = getClassTimeZone(cls)
  const start = formatTimeInTimeZone(cls.startTime, timeZone)
  const end = formatTimeInTimeZone(cls.endTime, timeZone)
  const dash = tight ? "–" : " – "
  const startParts = start.split(" ")
  const endParts = end.split(" ")
  if (startParts.length === 2 && endParts.length === 2 && startParts[1] === endParts[1]) {
    return `${startParts[0]}${dash}${end}`
  }
  return `${start}${dash}${end}`
}

export function getBookedPeople(cls: Pick<ScheduleCardClass, "id" | "bookings">): BookedPerson[] {
  return (cls.bookings || []).map((booking, index) => {
    const attendee = booking.attendeeName?.trim()
    const accountName = `${booking.client.firstName} ${booking.client.lastName}`.trim()
    const name = attendee || accountName || "Guest"
    const words = name.split(/\s+/).filter(Boolean)
    const initials =
      words.length >= 2 ? `${words[0][0]}${words[words.length - 1][0]}` : (words[0] || "?").slice(0, 2)
    return { key: `${cls.id}-${booking.id}-${index}`, name, initials: initials.toUpperCase(), status: booking.status }
  })
}

export function getFillRate(cls: Pick<ScheduleCardClass, "capacity" | "_count">) {
  if (cls.capacity <= 0) return 0
  return Math.min(100, Math.round((cls._count.bookings / cls.capacity) * 100))
}

/** Same three bands the schedule has always used: busy, filling, quiet. */
export function fillTone(fillRate: number) {
  if (fillRate >= 85) return { bar: "bg-emerald-500", accent: "border-l-emerald-500", text: "text-emerald-700" }
  if (fillRate >= 40) return { bar: "bg-amber-400", accent: "border-l-amber-400", text: "text-amber-700" }
  return { bar: "bg-rose-400", accent: "border-l-rose-300", text: "text-gray-700" }
}

const STATUS_NOTE: Record<string, string> = {
  PENDING: "Payment pending",
  COMPLETED: "Checked in",
  NO_SHOW: "No show",
}

/** "9/12 booked" with a thin bar, and how many are waiting. */
export function ScheduleFillLine({ cls, size = "sm" }: { cls: ScheduleCardClass; size?: "sm" | "md" }) {
  const fillRate = getFillRate(cls)
  const tone = fillTone(fillRate)
  const full = cls.capacity > 0 && cls._count.bookings >= cls.capacity
  const waiting = cls.waitlistCount || 0
  const textSize = size === "md" ? "text-xs" : "text-[11px]"

  return (
    <div className="min-w-0">
      <div className={`flex items-center justify-between gap-2 ${textSize}`}>
        <span className={`font-medium tabular-nums ${full ? "text-emerald-700" : "text-gray-700"}`}>
          {cls._count.bookings}/{cls.capacity} {full ? "full" : "booked"}
        </span>
        {waiting > 0 ? (
          <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-px font-medium text-amber-700">
            {waiting} waiting
          </span>
        ) : null}
      </div>
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(fillRate, cls._count.bookings > 0 ? 6 : 0)}%` }} />
      </div>
    </div>
  )
}

/**
 * Small initials of who's booked, "+3" for the rest. Pointing at them (or tapping on a phone)
 * opens the full list; the click never opens the class page underneath.
 */
export function BookedFaces({
  cls,
  max = 4,
  size = "sm",
}: {
  cls: BookedFacesClass
  max?: number
  size?: "sm" | "md"
}) {
  const people = getBookedPeople(cls)
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
  }, [])

  if (people.length === 0) {
    return <p className={`${size === "md" ? "text-xs" : "text-[11px]"} text-gray-400`}>No one booked yet</p>
  }

  const shown = people.slice(0, max)
  const extra = people.length - shown.length
  const faceSize = size === "md" ? "h-[26px] w-[26px] text-[10px]" : "h-[22px] w-[22px] text-[9px]"

  const keepOpen = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
  }
  const closeSoon = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), 150)
  }
  const stop = (event: React.SyntheticEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={`Who's booked: ${people.length} ${people.length === 1 ? "person" : "people"}`}
          className="flex max-w-full items-center rounded-full py-0.5 pr-1 text-left outline-none transition hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-violet-400"
          onClick={(event) => {
            stop(event)
            setOpen((current) => !current)
          }}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") keepOpen()
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") closeSoon()
          }}
        >
          <span className="flex -space-x-1">
            {shown.map((person) => (
              <span
                key={person.key}
                className={`inline-flex shrink-0 items-center justify-center rounded-full bg-violet-100 font-semibold leading-none text-violet-700 ring-[1.5px] ring-white ${faceSize}`}
              >
                {person.initials}
              </span>
            ))}
          </span>
          {extra > 0 ? (
            <span className={`ml-1 shrink-0 font-medium text-gray-500 ${size === "md" ? "text-xs" : "text-[11px]"}`}>+{extra}</span>
          ) : null}
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onPointerEnter={keepOpen}
          onPointerLeave={closeSoon}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onClick={(event) => event.stopPropagation()}
          className="z-50 w-60 rounded-xl border border-gray-200 bg-white p-3 text-sm shadow-lg outline-none"
        >
          <p className="text-xs font-semibold text-gray-900">
            {cls.classType.name} · {cls._count.bookings}/{cls.capacity} booked
          </p>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto">
            {people.map((person) => (
              <li key={person.key} className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-100 text-[9px] font-semibold text-gray-700">
                  {person.initials}
                </span>
                <span className="min-w-0 flex-1 truncate text-gray-800">{person.name}</span>
                {STATUS_NOTE[person.status] ? (
                  <span className="shrink-0 text-[11px] text-gray-500">{STATUS_NOTE[person.status]}</span>
                ) : null}
              </li>
            ))}
          </ul>
          {(cls.waitlistCount || 0) > 0 ? (
            <p className="mt-2 border-t border-gray-100 pt-2 text-xs text-amber-700">
              {cls.waitlistCount} on the waiting list
            </p>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

function AlertFlags({ cls }: { cls: ScheduleCardClass }) {
  const health = cls.healthAlertCount || 0
  const notes = cls.noteAlertCount || 0
  if (health === 0 && notes === 0) return null
  const parts = [
    health > 0 ? `${health} with a health note` : null,
    notes > 0 ? `${notes} with a class note` : null,
  ].filter(Boolean)
  return (
    <span
      title={parts.join(", ")}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-semibold ${
        health > 0 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
      }`}
    >
      <AlertTriangle className="h-2.5 w-2.5" />
      {health + notes}
    </span>
  )
}

export type ScheduleClassCardProps = {
  cls: ScheduleCardClass
  showBookedNames: boolean
  /** Location line on the card: only useful when several locations are on screen together. */
  showLocation?: boolean
  locationDotClass?: string
  /** "compact" fits the 7-day week; "roomy" is the day view and phone list. */
  density?: "compact" | "roomy"
  selectMode?: boolean
  selected?: boolean
  copied?: boolean
  onCopy?: (event: React.MouseEvent) => void
  /** Extra controls in the top-right corner (for example a menu). */
  corner?: ReactNode
  /** An instructor's own schedule: the second line names the location instead of the instructor. */
  locationInsteadOfInstructor?: boolean
}

export function ScheduleClassCard({
  cls,
  showBookedNames,
  showLocation = false,
  locationDotClass = "bg-gray-300",
  density = "compact",
  selectMode = false,
  selected = false,
  copied = false,
  onCopy,
  corner,
  locationInsteadOfInstructor = false,
}: ScheduleClassCardProps) {
  const roomy = density === "roomy"
  const fillRate = getFillRate(cls)
  const tone = fillTone(fillRate)
  const full = cls.capacity > 0 && cls._count.bookings >= cls.capacity
  const waiting = cls.waitlistCount || 0
  const showFaces = showBookedNames && cls._count.bookings > 0
  // Classes that have finished are drawn a little lighter.
  const [shownAt] = useState(() => Date.now())
  const isPast = new Date(cls.endTime).getTime() < shownAt
  const teacherName = roomy
    ? `${cls.teacher.user.firstName} ${cls.teacher.user.lastName}`.trim()
    : `${cls.teacher.user.firstName} ${cls.teacher.user.lastName ? `${cls.teacher.user.lastName[0]}.` : ""}`.trim()
  const small = roomy ? "text-xs" : "text-[11px]"

  const stateClass = selectMode
    ? selected
      ? "bg-violet-50 ring-2 ring-violet-500"
      : "bg-white hover:bg-gray-50"
    : copied
      ? "bg-violet-50 ring-2 ring-violet-400"
      : "bg-white hover:border-gray-300 hover:shadow-md"

  return (
    <div
      className={`group relative rounded-lg border border-gray-200 border-l-[3px] ${cls.isEvent ? "border-l-violet-500" : tone.accent} shadow-sm transition ${stateClass} ${
        roomy ? "p-3" : "px-2.5 py-2"
      } ${isPast && !selectMode ? "opacity-75" : ""}`}
    >
      {/* Time, with the flags that matter on the right */}
      <div className="flex items-center justify-between gap-1">
        <p className={`min-w-0 truncate font-medium tabular-nums text-gray-500 ${small}`}>{formatCompactTimeRange(cls, !roomy)}</p>
        <div className="flex shrink-0 items-center gap-1">
          {cls.isEvent ? (
            <span className="rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-semibold text-violet-700">Event</span>
          ) : null}
          <AlertFlags cls={cls} />
          {selectMode ? (
            selected ? (
              <CheckSquare className="h-4 w-4 text-violet-600" />
            ) : (
              <Square className="h-4 w-4 text-gray-300" />
            )
          ) : roomy && onCopy ? (
            <button
              type="button"
              onClick={onCopy}
              title="Copy this class so you can paste it onto another day"
              aria-label={`Copy ${cls.classType.name}`}
              className="rounded-md p-0.5 text-gray-400 transition hover:bg-violet-100 hover:text-violet-700"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {corner}
        </div>
      </div>
      {/* In the narrow week columns the copy button floats over the corner while pointing at the card */}
      {!selectMode && !roomy && onCopy ? (
        <button
          type="button"
          onClick={onCopy}
          title="Copy this class so you can paste it onto another day"
          aria-label={`Copy ${cls.classType.name}`}
          className={`absolute right-1 top-1 rounded-md bg-white/95 p-1 text-gray-400 shadow-sm ring-1 ring-gray-200 transition hover:bg-violet-100 hover:text-violet-700 focus:opacity-100 ${
            copied ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      ) : null}

      <p
        className={`mt-0.5 font-semibold leading-snug text-gray-900 ${roomy ? "text-sm" : "line-clamp-2 text-[13px]"}`}
        title={cls.classType.name}
      >
        {cls.classType.name}
      </p>

      {/* Instructor, and where when several locations are on screen (the dot matches the location tabs) */}
      {locationInsteadOfInstructor ? (
        <p className={`mt-0.5 flex min-w-0 items-center gap-1 text-gray-500 ${small}`} title={cls.location.name}>
          {showLocation ? <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${locationDotClass}`} aria-hidden="true" /> : null}
          <span className="truncate">{cls.location.name}</span>
        </p>
      ) : (
      <p className={`mt-0.5 flex min-w-0 items-center gap-1 text-gray-500 ${small}`} title={showLocation ? `${teacherName} · ${cls.location.name}` : teacherName}>
        {showLocation ? <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${locationDotClass}`} aria-hidden="true" /> : null}
        <span className="truncate">{teacherName}</span>
        {showLocation && roomy ? (
          <>
            <span className="shrink-0 text-gray-300">·</span>
            <span className="truncate">{cls.location.name}</span>
          </>
        ) : null}
      </p>
      )}

      {/* Who's booked (initials) and how full */}
      <div className={`flex min-h-[24px] items-center justify-between gap-2 ${roomy ? "mt-2" : "mt-1.5"}`}>
        {showFaces ? (
          <BookedFaces cls={cls} max={roomy ? 8 : 3} size={roomy ? "md" : "sm"} />
        ) : (
          <span className={`${small} text-gray-500`}>{cls._count.bookings === 0 ? "No one booked yet" : full ? "Full" : "Booked"}</span>
        )}
        <span className={`shrink-0 font-semibold tabular-nums ${full ? "text-emerald-700" : "text-gray-800"} ${small}`}>
          {cls._count.bookings}/{cls.capacity}
        </span>
      </div>
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(fillRate, cls._count.bookings > 0 ? 6 : 0)}%` }} />
      </div>
      {waiting > 0 ? (
        <p className={`mt-1.5 font-medium text-amber-700 ${small}`}>{waiting} waiting</p>
      ) : null}
    </div>
  )
}

export type TimelineCardSize = "full" | "short" | "slim"

/**
 * A class on the day view's timeline. Its height follows the class length, so it shows as
 * much as fits: the class, time and instructor always; who's booked and how full when there is room.
 */
export function TimelineClassCard({
  cls,
  size,
  wide = false,
  showBookedNames,
  showLocation = false,
  locationDotClass = "bg-gray-300",
  selectMode = false,
  selected = false,
  copied = false,
  onCopy,
  showStudioName = false,
}: {
  /** Several studios in one column (the week timetable): the second line names the studio. */
  showStudioName?: boolean
  cls: ScheduleCardClass
  size: TimelineCardSize
  /** One location on screen, so the card has the whole width. */
  wide?: boolean
  showBookedNames: boolean
  showLocation?: boolean
  locationDotClass?: string
  selectMode?: boolean
  selected?: boolean
  copied?: boolean
  onCopy?: (event: React.MouseEvent) => void
}) {
  const fillRate = getFillRate(cls)
  const tone = fillTone(fillRate)
  const full = cls.capacity > 0 && cls._count.bookings >= cls.capacity
  const waiting = cls.waitlistCount || 0
  const showFaces = showBookedNames && cls._count.bookings > 0 && size === "full"
  const [shownAt] = useState(() => Date.now())
  const isPast = new Date(cls.endTime).getTime() < shownAt
  const teacherName = wide
    ? `${cls.teacher.user.firstName} ${cls.teacher.user.lastName}`.trim()
    : `${cls.teacher.user.firstName} ${cls.teacher.user.lastName ? `${cls.teacher.user.lastName[0]}.` : ""}`.trim()

  const stateClass = selectMode
    ? selected
      ? "bg-violet-50 ring-2 ring-violet-500"
      : "bg-white hover:bg-gray-50"
    : copied
      ? "bg-violet-50 ring-2 ring-violet-400"
      : "bg-white hover:z-10 hover:border-gray-300 hover:shadow-md"

  const count = (
    <span className={`shrink-0 text-[11px] font-semibold tabular-nums ${full ? "text-emerald-700" : "text-gray-800"}`}>
      {cls._count.bookings}/{cls.capacity}
    </span>
  )

  const fillStrip = (
    <div className="absolute inset-x-0 bottom-0 h-[3px] bg-gray-100" aria-hidden="true">
      <div className={`h-full ${tone.bar}`} style={{ width: `${Math.max(fillRate, cls._count.bookings > 0 ? 6 : 0)}%` }} />
    </div>
  )
  const copyButton =
    !selectMode && onCopy ? (
      <button
        type="button"
        onClick={onCopy}
        title="Copy this class so you can paste it onto another day"
        aria-label={`Copy ${cls.classType.name}`}
        className={`absolute right-1 top-1 rounded-md bg-white/95 p-1 text-gray-400 shadow-sm ring-1 ring-gray-200 transition hover:bg-violet-100 hover:text-violet-700 focus:opacity-100 ${
          copied ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
    ) : null
  const frame = `group relative h-full overflow-hidden rounded-lg border border-gray-200 border-l-[3px] ${cls.isEvent ? "border-l-violet-500" : tone.accent} shadow-sm transition motion-reduce:transition-none ${stateClass} ${
    isPast && !selectMode ? "opacity-75" : ""
  }`

  // One location on a wide screen: the class, who's booked and how full sit in one row.
  if (wide && size !== "slim") {
    return (
      <div className={`${frame} flex items-start gap-4 px-3 pb-2 pt-2`}>
        <div className="w-56 min-w-0 shrink-0">
          <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold leading-tight text-gray-900" title={cls.classType.name}>
            <span className="truncate">{cls.classType.name}</span>
            {cls.isEvent ? (
              <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-semibold leading-tight text-violet-700">Event</span>
            ) : null}
          </p>
          <p className="mt-0.5 truncate text-xs text-gray-500">
            <span className="tabular-nums">{formatCompactTimeRange(cls, true)}</span> · {teacherName}
          </p>
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          {showBookedNames && cls._count.bookings > 0 ? (
            <BookedFaces cls={cls} max={12} size="md" />
          ) : (
            <span className="text-xs text-gray-500">{cls._count.bookings === 0 ? "No one booked yet" : full ? "Full" : "Booked"}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 pr-7 pt-1">
          {waiting > 0 ? (
            <span className="rounded-full bg-amber-50 px-1.5 py-px text-[11px] font-medium text-amber-700">{waiting} waiting</span>
          ) : null}
          <AlertFlags cls={cls} />
          <span className={`text-xs font-semibold tabular-nums ${full ? "text-emerald-700" : "text-gray-800"}`}>
            {cls._count.bookings}/{cls.capacity}
          </span>
          {selectMode ? (
            selected ? <CheckSquare className="h-4 w-4 text-violet-600" /> : <Square className="h-4 w-4 text-gray-300" />
          ) : null}
        </div>
        {fillStrip}
        {copyButton}
      </div>
    )
  }

  return (
    <div className={`${frame} flex flex-col px-2 pb-2 pt-1.5`}>
      <div className="flex items-start justify-between gap-1">
        <p className="min-w-0 truncate text-[13px] font-semibold leading-tight text-gray-900" title={cls.classType.name}>
          {cls.classType.name}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {cls.isEvent ? (
            <span className="rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-semibold leading-tight text-violet-700">Event</span>
          ) : null}
          {size === "slim" ? <AlertFlags cls={cls} /> : null}
          {selectMode ? (
            selected ? <CheckSquare className="h-4 w-4 text-violet-600" /> : <Square className="h-4 w-4 text-gray-300" />
          ) : null}
          {size === "slim" ? count : null}
        </div>
      </div>

      <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-gray-500" title={`${teacherName} · ${cls.location.name}`}>
        <span className="shrink-0 tabular-nums">{formatCompactTimeRange(cls, true)}</span>
        <span className="shrink-0 text-gray-300">·</span>
        {showLocation || showStudioName ? <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${locationDotClass}`} aria-hidden="true" /> : null}
        <span className="truncate">{showStudioName ? cls.location.name : teacherName}</span>
      </p>

      {size !== "slim" ? (
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          {showFaces ? (
            <BookedFaces cls={cls} max={wide ? 10 : 2} />
          ) : (
            <span className="truncate text-[11px] text-gray-500">{cls._count.bookings === 0 ? "No one booked yet" : full ? "Full" : "Booked"}</span>
          )}
          <span className="flex shrink-0 items-center gap-1.5">
            {waiting > 0 ? (
              <span className="rounded-full bg-amber-50 px-1.5 py-px text-[10px] font-medium text-amber-700">{waiting} waiting</span>
            ) : null}
            <AlertFlags cls={cls} />
            {count}
          </span>
        </div>
      ) : null}

      {/* How full, as a thin strip along the bottom edge */}
      {fillStrip}
      {copyButton}
    </div>
  )
}
