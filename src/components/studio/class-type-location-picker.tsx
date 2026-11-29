"use client"

import { Check, MapPin } from "lucide-react"
import { cn } from "@/lib/utils"

type PickerLocation = { id: string; name: string; city?: string | null }

// Classes > a class > Available locations: one tick row per location, two across when there's room.
// At least one stays ticked (the page's toggle keeps the last one).
export function ClassTypeLocationPicker({
  locations,
  selected,
  allSelected,
  onToggle,
}: {
  locations: readonly PickerLocation[]
  selected: readonly string[]
  allSelected: boolean
  onToggle: (locationId: string) => void
}) {
  return (
    <div className="space-y-2">
      <ul className="grid gap-2 sm:grid-cols-2">
        {locations.map((location) => {
          const isSelected = allSelected || selected.includes(location.id)
          return (
            <li key={location.id}>
              <button
                type="button"
                onClick={() => onToggle(location.id)}
                aria-pressed={isSelected}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                  isSelected ? "border-studio-line bg-studio-tint" : "border-gray-200 bg-white hover:border-gray-300"
                )}
              >
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
                    isSelected ? "border-studio-deep bg-studio-deep text-white" : "border-gray-300 bg-white"
                  )}
                  aria-hidden
                >
                  {isSelected ? <Check className="h-3.5 w-3.5" /> : null}
                </span>
                <span className="min-w-0">
                  <span className={cn("block truncate text-sm", isSelected ? "font-medium text-gray-900" : "text-gray-600")}>{location.name}</span>
                  {location.city && !location.name.toLowerCase().includes(location.city.toLowerCase()) ? (
                    <span className="block truncate text-xs text-gray-500">{location.city}</span>
                  ) : null}
                </span>
                <MapPin className="ml-auto h-4 w-4 shrink-0 text-gray-300" aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-gray-500">{allSelected ? "Offered at every location." : `Offered at ${selected.length} of ${locations.length} locations.`}</p>
    </div>
  )
}
