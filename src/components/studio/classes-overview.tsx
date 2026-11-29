"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { useRouter } from "next/navigation"
import { CalendarPlus, ChevronDown, ChevronRight, Plus, Search, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/ui/empty-state"
import { CopyEventLinkButton } from "@/components/studio/copy-event-link-button"
import { formatCurrency, cn } from "@/lib/utils"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"
import type { ClassesOverview, ClassesOverviewEventDate, ClassesOverviewRow } from "@/lib/studio-classes-overview"

export type ClassesView = "classes" | "events"

const VIEW_LABELS: Record<ClassesView, string> = {
  classes: "Classes",
  events: "Events & pop-ups",
}

function matchesSearch(row: ClassesOverviewRow, query: string) {
  if (!query) return true
  const haystack = [row.name, row.description || "", ...row.teachers].join(" ").toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word))
}

function teachersLabel(teachers: string[]) {
  if (teachers.length === 0) return "No one scheduled"
  if (teachers.length <= 2) return teachers.join(", ")
  return `${teachers.slice(0, 2).join(", ")} +${teachers.length - 2}`
}

function upcomingLabel(row: ClassesOverviewRow) {
  if (row.upcomingCount === 0) return "None scheduled"
  if (row.kind === "event") return `${row.upcomingCount} date${row.upcomingCount === 1 ? "" : "s"}`
  return `${row.upcomingCount} upcoming`
}

function placesLeftLabel(date: ClassesOverviewEventDate) {
  if (date.isFull) return "Full"
  return `${date.spotsLeft} of ${date.capacity} left`
}

function Chip({ children, tone = "gray", title }: { children: React.ReactNode; tone?: "gray" | "amber" | "emerald" | "violet"; title?: string }) {
  const tones = {
    gray: "bg-gray-100 text-gray-600",
    amber: "bg-amber-100 text-amber-800",
    emerald: "bg-emerald-100 text-emerald-700",
    violet: "bg-violet-100 text-violet-700",
  }
  return (
    <span title={title} className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", tones[tone])}>
      {children}
    </span>
  )
}

function RowChips({ row }: { row: ClassesOverviewRow }) {
  return (
    <>
      {!row.isActive ? (
        <Chip tone="gray" title="Archived: hidden when you add classes to the schedule. Dates already scheduled stay bookable.">
          Archived
        </Chip>
      ) : null}
      {row.event ? (
        row.event.showOnBookingPage ? (
          <Chip tone="violet" title="Listed on your booking page and app, and in your events box">On booking page</Chip>
        ) : (
          <Chip tone="gray" title="Booked through its own link and your website's events box, not listed on your booking page">
            Link only
          </Chip>
        )
      ) : null}
      {row.event?.creditsCanPay ? (
        <Chip tone="emerald" title="A class credit from a pack or membership can pay for a place">Credits can pay</Chip>
      ) : null}
      {row.hiddenFromBooking ? (
        <Chip tone="amber" title="Hidden from your booking page in Booking flow settings">Hidden from booking</Chip>
      ) : null}
    </>
  )
}

type EventDateGroup = { key: string; startTime: string; timeZone: string; dates: ClassesOverviewEventDate[] }

// One group per start time: balance runs the same pop-up at several studios at once.
function groupEventDates(dates: readonly ClassesOverviewEventDate[]): EventDateGroup[] {
  const groups = new Map<string, EventDateGroup>()
  for (const date of dates) {
    const key = `${new Date(date.startTime).toISOString()}|${date.timeZone}`
    const group = groups.get(key) || { key, startTime: String(date.startTime), timeZone: date.timeZone, dates: [] }
    group.dates.push(date)
    groups.set(key, group)
  }
  return Array.from(groups.values())
}

const DATE_GROUPS_SHOWN = 2

function datesLabel(dateCount: number, moreSessions: number) {
  if (dateCount === 0) return "No dates yet"
  return `${dateCount}${moreSessions > 0 ? "+" : ""} upcoming date${dateCount === 1 && moreSessions === 0 ? "" : "s"}`
}

