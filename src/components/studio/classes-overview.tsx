"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { useRouter } from "next/navigation"
import { CalendarPlus, ChevronDown, ChevronRight, ExternalLink, Plus, Search, Sparkles, X } from "lucide-react"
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

function EventDates({ row }: { row: ClassesOverviewRow }) {
  if (!row.isActive && row.eventDates.length === 0) return null
  return (
    <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50/80 sm:ml-5">
      {row.eventDates.length === 0 ? (
        <div className="flex flex-col gap-2 px-3 py-2.5 text-sm text-gray-500 sm:flex-row sm:items-center sm:justify-between">
          <span>No dates on the schedule yet. Add one to get its booking link.</span>
          {row.isActive ? (
            <Link href={`/studio/schedule/new-event?classTypeId=${encodeURIComponent(row.id)}`} className="text-sm font-medium text-violet-700 hover:underline">
              Add a date
            </Link>
          ) : null}
        </div>
      ) : (
        <ul className="divide-y divide-gray-100">
          {row.eventDates.map((date) => (
            <li key={date.id} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-gray-900">
                  {formatDateInTimeZone(date.startTime, date.timeZone, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
                  <span className="text-gray-500"> · {formatTimeInTimeZone(date.startTime, date.timeZone)}</span>
                </p>
                <p className="text-xs text-gray-500 sm:truncate">
                  {date.locationName} · {date.teacherName} · {formatCurrency(date.price, date.currency)} per place ·{" "}
                  <span className={date.isFull ? "font-medium text-amber-700" : "text-emerald-700"}>{placesLeftLabel(date)}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <CopyEventLinkButton path={date.bookingLinkPath} className="bg-white" />
                <Link
                  href={`/studio/schedule/${encodeURIComponent(date.id)}`}
                  className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm text-gray-600 hover:bg-white hover:text-gray-900"
                  title="Open this date on the schedule"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span className="sr-only sm:not-sr-only">Open</span>
                </Link>
              </div>
            </li>
          ))}
          {row.moreEventDates > 0 ? (
            <li className="px-3 py-2 text-xs text-gray-500">
              +{row.moreEventDates} more date{row.moreEventDates === 1 ? "" : "s"} on the{" "}
              <Link href="/studio/schedule" className="font-medium text-violet-700 hover:underline">schedule</Link>
            </li>
          ) : null}
        </ul>
      )}
    </div>
  )
}

function ClassRow({ row, currency }: { row: ClassesOverviewRow; currency: string }) {
  const router = useRouter()
  const editHref = `/studio/classes/${encodeURIComponent(row.id)}`
  const priceLabel = formatCurrency(row.price, currency)
  return (
    <li
      className={cn("group cursor-pointer px-3 py-3 transition-colors hover:bg-violet-50/40 sm:px-4", !row.isActive && "bg-gray-50/60")}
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
      {row.kind === "event" ? <EventDates row={row} /> : null}
    </li>
  )
}

function ColumnHeadings({ view }: { view: ClassesView }) {
  return (
    <div className="hidden grid-cols-[minmax(0,2.4fr)_72px_minmax(0,1fr)_64px_minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-x-4 border-b border-gray-100 bg-gray-50/70 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 md:grid">
      <span>{view === "events" ? "Event" : "Class"}</span>
      <span>Length</span>
      <span>Price</span>
      <span>Places</span>
      <span>Who teaches it</span>
      <span>{view === "events" ? "Dates" : "Upcoming"}</span>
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
      <Button variant={view === "events" ? "default" : "outline"} className={cn("w-full sm:w-auto", view === "events" && "bg-violet-600 hover:bg-violet-700")}>
        <Sparkles className="mr-2 h-4 w-4" />
        Add event or pop-up
      </Button>
    </Link>
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Classes</h1>
          <p className="mt-1 text-gray-500">Your classes, events and pop-ups: what they cost, how long they run and who teaches them.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <SettingsShortcuts links={[{ href: "/studio/classes/booking-rules", label: "Booking rules" }]} className="[&_a]:h-10" />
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

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Classes or events" className="inline-flex w-full rounded-xl border border-gray-200 bg-white p-1 sm:w-auto">
          {(["classes", "events"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={view === option}
              onClick={() => changeView(option)}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors sm:flex-none sm:px-4",
                view === option ? "bg-violet-600 text-white shadow-sm" : "text-gray-600 hover:bg-gray-100"
              )}
            >
              {VIEW_LABELS[option]}
              <span className={cn("rounded-full px-1.5 text-xs", view === option ? "bg-white text-gray-900" : "bg-gray-100 text-gray-600")}>
                {counts[option]}
              </span>
            </button>
          ))}
        </div>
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
      </div>

      {view === "events" && inView.length > 0 ? (
        <p className="mb-3 text-sm text-gray-500">
          Each date has its own booking link. It opens that date&apos;s checkout straight away, ready to share on Instagram or by email.
        </p>
      ) : null}

      {inView.length === 0 ? (
        <EmptyState
          variant="card"
          icon={view === "events" ? <Sparkles className="h-6 w-6" /> : <Plus className="h-6 w-6" />}
          title={view === "events" ? "No events or pop-ups yet" : "No classes yet"}
          description={
            view === "events"
              ? "Retreats, workshops and one-off pop-ups. They're booked at their own price, and each date gets a link you can share."
              : "Add your first class to start building your schedule."
          }
          action={view === "events" ? addEventButton : addClassButton}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <ColumnHeadings view={view} />
          {active.length > 0 ? (
            <ul className="divide-y divide-gray-100">
              {active.map((row) => (
                <ClassRow key={row.id} row={row} currency={overview.currency} />
              ))}
            </ul>
          ) : (
            <p className="px-4 py-8 text-center text-sm text-gray-500">
              {searching ? `Nothing matches "${query.trim()}".` : view === "events" ? "No active events." : "No active classes."}
            </p>
          )}
          {archivedTotal > 0 && (archived.length > 0 || !searching) ? (
            <div className="border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowArchived((open) => !open)}
                className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-medium text-gray-600 hover:bg-gray-50"
                aria-expanded={archivedOpen}
              >
                <ChevronDown className={cn("h-4 w-4 transition-transform", !archivedOpen && "-rotate-90")} />
                Archived ({searching ? archived.length : archivedTotal})
              </button>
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
