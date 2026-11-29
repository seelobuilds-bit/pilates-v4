"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, MapPin, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { DASH_CARD_CLASS, DASH_ENTER_CLASS } from "@/components/ui/dash-card"
import { ListChip, ListFoldToggle, ListPageHeader, ListSearchBox, matchesWords, shortNamesLabel } from "@/components/studio/studio-list"
import { cn } from "@/lib/utils"
import type { LocationsOverviewRow } from "@/lib/studio-locations-overview"

// Locations, laid out like the Classes page: one calm list with search, each row showing what
// runs there, who teaches there and how busy the next week is. Inactive studios fold away.

const COLUMNS = "md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_88px_auto]"

function nextWeekLabel(count: number) {
  if (count === 0) return "None"
  return `${count} class${count === 1 ? "" : "es"}`
}

function classTypesLabel(names: readonly string[]) {
  if (names.length === 0) return "Nothing scheduled"
  if (names.length <= 2) return names.join(", ")
  return `${names.length} classes`
}

function LocationPicture({ row }: { row: LocationsOverviewRow }) {
  if (row.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- photos can live on the studio's own site
      <img src={row.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
    )
  }
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-studio-tint text-studio-deep" aria-hidden>
      <MapPin className="h-5 w-5" />
    </span>
  )
}

function LocationRow({ row }: { row: LocationsOverviewRow }) {
  const router = useRouter()
  const href = `/studio/locations/${encodeURIComponent(row.id)}`
  return (
    <li
      className={cn("group cursor-pointer px-3 py-3.5 transition-colors hover:bg-gray-50 sm:px-5", !row.isActive && "opacity-75")}
      onClick={(event) => {
        // The whole row opens the location; links inside keep their own action.
        if ((event.target as HTMLElement).closest("a,button")) return
        router.push(href)
      }}
    >
      <div className={cn("flex items-center gap-3 md:grid md:gap-x-4", COLUMNS)}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <LocationPicture row={row} />
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={href} className={cn("truncate font-medium hover:underline", row.isActive ? "text-gray-900" : "text-gray-500")}>
                {row.name}
              </Link>
              {!row.isActive ? (
                <ListChip>Inactive</ListChip>
              ) : null}
            </div>
            {row.addressLine ? <p className="truncate text-xs text-gray-500">{row.addressLine}</p> : null}
            {/* Phones: the facts in one line under the name */}
            <p className="mt-0.5 text-xs text-gray-500 md:hidden">
              {nextWeekLabel(row.nextWeekCount)} in the next 7 days · {shortNamesLabel(row.teachers, "No one scheduled", { firstNames: true })}
            </p>
          </div>
        </div>

        <span className="hidden truncate text-sm text-gray-700 md:block" title={row.classTypes.join(", ")}>
          {classTypesLabel(row.classTypes)}
        </span>
        <span className="hidden truncate text-sm text-gray-700 md:block" title={row.teachers.join(", ")}>
          {shortNamesLabel(row.teachers, "No one scheduled", { firstNames: true })}
        </span>
        <span className={cn("hidden text-sm md:block", row.nextWeekCount === 0 ? "text-gray-400" : "text-gray-700")}>
          {nextWeekLabel(row.nextWeekCount)}
        </span>

        <div className="flex shrink-0 items-center justify-end">
          <Link href={href}>
            <Button variant="ghost" size="sm" className="h-8 px-2.5">
              <span className="hidden sm:inline">Edit</span>
              <ChevronRight className="h-4 w-4 sm:ml-0.5" />
              <span className="sr-only sm:hidden">Edit {row.name}</span>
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
      <span>Location</span>
      <span>What runs there</span>
      <span>Who teaches there</span>
      <span>Next 7 days</span>
      <span className="w-[68px]" aria-hidden />
    </div>
  )
}

export function LocationsOverviewView({ rows }: { rows: LocationsOverviewRow[] }) {
  const [query, setQuery] = useState("")
  const [showInactive, setShowInactive] = useState(false)

  const matching = rows.filter((row) => matchesWords([row.name, row.addressLine, ...row.teachers, ...row.classTypes], query))
  const active = matching.filter((row) => row.isActive)
  const inactive = matching.filter((row) => !row.isActive)
  const inactiveTotal = rows.filter((row) => !row.isActive).length
  const searching = query.trim().length > 0
  const inactiveOpen = showInactive || (searching && active.length === 0 && inactive.length > 0)
  const activeCount = rows.length - inactiveTotal

  const addButton = (
    <Link href="/studio/locations/new" className="w-full sm:w-auto">
      <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
        <Plus className="mr-2 h-4 w-4" />
        Add location
      </Button>
    </Link>
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <ListPageHeader title="Locations" description="Your studios, what runs at each one and who teaches there." actions={addButton} />

      {rows.length === 0 ? (
        <EmptyState
          variant="card"
          icon={<MapPin className="h-6 w-6" />}
          title="No locations yet"
          description="Add your first studio to start building your schedule."
          action={addButton}
        />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-gray-500">
              {activeCount} location{activeCount === 1 ? "" : "s"}
              {inactiveTotal > 0 ? ` · ${inactiveTotal} inactive` : ""}
            </p>
            <ListSearchBox value={query} onChange={setQuery} placeholder="Search locations" label="Search locations" />
          </div>

          <div className={cn(DASH_CARD_CLASS, DASH_ENTER_CLASS, "overflow-hidden")}>
            <ColumnHeadings />
            {active.length > 0 ? (
              <ul className="divide-y divide-gray-100">
                {active.map((row) => (
                  <LocationRow key={row.id} row={row} />
                ))}
              </ul>
            ) : (
              <p className="px-4 py-10 text-center text-sm text-gray-500">
                {searching ? `Nothing matches "${query.trim()}".` : "No active locations."}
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
                      <LocationRow key={row.id} row={row} />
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
