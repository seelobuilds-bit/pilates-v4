"use client"

import type { ReactNode } from "react"

// One tab strip for switching views and filters in the inbox (no radio buttons): a grey track
// with the chosen option raised in white. Scrolls sideways on a phone instead of wrapping.
// Polish round 1 (29 Nov 2026). Swap for the dashboard's shared segmented control once it lands.

export type InboxSegmentOption<T extends string> = {
  value: T
  label: string
  icon?: ReactNode
  count?: number
  /** Shows the count in red, for things that need attention. */
  urgent?: boolean
  hint?: string
}

export function InboxSegmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
  size = "md",
}: {
  value: T
  options: InboxSegmentOption<T>[]
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
  size?: "sm" | "md"
}) {
  return (
    <div className={`app-scrollbar max-w-full overflow-x-auto ${className}`}>
      <div role="tablist" aria-label={ariaLabel} className="inline-flex min-w-max items-center gap-0.5 rounded-xl bg-gray-100 p-1">
        {options.map((option) => {
          const active = option.value === value
          return (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={active}
              title={option.hint}
              onClick={() => onChange(option.value)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
              } ${active ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:bg-white/60 hover:text-gray-900"}`}
            >
              {option.icon}
              {option.label}
              {typeof option.count === "number" ? (
                <span
                  className={`min-w-[1.25rem] rounded-full px-1.5 text-center text-[11px] font-semibold tabular-nums leading-5 ${
                    option.urgent && option.count > 0
                      ? "bg-red-100 text-red-700"
                      : active
                        ? "bg-gray-100 text-gray-700"
                        : "bg-gray-200/70 text-gray-600"
                  }`}
                >
                  {option.count}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}
