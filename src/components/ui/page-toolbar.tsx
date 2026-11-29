"use client"

import * as React from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * PageToolbar – the bar above a calendar, board or list: where you are (a date, a range), how to
 * move (previous, next, today), which view, and the pickers. Every part has a fixed place and
 * size, so switching view or moving a week never makes the bar jump.
 *
 *   <PageToolbar>
 *     <ToolbarDateNav label="29 Nov – 5 Dec" hint="This week" onPrevious={...} onNext={...} onToday={...} />
 *     <ToolbarGroup>
 *       <SegmentedControl label="Schedule view" ... />
 *     </ToolbarGroup>
 *     <ToolbarGroup align="end">
 *       <SegmentedControl look="chips" label="Location" ... />   // or a Select
 *     </ToolbarGroup>
 *   </PageToolbar>
 *
 * On a phone the groups stack, each on its own full-width row, in the order given.
 */
function PageToolbar({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-[#d7d2ca] bg-white p-3 shadow-sm lg:flex-row lg:items-center lg:gap-4",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

export interface ToolbarGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  /** "end" pushes this group (and those after it) to the right on wide screens. */
  align?: "start" | "end"
}

function ToolbarGroup({ align = "start", className, children, ...props }: ToolbarGroupProps) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-2", align === "end" && "lg:ml-auto", className)} {...props}>
      {children}
    </div>
  )
}

export interface ToolbarDateNavProps {
  /** The date or range on screen, e.g. "Sun 29 Nov" or "29 Nov – 5 Dec". */
  label: React.ReactNode
  /** A quiet second line, e.g. "This week" or "Today". Keeps its line even when empty. */
  hint?: React.ReactNode
  onPrevious: () => void
  onNext: () => void
  /** Shows a "Today" button when given. */
  onToday?: () => void
  previousLabel?: string
  nextLabel?: string
  className?: string
}

const NAV_BUTTON =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * Previous / next arrows with the date between them. The label area has a fixed width and the
 * arrows never move, whatever the label says and whichever view is showing.
 */
function ToolbarDateNav({
  label,
  hint,
  onPrevious,
  onNext,
  onToday,
  previousLabel = "Previous",
  nextLabel = "Next",
  className,
}: ToolbarDateNavProps) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <button type="button" onClick={onPrevious} aria-label={previousLabel} className={NAV_BUTTON}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="w-[11.5rem] min-w-0 flex-1 text-center lg:flex-none" aria-live="polite">
        <p className="truncate text-sm font-semibold tabular-nums text-gray-900">{label}</p>
        <p className="h-4 truncate text-xs leading-4 text-gray-500">{hint}</p>
      </div>
      <button type="button" onClick={onNext} aria-label={nextLabel} className={NAV_BUTTON}>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
      {onToday ? (
        <button
          type="button"
          onClick={onToday}
          className="inline-flex h-9 shrink-0 items-center rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Today
        </button>
      ) : null}
    </div>
  )
}

export { PageToolbar, ToolbarGroup, ToolbarDateNav }
