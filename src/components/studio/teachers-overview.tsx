"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, Plus, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { DASH_CARD_CLASS, DASH_ENTER_CLASS } from "@/components/ui/dash-card"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { ListChip, ListFoldToggle, ListPageHeader, ListSearchBox, matchesWords, shortNamesLabel } from "@/components/studio/studio-list"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"
import { cn } from "@/lib/utils"
import type { TeachersOverviewRow } from "@/lib/studio-teachers-overview"

// Teachers, laid out like the Classes and Locations pages: one list with search, each row showing
// what they teach, where, their next 7 days and their next class. Inactive teachers fold away.

const COLUMNS =
  "md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_88px_auto] lg:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_88px_minmax(0,1.5fr)_auto]"

function nextWeekLabel(count: number) {
  if (count === 0) return "None"
  return `${count} class${count === 1 ? "" : "es"}`
}

// Their most-taught class, then how many others ("Reformer Classic +2"), so the column is never cut mid-word.
function mainClassLabel(names: readonly string[]) {
  return `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`
}

function nextClassWhen(next: NonNullable<TeachersOverviewRow["nextClass"]>) {
  return `${formatDateInTimeZone(next.startTime, next.timeZone, { weekday: "short", day: "numeric", month: "short" })}, ${formatTimeInTimeZone(next.startTime, next.timeZone)}`
}

export function TeacherInitials({ initials, className }: { initials: string; className?: string }) {
  return (
    <span
      className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-studio-tint text-sm font-semibold text-studio-deep", className)}
      aria-hidden
    >
      {initials}
    </span>
  )
}

function TeacherRow({ row }: { row: TeachersOverviewRow }) {
  const router = useRouter()
  const href = `/studio/teachers/${encodeURIComponent(row.id)}`
  return (
    <li
      className={cn("group cursor-pointer px-3 py-3.5 transition-colors hover:bg-gray-50 sm:px-5", !row.isActive && "opacity-75")}
      onClick={(event) => {
        // The whole row opens the teacher; links inside keep their own action.
        if ((event.target as HTMLElement).closest("a,button")) return
        router.push(href)
      }}
    >
      <div className={cn("flex items-center gap-3 md:grid md:gap-x-4", COLUMNS)}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <TeacherInitials initials={row.initials} />
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={href} className={cn("truncate font-medium hover:underline", row.isActive ? "text-gray-900" : "text-gray-500")}>
                {row.name}
              </Link>
              {!row.isActive ? <ListChip>Inactive</ListChip> : null}
            </div>
            <p className="truncate text-xs text-gray-500">{row.email}</p>
            {/* Phones: the facts in one line under the name */}
            <p className="mt-0.5 text-xs text-gray-500 md:hidden">
              {nextWeekLabel(row.nextWeekCount)} in the next 7 days
              {row.locations.length > 0 ? ` · ${shortNamesLabel(row.locations, "")}` : ""}
            </p>
          </div>
        </div>

        <span className="hidden truncate text-sm text-gray-700 md:block" title={row.classTypes.join(", ")}>
          {row.classTypes.length > 0 ? mainClassLabel(row.classTypes) : <span className="text-gray-400">Nothing scheduled</span>}
        </span>
        <span className="hidden truncate text-sm text-gray-700 md:block" title={row.locations.join(", ")}>
          {row.locations.length > 0 ? shortNamesLabel(row.locations, "") : <span className="text-gray-400">None</span>}
        </span>
        <span className={cn("hidden text-sm md:block", row.nextWeekCount === 0 ? "text-gray-400" : "text-gray-700")}>
          {nextWeekLabel(row.nextWeekCount)}
        </span>
        <span className="hidden min-w-0 text-sm lg:block">
          {row.nextClass ? (
            <>
              <span className="block truncate text-gray-700">{nextClassWhen(row.nextClass)}</span>
              <span className="block truncate text-xs text-gray-500">
                {row.nextClass.className} · {row.nextClass.locationName}
              </span>
            </>
          ) : (
            <span className="text-gray-400">Nothing booked in</span>
          )}
        </span>

        <div className="flex shrink-0 items-center justify-end">
          <Link href={href}>
            <Button variant="ghost" size="sm" className="h-8 px-2.5">
              <span className="hidden sm:inline">Open</span>
              <ChevronRight className="h-4 w-4 sm:ml-0.5" />
              <span className="sr-only sm:hidden">Open {row.name}</span>
            </Button>
          </Link>
        </div>
      </div>
    </li>
  )
}

function ColumnHeadings() {
  return (
    <div className={cn("hidden gap-x-4 border-b border-gray-100 px-5 py-2.5 text-xs font-medium text-gray-500 md:grid", COLUMNS)}>
      <span>Teacher</span>
      <span>Teaches</span>
      <span>Where</span>
      <span>Next 7 days</span>
      <span className="hidden lg:block">Next class</span>
      <span className="w-[72px]" aria-hidden />
    </div>
  )
}

export function TeachersOverviewView({ rows }: { rows: TeachersOverviewRow[] }) {
  const [query, setQuery] = useState("")
  const [showInactive, setShowInactive] = useState(false)

  const matching = rows.filter((row) => matchesWords([row.name, row.email, ...row.specialties, ...row.classTypes, ...row.locations], query))
  const active = matching.filter((row) => row.isActive)
  const inactive = matching.filter((row) => !row.isActive)
  const inactiveTotal = rows.filter((row) => !row.isActive).length
  const searching = query.trim().length > 0
  const inactiveOpen = showInactive || (searching && active.length === 0 && inactive.length > 0)
  const activeCount = rows.length - inactiveTotal

  const inviteButton = (
    <Link href="/studio/teachers/invite" className="w-full sm:w-auto">
      <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
        <Plus className="mr-2 h-4 w-4" />
        Invite teacher
      </Button>
    </Link>
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <ListPageHeader
        title="Teachers"
        description="Who teaches what, where, and when they're on next."
        actions={
          <>
            <SettingsShortcuts links={[{ href: "/studio/teachers/team-settings", label: "Team settings" }]} className="[&_a]:h-10" />
            {inviteButton}
          </>
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          variant="card"
          icon={<Users className="h-6 w-6" />}
          title="No teachers yet"
          description="Invite teachers to start scheduling classes."
          action={inviteButton}
        />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-gray-500">
              {activeCount} teacher{activeCount === 1 ? "" : "s"}
              {inactiveTotal > 0 ? ` · ${inactiveTotal} inactive` : ""}
            </p>
            <ListSearchBox value={query} onChange={setQuery} placeholder="Search teachers" label="Search teachers" />
          </div>

          <div className={cn(DASH_CARD_CLASS, DASH_ENTER_CLASS, "overflow-hidden")}>
            <ColumnHeadings />
            {active.length > 0 ? (
              <ul className="divide-y divide-gray-100">
                {active.map((row) => (
                  <TeacherRow key={row.id} row={row} />
                ))}
              </ul>
            ) : (
              <p className="px-4 py-10 text-center text-sm text-gray-500">
                {searching ? `Nothing matches "${query.trim()}".` : "No active teachers."}
              </p>
            )}
            {inactiveTotal > 0 && (inactive.length > 0 || !searching) ? (
              <div className="border-t border-gray-100">
                <ListFoldToggle open={inactiveOpen} onToggle={() => setShowInactive((open) => !open)}>
                  Inactive ({searching ? inactive.length : inactiveTotal})
                </ListFoldToggle>
                {inactiveOpen ? (
                  <ul className="divide-y divide-gray-100 border-t border-gray-100">
                    {inactive.map((row) => (
                      <TeacherRow key={row.id} row={row} />
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
