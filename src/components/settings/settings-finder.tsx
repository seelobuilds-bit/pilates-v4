"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronDown, ChevronRight, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/ui/empty-state"
import { SETTINGS_AREAS, SETTINGS_INDEX, searchSettingsIndex, type SettingsIndexEntry } from "./settings-index"

// Old bookmarks pointed at a spot on the long Settings page. On the new look those spots have
// moved, so the bookmark is sent on to where the setting lives now.
const MOVED_ANCHORS: Record<string, string> = {
  "#gift-credits": "/studio/marketing?tab=offers&section=gifts",
  "#booking-settings": "/studio/booking-flow",
  "#schedule-settings": "/studio/schedule/settings",
}

function ResultLink({ entry }: { entry: SettingsIndexEntry }) {
  return (
    <Link
      href={entry.href}
      className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900">{entry.label}</span>
        <span className="block text-xs text-gray-500">{entry.where}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
    </Link>
  )
}

/** The top of the Settings home on the new look: a search box and where every setting lives. */
export function SettingsFinder() {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const [listOpen, setListOpen] = useState(false)
  const results = useMemo(() => searchSettingsIndex(query), [query])
  const searching = query.trim().length > 0

  useEffect(() => {
    const target = MOVED_ANCHORS[window.location.hash]
    if (target) router.replace(target)
  }, [router])

  return (
    <div className="mb-8 max-w-3xl space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <Input
          id="settings-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search settings, e.g. cancellation, waiver, logo"
          aria-label="Search settings"
          className="h-11 bg-white pl-9"
        />
      </div>

      {searching ? (
        <div className="rounded-lg border border-[#d7d2ca] bg-white p-2 shadow-sm" aria-live="polite">
          {results.length > 0 ? (
            <ul>
              {results.slice(0, 8).map((entry) => (
                <li key={`${entry.label}-${entry.href}`}>
                  <ResultLink entry={entry} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              size="sm"
              title="Nothing found for that"
              description="Try another word, or look through the list below."
            />
          )}
        </div>
      ) : null}

      <details
        className="rounded-lg border border-[#d7d2ca] bg-white shadow-sm"
        open={listOpen}
        onToggle={(event) => setListOpen(event.currentTarget.open)}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="font-semibold text-gray-900">Where everything lives</span>
            <span className="ml-2 text-gray-500">Every setting, listed by the page it is on.</span>
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${listOpen ? "" : "-rotate-90"}`} aria-hidden="true" />
        </summary>
        <div className="grid gap-x-6 gap-y-4 border-t border-gray-100 p-4 sm:grid-cols-2">
          {SETTINGS_AREAS.map((area) => (
            <div key={area} className="min-w-0">
              <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wide text-gray-500">{area}</p>
              <ul>
                {SETTINGS_INDEX.filter((entry) => entry.area === area).map((entry) => (
                  <li key={`${entry.label}-${entry.href}`}>
                    <ResultLink entry={entry} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </div>
  )
}
