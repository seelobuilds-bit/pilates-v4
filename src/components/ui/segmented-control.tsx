"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * SegmentedControl – the one control for switching between views or filters of the same thing
 * (Week / Day / List, Classes / Events, Needs a reply / Mine / Waiting on customer).
 * Use it instead of radio buttons, tab-styled buttons or hand-made pills, so every page's
 * switcher looks and behaves the same.
 *
 *   <SegmentedControl
 *     label="Schedule view"
 *     value={view}
 *     onChange={setView}
 *     options={[{ value: "week", label: "Week", icon: <CalendarDays /> }, { value: "day", label: "Day" }]}
 *   />
 *
 * look="segmented" (default) is a joined track for 2-5 views; look="chips" is separate pills that
 * wrap, for filters and longer lists (locations). Both keep their size whichever option is picked,
 * so the toolbar around them does not jump. Arrow keys move between options.
 */

export type SegmentedOption<T extends string> = {
  value: T
  label: React.ReactNode
  /** A small icon before the label. */
  icon?: React.ReactNode
  /** A count after the label, e.g. how many chats need a reply. */
  count?: number
  disabled?: boolean
}

export interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  /** What is being switched, for screen readers ("Schedule view"). */
  label: string
  look?: "segmented" | "chips"
  size?: "sm" | "md"
  /** Stretch across the space given, each option the same width (phones). */
  fullWidth?: boolean
  className?: string
}

function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
  look = "segmented",
  size = "md",
  fullWidth = false,
  className,
}: SegmentedControlProps<T>) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([])
  const chips = look === "chips"

  const move = (from: number, step: number) => {
    for (let hop = 1; hop <= options.length; hop += 1) {
      const next = (from + step * hop + options.length * hop) % options.length
      if (!options[next].disabled) {
        onChange(options[next].value)
        refs.current[next]?.focus()
        return
      }
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        chips ? "flex flex-wrap items-center gap-2" : "inline-flex items-center gap-1 rounded-lg bg-gray-100 p-1",
        fullWidth && (chips ? "w-full" : "flex w-full"),
        className
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={option.disabled}
            tabIndex={selected || (!options.some((item) => item.value === value) && index === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault()
                move(index, 1)
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault()
                move(index, -1)
              }
            }}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:h-4 [&_svg]:w-4",
              size === "sm" ? "h-8 px-2.5" : "h-9 px-3.5",
              fullWidth && !chips && "flex-1",
              chips
                ? cn(
                    "rounded-full border",
                    selected
                      ? "border-studio-deep bg-studio-tint text-studio-deep"
                      : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                  )
                : cn(
                    "rounded-md",
                    // The border keeps both states the same size, so nothing shifts when you switch.
                    selected
                      ? "border border-gray-200 bg-white text-studio-deep shadow-sm"
                      : "border border-transparent text-gray-600 hover:text-gray-900"
                  )
            )}
          >
            {option.icon}
            <span>{option.label}</span>
            {typeof option.count === "number" ? (
              <span
                className={cn(
                  "min-w-5 rounded-full px-1.5 text-center text-xs font-semibold tabular-nums",
                  selected ? "bg-studio-deep text-white" : "bg-gray-200 text-gray-700"
                )}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

export { SegmentedControl }
