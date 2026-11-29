"use client"

// Two schedule-only pieces for the shared page toolbar: the location picker (one button, so six
// studios never crowd the bar) and a button that jumps to a date.

import { useRef } from "react"
import { CalendarDays, Check, ChevronDown, MapPin } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

export type LocationChoice = { id: string; name: string; dot: string | null; count: number }

/** One button that opens the list of locations, so six studios never crowd the bar. */
export function ScheduleLocationPicker({
  value,
  choices,
  onChange,
  className = "",
}: {
  value: string
  choices: LocationChoice[]
  onChange: (id: string) => void
  className?: string
}) {
  const current = choices.find((choice) => choice.id === value) || choices[0]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Location: ${current?.name ?? "All locations"}`}
          className={`inline-flex h-9 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
        >
          {current?.dot ? (
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${current.dot}`} aria-hidden="true" />
          ) : (
            <MapPin className="h-4 w-4 shrink-0 text-gray-400" />
          )}
          <span className="min-w-0 flex-1 truncate text-left">{current?.name ?? "All locations"}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-56">
        {choices.map((choice) => {
          const active = choice.id === value
          return (
            <DropdownMenuItem key={choice.id} onSelect={() => onChange(choice.id)} className="gap-2 py-2">
              {choice.dot ? (
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${choice.dot}`} aria-hidden="true" />
              ) : (
                <MapPin className="h-4 w-4 shrink-0 text-gray-400" />
              )}
              <span className={`min-w-0 flex-1 truncate ${active ? "font-semibold text-gray-900" : "text-gray-700"}`}>{choice.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-gray-400">{choice.count}</span>
              <Check className={`h-4 w-4 shrink-0 ${active ? "text-gray-900" : "invisible"}`} aria-hidden="true" />
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A calendar button that opens the browser's date picker and jumps there. */
export function ScheduleDatePickerButton({ value, onPick }: { value: string; onPick: (value: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const openPicker = () => {
    const input = inputRef.current
    if (!input) return
    try {
      input.showPicker()
    } catch {
      input.focus()
      input.click()
    }
  }
  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={openPicker}
        aria-label="Go to a date"
        title="Go to a date"
        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
      </button>
      <input
        ref={inputRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        onChange={(event) => {
          if (event.target.value) onPick(event.target.value)
        }}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-0 w-full opacity-0"
      />
    </span>
  )
}