function DateTile({ startTime, timeZone }: { startTime: string; timeZone: string }) {
  return (
    <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-gray-200 bg-white leading-none" aria-hidden>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-violet-800">
        {formatDateInTimeZone(startTime, timeZone, { month: "short" })}
      </span>
      <span className="mt-0.5 text-lg font-bold text-gray-900">{formatDateInTimeZone(startTime, timeZone, { day: "numeric" })}</span>
    </span>
  )
}

function EventDateGroupView({ group }: { group: EventDateGroup }) {
  const placesLeft = group.dates.reduce((sum, date) => sum + (date.isFull ? 0 : date.spotsLeft), 0)
  const places = group.dates.reduce((sum, date) => sum + date.capacity, 0)
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:gap-4">
      <div className="flex items-center gap-3 sm:w-56 sm:shrink-0 sm:items-start">
        <DateTile startTime={group.startTime} timeZone={group.timeZone} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900">
            {formatDateInTimeZone(group.startTime, group.timeZone, { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <p className="text-xs text-gray-500">{formatTimeInTimeZone(group.startTime, group.timeZone)}</p>
          {group.dates.length > 1 ? (
            <p className="text-xs text-gray-500">
              {group.dates.length} studios · {placesLeft} of {places} left
            </p>
          ) : null}
        </div>
      </div>
      <ul className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 min-[1600px]:grid-cols-3">
        {group.dates.map((date) => (
          <li key={date.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2">
            <Link
              href={`/studio/schedule/${encodeURIComponent(date.id)}`}
              className="min-w-0 flex-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
              title="Open this date on the schedule"
            >
              <span className="block truncate text-sm font-medium text-gray-900 hover:underline">{date.locationName}</span>
              <span className="block truncate text-xs text-gray-500">
                {date.teacherName} ·{" "}
                <span className={date.isFull ? "font-medium text-amber-700" : "text-emerald-700"}>{placesLeftLabel(date)}</span>
              </span>
            </Link>
            <CopyEventLinkButton path={date.bookingLinkPath} label="Copy link" copiedLabel="Copied" className="h-8 bg-white px-2.5" />
          </li>
        ))}
      </ul>
    </div>
  )
}

// Events & pop-ups: one calm card per event, its dates grouped by start time, each studio's own
// "Copy booking link". The first two dates show; the rest fold away.
function EventCard({ row, currency }: { row: ClassesOverviewRow; currency: string }) {
  const [showAllDates, setShowAllDates] = useState(false)
  const editHref = `/studio/classes/${encodeURIComponent(row.id)}`
  const addDateHref = `/studio/schedule/new-event?classTypeId=${encodeURIComponent(row.id)}`
  const groups = groupEventDates(row.eventDates)
  const shown = showAllDates ? groups : groups.slice(0, DATE_GROUPS_SHOWN)
  const hiddenGroups = groups.length - shown.length
  const facts = [
    `${formatCurrency(row.price, currency)} a place`,
    `${row.duration} min`,
    `${row.capacity} places`,
    datesLabel(groups.length, row.moreEventDates),
  ]
  return (
    <li
      className={cn(
        "rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5",
        "motion-safe:transition-shadow motion-safe:duration-200 hover:shadow-md",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300",
        !row.isActive && "opacity-75"
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} aria-hidden />
            <Link href={editHref} className="min-w-0 truncate text-base font-semibold text-gray-900 hover:underline">
              {row.name}
            </Link>
            <RowChips row={row} />
          </div>
          <p className="mt-1 text-sm text-gray-500">{facts.join(" · ")}</p>
          {row.description ? <p className="mt-1 line-clamp-1 max-w-3xl text-sm text-gray-400">{row.description}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {row.isActive ? (
            <Link href={addDateHref}>
              <Button variant="outline" size="sm" className="h-9">
                <CalendarPlus className="mr-1.5 h-4 w-4" />
                Add date
              </Button>
            </Link>
          ) : null}
          <Link href={editHref}>
            <Button variant="ghost" size="sm" className="h-9">
              Edit
              <ChevronRight className="ml-0.5 h-4 w-4" />
            </Button>
          </Link>
        </div>
      </div>

      {groups.length === 0 ? (
        row.isActive ? (
          <div className="mt-4 flex flex-col gap-2 rounded-xl border border-dashed border-gray-200 px-4 py-3 text-sm text-gray-500 sm:flex-row sm:items-center sm:justify-between">
            <span>No dates yet. Add one to get its booking link.</span>
            <Link href={addDateHref} className="font-medium text-violet-800 hover:underline">
              Add a date
            </Link>
          </div>
        ) : null
      ) : (
        <div className="mt-4 space-y-4 border-t border-gray-100 pt-4">
          {shown.map((group) => (
            <EventDateGroupView key={group.key} group={group} />
          ))}
          {hiddenGroups > 0 || row.moreEventDates > 0 ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {hiddenGroups > 0 ? (
                <button type="button" onClick={() => setShowAllDates(true)} className="inline-flex items-center gap-1 font-medium text-violet-800 hover:underline">
                  <ChevronDown className="h-4 w-4" />
                  Show {hiddenGroups} more date{hiddenGroups === 1 ? "" : "s"}
                </button>
              ) : null}
              {showAllDates && groups.length > DATE_GROUPS_SHOWN ? (
                <button type="button" onClick={() => setShowAllDates(false)} className="text-gray-500 hover:underline">
                  Show fewer
                </button>
              ) : null}
              {row.moreEventDates > 0 && (showAllDates || hiddenGroups === 0) ? (
                <span className="text-gray-500">
                  More on the{" "}
                  <Link href="/studio/schedule" className="font-medium text-violet-800 hover:underline">schedule</Link>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </li>
  )
}

function ClassRow({ row, currency }: { row: ClassesOverviewRow; currency: string }) {
  const router = useRouter()
  const editHref = `/studio/classes/${encodeURIComponent(row.id)}`
  const priceLabel = formatCurrency(row.price, currency)
  return (
    <li
      className={cn("group cursor-pointer px-3 py-3.5 transition-colors hover:bg-gray-50 sm:px-5", !row.isActive && "opacity-75")}
      onClick={(event) => {
        // The whole row opens the class; buttons and links inside keep their own action.
        if ((event.target as HTMLElement).closest("a,button")) return
        router.push(editHref)
      }}
    >
      <div className="flex items-start gap-3 md:grid md:grid-cols-[minmax(0,2.4fr)_72px_minmax(0,1fr)_64px_minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center md:gap-x-4">
        {/* Name, colour, short description, chips */}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} aria-hidden />
            <Link href={editHref} className={cn("truncate font-medium hover:underline", row.isActive ? "text-gray-900" : "text-gray-500")}>
              {row.name}
            </Link>
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 pl-[18px]">
            <RowChips row={row} />
            {row.description ? <span className="hidden min-w-0 max-w-full truncate text-xs text-gray-500 md:block">{row.description}</span> : null}
          </div>
          {/* Phones: the facts in one line under the name */}
          <p className="mt-1 pl-[18px] text-xs text-gray-500 md:hidden">
            {row.duration} min · {priceLabel}{row.kind === "event" ? " per place" : ""} · {row.capacity} places · {teachersLabel(row.teachers)} · {upcomingLabel(row)}
          </p>
        </div>

        <span className="hidden text-sm text-gray-700 md:block">{row.duration} min</span>
        <span className="hidden text-sm text-gray-700 md:block">
          {priceLabel}
          {row.kind === "event" ? <span className="block text-[11px] text-gray-500">per place</span> : null}
        </span>
        <span className="hidden text-sm text-gray-700 md:block">{row.capacity}</span>
        <span className="hidden truncate text-sm text-gray-700 md:block" title={row.teachers.join(", ")}>{teachersLabel(row.teachers)}</span>
        <span className={cn("hidden text-sm md:block", row.upcomingCount === 0 ? "text-gray-400" : "text-gray-700")}>{upcomingLabel(row)}</span>

        {/* Quick actions */}
        <div className="flex shrink-0 items-center justify-end gap-1 md:w-[120px] md:gap-1.5 lg:w-[190px]">
          {row.isActive ? (
            <Link
              href={`/studio/schedule/${row.kind === "event" ? "new-event" : "new"}?classTypeId=${encodeURIComponent(row.id)}`}
              title={row.kind === "event" ? `Add a date for ${row.name}` : `Add ${row.name} to the schedule`}
              aria-label={row.kind === "event" ? `Add a date for ${row.name}` : `Add ${row.name} to the schedule`}
            >
              <Button variant="outline" size="sm" className="h-8 px-2.5">
                <CalendarPlus className="h-4 w-4" />
                <span className="ml-1.5 hidden lg:inline">{row.kind === "event" ? "Add date" : "Schedule"}</span>
              </Button>
            </Link>
          ) : null}
          <Link href={editHref}>
            <Button variant="ghost" size="sm" className="h-8 px-2.5">
              Edit
              <ChevronRight className="ml-0.5 h-4 w-4" />
            </Button>
          </Link>
        </div>
      </div>
    </li>
  )
}

function ColumnHeadings() {
  return (
    <div className="hidden grid-cols-[minmax(0,2.4fr)_72px_minmax(0,1fr)_64px_minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-x-4 border-b border-gray-100 px-5 py-2.5 text-xs font-medium text-gray-500 md:grid">
      <span>Class</span>
      <span>Length</span>
      <span>Price</span>
      <span>Places</span>
      <span>Who teaches it</span>
      <span>Upcoming</span>
      <span className="w-[120px] lg:w-[190px]" aria-hidden />
    </div>
  )
}

export function ClassesOverviewView({ overview, initialView }: { overview: ClassesOverview; initialView: ClassesView }) {
  const [view, setView] = useState<ClassesView>(initialView)
  const [query, setQuery] = useState("")
  const [showArchived, setShowArchived] = useState(false)

  const counts = useMemo(
    () => ({
      classes: overview.rows.filter((row) => row.kind === "class" && row.isActive).length,
      events: overview.rows.filter((row) => row.kind === "event" && row.isActive).length,
    }),
    [overview.rows]
  )
  const kind = view === "events" ? "event" : "class"
  const inView = overview.rows.filter((row) => row.kind === kind)
  const matching = inView.filter((row) => matchesSearch(row, query.trim()))
  const active = matching.filter((row) => row.isActive)
  const archived = matching.filter((row) => !row.isActive)
  const archivedTotal = inView.filter((row) => !row.isActive).length
  const searching = query.trim().length > 0
  const archivedOpen = showArchived || (searching && active.length === 0 && archived.length > 0)

  function changeView(next: ClassesView) {
    setView(next)
    try {
      const url = new URL(window.location.href)
      if (next === "events") url.searchParams.set("view", "events")
      else url.searchParams.delete("view")
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`)
    } catch {
      // The address bar is only a convenience.
    }
  }

  const addClassButton = (
    <Link href="/studio/classes/new" className="w-full sm:w-auto">
      <Button variant={view === "classes" ? "default" : "outline"} className={cn("w-full sm:w-auto", view === "classes" && "bg-violet-600 hover:bg-violet-700")}>
        <Plus className="mr-2 h-4 w-4" />
        Add class
      </Button>
    </Link>
  )
  const addEventButton = (
    <Link href="/studio/classes/new?kind=event" className="w-full sm:w-auto">
      <Button variant={view === "events" ? "default" : "outline"} className={cn("w-full px-3 sm:w-auto sm:px-4", view === "events" && "bg-violet-600 hover:bg-violet-700")}>
        <Sparkles className="mr-2 h-4 w-4 shrink-0" />
        Add event or pop-up
      </Button>
    </Link>
  )

  const searchBox = (
    <div className="relative w-full sm:w-72">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={view === "events" ? "Search events" : "Search classes"}
        aria-label={view === "events" ? "Search events and pop-ups" : "Search classes"}
        className="h-10 bg-white pl-9 pr-9"
      />
      {query ? (
        <button
          type="button"
          onClick={() => setQuery("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700"
          aria-label="Clear search"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  )

  const nothingActive = (
    <p className="px-4 py-10 text-center text-sm text-gray-500">
      {searching ? `Nothing matches "${query.trim()}".` : view === "events" ? "No active events." : "No active classes."}
    </p>
  )

  const archivedToggle =
    archivedTotal > 0 && (archived.length > 0 || !searching) ? (
      <button
        type="button"
        onClick={() => setShowArchived((open) => !open)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-gray-600 hover:bg-gray-50 sm:px-5"
        aria-expanded={archivedOpen}
      >
        <ChevronDown className={cn("h-4 w-4 transition-transform", !archivedOpen && "-rotate-90")} />
        Archived ({searching ? archived.length : archivedTotal})
      </button>
    ) : null

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Classes</h1>
          <p className="mt-1 text-gray-500">What you run, what it costs and who teaches it.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <SettingsShortcuts links={[{ href: "/studio/classes/booking-rules", label: "Booking rules" }]} className="[&_a]:h-10" />
          <div className="grid grid-cols-2 gap-2 sm:flex">
            {view === "events" ? (
              <>
                {addClassButton}
                {addEventButton}
              </>
            ) : (
              <>
                {addEventButton}
                {addClassButton}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Toolbar: same place and size on both tabs */}
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Classes or events" className="inline-flex w-full rounded-xl bg-gray-200/70 p-1 sm:w-auto">
          {(["classes", "events"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={view === option}
              onClick={() => changeView(option)}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors sm:flex-none sm:px-4",
                view === option ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
              )}
            >
              {VIEW_LABELS[option]}
              <span className={cn("rounded-full px-1.5 text-xs tabular-nums", view === option ? "bg-gray-900 text-white" : "bg-gray-300/70 text-gray-700")}>
                {counts[option]}
              </span>
            </button>
          ))}
        </div>
        {searchBox}
      </div>

      {inView.length === 0 ? (
        <EmptyState
          variant="card"
          icon={view === "events" ? <Sparkles className="h-6 w-6" /> : <Plus className="h-6 w-6" />}
          title={view === "events" ? "No events or pop-ups yet" : "No classes yet"}
          description={
            view === "events"
              ? "Retreats, workshops and one-off pop-ups, sold at their own price. Each date gets a link to share."
              : "Add your first class to start building your schedule."
          }
          action={view === "events" ? addEventButton : addClassButton}
        />
      ) : view === "events" ? (
        <div className="space-y-4">
          <p className="text-sm text-gray-500">Each date has its own booking link to share on Instagram or by email.</p>
          {active.length > 0 ? (
            <ul className="space-y-4">
              {active.map((row) => (
                <EventCard key={row.id} row={row} currency={overview.currency} />
              ))}
            </ul>
          ) : (
            <div className="rounded-2xl border border-gray-200 bg-white">{nothingActive}</div>
          )}
          {archivedToggle ? (
            <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
              {archivedToggle}
              {archivedOpen ? (
                <ul className="space-y-3 border-t border-gray-100 p-3">
                  {archived.map((row) => (
                    <EventCard key={row.id} row={row} currency={overview.currency} />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <ColumnHeadings />
          {active.length > 0 ? (
            <ul className="divide-y divide-gray-100">
              {active.map((row) => (
                <ClassRow key={row.id} row={row} currency={overview.currency} />
              ))}
            </ul>
          ) : (
            nothingActive
          )}
          {archivedToggle ? (
            <div className="border-t border-gray-100">
              {archivedToggle}
              {archivedOpen ? (
                <ul className="divide-y divide-gray-100 border-t border-gray-100">
                  {archived.map((row) => (
                    <ClassRow key={row.id} row={row} currency={overview.currency} />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
