"use client"

// The schedule's top bar. Everything here keeps the same place and size whichever view
// (Week, Day or List) is showing: Today, the two arrows, the date, the location picker and
// the view switch. Only the words in the date change, never where things sit.

import { useRef, type ComponentType } from "react"
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, MapPin } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

export type SegmentOption<T extends string> = {
  value: T
  label: string
  icon?: ComponentType<{ className?: string }>
}

/** Pill tabs for switching between a few views (one is always picked). */
export function ScheduleSegmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className = "",
}: {
  value: T
  options: readonly SegmentOption<T>[]
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="tablist" aria-label={label} className={`inline-flex h-9 rounded-lg bg-gray-100 p-0.5 ${className}`}>
      {options.map((option) => {
        const active = option.value === value
        const Icon = option.icon
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 motion-reduce:transition-none ${
              active ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-900"
            }`}
          >
            {Icon ? <Icon className="h-4 w-4" /> : null}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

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
          className={`inline-flex h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${className}`}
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

/**
 * Today, back, forward and the date. The date sits in a fixed-width box after the arrows, so
 * the arrows never move when the words get longer or shorter. Pressing the date opens a date picker.
 */
export function ScheduleDateStepper({
  label,
  dateValue,
  onPrevious,
  onNext,
  onToday,
  onPickDate,
  previousLabel,
  nextLabel,
  isToday,
}: {
  label: string
  /** YYYY-MM-DD the date picker opens on. */
  dateValue: string
  onPrevious: () => void
  onNext: () => void
  onToday: () => void
  onPickDate: (value: string) => void
  previousLabel: string
  nextLabel: string
  isToday: boolean
}) {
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
    <div className="flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        onClick={onToday}
        disabled={isToday}
        className="inline-flex h-9 shrink-0 items-center rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-default disabled:text-gray-400 disabled:hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
      >
        Today
      </button>
      <div className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={onPrevious}
          aria-label={previousLabel}
          title={previousLabel}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={onNext}
          aria-label={nextLabel}
          title={nextLabel}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      <div className="relative min-w-0 flex-1 sm:w-[15.5rem] sm:flex-none">
        <button
          type="button"
          onClick={openPicker}
          title="Pick a date"
          className="inline-flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-base font-semibold text-gray-900 transition-colors hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-400" />
          <span className="min-w-0 truncate tabular-nums" aria-live="polite">{label}</span>
        </button>
        <input
          ref={inputRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={dateValue}
          onChange={(event) => {
            if (event.target.value) onPickDate(event.target.value)
          }}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0 w-full opacity-0"
        />
      </div>
    </div>
  )
}
