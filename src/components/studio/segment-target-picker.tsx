"use client"

import { Check, ChevronDown, Sparkles, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export type SegmentTargetOption = {
  id: string
  name: string
  description?: string | null
  clientCount: number
}

type SegmentTargetPickerProps = {
  label?: string
  description?: string
  options: SegmentTargetOption[]
  selectedIds: string[]
  onChange: (nextIds: string[]) => void
  emptyStateLabel?: string
  emptyStateDescription?: string
  helperText?: string
  className?: string
  variant?: "cards" | "compact"
}

export function SegmentTargetPicker({
  label = "Segments",
  description,
  options,
  selectedIds,
  onChange,
  emptyStateLabel = "All clients",
  emptyStateDescription = "Leave saved segments off to target everyone who matches the trigger.",
  helperText,
  className,
  variant = "cards",
}: SegmentTargetPickerProps) {
  const selectedOptions = options.filter((option) => selectedIds.includes(option.id))

  const toggleOption = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((value) => value !== id))
      return
    }

    onChange([...selectedIds, id])
  }

  if (variant === "compact") {
    return (
      <div className={cn("space-y-3", className)}>
        <div className="space-y-1">
          <p className="text-sm font-medium text-gray-900">{label}</p>
          {description ? <p className="text-xs text-gray-500">{description}</p> : null}
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900">
                {selectedOptions.length === 0 ? emptyStateLabel : `${selectedOptions.length} segment${selectedOptions.length === 1 ? "" : "s"} selected`}
              </p>
              <p className="text-xs text-gray-500">
                {selectedOptions.length === 0
                  ? emptyStateDescription
                  : selectedOptions.map((option) => option.name).join(", ")}
              </p>
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" className="shrink-0">
                  Choose segments
                  <ChevronDown className="ml-2 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-[320px] p-2">
                <DropdownMenuLabel>Target audience</DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault()
                    onChange([])
                  }}
                  className="rounded-md"
                >
                  <div className="flex w-full items-start justify-between gap-3">
                    <div>
                      <p className="font-medium text-gray-900">{emptyStateLabel}</p>
                      <p className="text-xs text-gray-500">{emptyStateDescription}</p>
                    </div>
                    {selectedIds.length === 0 ? (
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-violet-600 text-white">
                        <Check className="h-3 w-3" />
                      </span>
                    ) : null}
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {options.map((option) => (
                  <DropdownMenuCheckboxItem
                    key={option.id}
                    checked={selectedIds.includes(option.id)}
                    onCheckedChange={() => toggleOption(option.id)}
                    onSelect={(event) => event.preventDefault()}
                    className="rounded-md py-2"
                  >
                    <div className="flex w-full items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-gray-900">{option.name}</p>
                        <p className="text-xs text-gray-500">
                          {option.description?.trim().length ? option.description : "Dynamic audience segment"}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-gray-500">{option.clientCount}</span>
                    </div>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {selectedOptions.length === 0 ? (
              <Badge className="border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-50">
                <Users className="mr-1 h-3 w-3" />
                {emptyStateLabel}
              </Badge>
            ) : (
              selectedOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => toggleOption(option.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-xs font-medium text-violet-700 transition hover:border-violet-300 hover:bg-violet-100"
                >
                  {option.name}
                  <span className="text-violet-400">×</span>
                </button>
              ))
            )}
          </div>

          {helperText ? <p className="mt-3 text-xs leading-5 text-gray-500">{helperText}</p> : null}
        </div>
      </div>
    )
  }

  return (
    <div className={cn("space-y-3", className)}>
      <div className="space-y-1">
        <p className="text-sm font-medium text-gray-900">{label}</p>
        {description ? <p className="text-xs text-gray-500">{description}</p> : null}
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {selectedOptions.length === 0 ? (
            <Badge className="border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-50">
              <Users className="mr-1 h-3 w-3" />
              {emptyStateLabel}
            </Badge>
          ) : (
            selectedOptions.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => toggleOption(option.id)}
                className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-xs font-medium text-violet-700 transition hover:border-violet-300 hover:bg-violet-100"
              >
                {option.name}
                <span className="text-violet-400">×</span>
              </button>
            ))
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <button
            type="button"
            onClick={() => onChange([])}
            className={cn(
              "rounded-2xl border px-4 py-4 text-left transition-all",
              selectedIds.length === 0
                ? "border-violet-400 bg-violet-50 shadow-sm"
                : "border-gray-200 bg-gray-50/70 hover:border-violet-200 hover:bg-violet-50/40"
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-gray-900">{emptyStateLabel}</p>
                <p className="text-xs leading-5 text-gray-500">{emptyStateDescription}</p>
              </div>
              <span
                className={cn(
                  "inline-flex h-6 w-6 items-center justify-center rounded-full border",
                  selectedIds.length === 0
                    ? "border-violet-500 bg-violet-600 text-white"
                    : "border-gray-300 bg-white text-transparent"
                )}
              >
                <Check className="h-3.5 w-3.5" />
              </span>
            </div>
          </button>

          {options.map((option) => {
            const selected = selectedIds.includes(option.id)

            return (
              <button
                key={option.id}
                type="button"
                onClick={() => toggleOption(option.id)}
                className={cn(
                  "rounded-2xl border px-4 py-4 text-left transition-all",
                  selected
                    ? "border-violet-400 bg-violet-50 shadow-sm"
                    : "border-gray-200 bg-white hover:border-violet-200 hover:bg-violet-50/40"
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">{option.name}</p>
                    <p className="mt-1 text-xs leading-5 text-gray-500">
                      {option.description?.trim().length ? option.description : "Dynamic audience segment"}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-full border",
                      selected
                        ? "border-violet-500 bg-violet-600 text-white"
                        : "border-gray-300 bg-white text-transparent"
                    )}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                </div>

                <div className="mt-4 flex items-center justify-between gap-3">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "border-0",
                      selected ? "bg-violet-100 text-violet-700" : "bg-gray-100 text-gray-600"
                    )}
                  >
                    <Sparkles className="mr-1 h-3 w-3" />
                    Saved segment
                  </Badge>
                  <div className="text-right">
                    <p className="text-lg font-semibold text-gray-900">{option.clientCount}</p>
                    <p className="text-[11px] uppercase tracking-wide text-gray-400">Clients</p>
                  </div>
                </div>
              </button>
            )
          })}
        </div>

        {helperText ? <p className="mt-4 text-xs leading-5 text-gray-500">{helperText}</p> : null}
      </div>
    </div>
  )
}
