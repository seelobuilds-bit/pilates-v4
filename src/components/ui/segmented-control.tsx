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
 * Three looks, one behaviour:
 *   look="segmented" (default)  a joined track for 2-5 views of the same thing (Week / Day / List)
 *   look="tabs"                 underlined tabs for the sections of a page (Overview / Welcome offers)
 *   look="chips"                separate filter chips that wrap (categories, tags, locations)
 *
 * The rule for all three (Charlie, 29 Nov): readable in every studio's colours, the chosen one
 * obvious at a glance, and never looking like radio buttons. So the words are always near-black
 * on white or grey, and the studio colour is only ever used solid and deepened (a chosen chip,
 * the line under a chosen tab), never as a pale tint or as the colour of small text. All three
 * keep their size whichever option is picked, so the toolbar around them does not jump. Arrow
 * keys move between options.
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
  look?: "segmented" | "tabs" | "chips"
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
  const tabs = look === "tabs"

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
        chips
          ? "flex flex-wrap items-center gap-2"
          : tabs
            ? "scrollbar-none flex items-stretch gap-1 overflow-x-auto border-b border-gray-200"
            : "inline-flex items-center gap-0.5 rounded-lg bg-gray-200/70 p-1",
        fullWidth && (chips || tabs ? "w-full" : "flex w-full"),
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
              tabs ? (size === "sm" ? "h-9 px-2.5" : "h-11 px-3") : size === "sm" ? "h-8 px-2.5" : "h-9 px-3.5",
              fullWidth && !chips && "flex-1",
              chips
                ? cn(
                    // A soft block, not an outlined pill: an outlined pill reads as a radio button.
                    "rounded-lg",
                    selected
                      ? "bg-studio-deep text-white shadow-sm"
                      : // White with a hairline, so it shows on a white card and on the grey page alike.
                        "bg-white text-gray-700 ring-1 ring-inset ring-gray-200 hover:bg-gray-50 hover:text-gray-900"
                  )
                : tabs
                  ? cn(
                      // The line under the chosen tab sits on the track's own line (-mb-px).
                      "-mb-px rounded-t-md border-b-[3px]",
                      selected
                        ? "border-studio-deep text-gray-900"
                        : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-900"
                    )
                  : cn(
                      "rounded-md",
                      selected
                        ? "bg-white text-gray-900 shadow-sm ring-1 ring-gray-900/10"
                        : "text-gray-600 hover:text-gray-900"
                    )
            )}
          >
            {option.icon}
            <span>{option.label}</span>
            {typeof option.count === "number" ? (
              <span
                className={cn(
                  "min-w-5 rounded-full px-1.5 text-center text-xs font-semibold tabular-nums",
                  chips
                    ? selected
                      ? "bg-black/20 text-white"
                      : "bg-gray-100 text-gray-700"
                    : selected
                      ? "bg-studio-deep text-white"
                      : "bg-gray-200 text-gray-700"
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
