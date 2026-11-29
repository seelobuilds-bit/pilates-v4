"use client"

import { ChevronDown, Search, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/**
 * Pieces shared by the list pages that look like the Classes page (Locations, Teachers): the
 * header, the search box, small chips and the "Inactive (2)" fold under the list.
 */

/** Every word typed must appear somewhere in the row's text. */
export function matchesWords(haystack: readonly (string | null | undefined)[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = haystack.filter(Boolean).join(" ").toLowerCase()
  return words.every((word) => text.includes(word))
}

/** "Ranelagh", "Ranelagh, Sandyford" or "Ranelagh, Sandyford +2", so a column is never cut off. */
export function shortNamesLabel(names: readonly string[], empty: string, { firstNames = false } = {}) {
  if (names.length === 0) return empty
  if (names.length === 1) return names[0]
  const shown = names.slice(0, 2).map((name) => (firstNames ? name.split(/\s+/)[0] || name : name))
  return `${shown.join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}`
}

export function ListPageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description: string
  actions?: React.ReactNode
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
        <p className="mt-1 text-gray-500">{description}</p>
      </div>
      {actions ? <div className="flex flex-col gap-2 sm:flex-row sm:items-center">{actions}</div> : null}
    </div>
  )
}

export function ListSearchBox({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label: string
  className?: string
}) {
  return (
    <div className={cn("relative w-full sm:w-72", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="h-10 bg-white pl-9 pr-9"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700"
          aria-label="Clear search"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  )
}

export function ListChip({
  children,
  tone = "gray",
  title,
}: {
  children: React.ReactNode
  tone?: "gray" | "amber" | "emerald" | "studio"
  title?: string
}) {
  const tones = {
    gray: "bg-gray-100 text-gray-600",
    amber: "bg-amber-100 text-amber-800",
    emerald: "bg-emerald-100 text-emerald-700",
    studio: "bg-studio-tint text-studio-deep",
  }
  return (
    <span title={title} className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", tones[tone])}>
      {children}
    </span>
  )
}

/** The "Inactive (2)" line under a list that opens the rest. */
export function ListFoldToggle({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-gray-600 hover:bg-gray-50 sm:px-5"
      aria-expanded={open}
    >
      <ChevronDown className={cn("h-4 w-4 transition-transform", !open && "-rotate-90")} />
      {children}
    </button>
  )
}
