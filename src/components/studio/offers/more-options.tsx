"use client"

import { useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"

// The rarely used settings of a form, folded away behind one line so the everyday ones stay in
// view. Opens by itself when one of them is already in use, so nothing set is ever hidden.
export function MoreOptions({
  children,
  label = "More options",
  hint,
  startOpen = false,
  testId,
}: {
  children: ReactNode
  label?: string
  /** What's inside, in a few words ("dates, limits, which classes"). */
  hint?: string
  startOpen?: boolean
  testId?: string
}) {
  const [open, setOpen] = useState(startOpen)
  return (
    <div className="rounded-xl border border-gray-200" data-testid={testId}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium text-gray-900">{label}</span>
          {hint ? <span className="block text-xs text-gray-500">{hint}</span> : null}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? <div className="space-y-5 border-t border-gray-200 p-4">{children}</div> : null}
    </div>
  )
}
