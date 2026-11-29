"use client"

import { Ban, ChevronDown, Mail, MessageSquare } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { formatLocalDate } from "@/lib/date-locale"

export type CampaignExclusionOption = {
  id: string
  name: string
  channel: "EMAIL" | "SMS"
  status: "DRAFT" | "SCHEDULED" | "SENDING" | "SENT" | "PAUSED" | "CANCELLED"
  totalRecipients: number
  sentAt?: string | null
  createdAt: string
}

type CampaignExclusionPickerProps = {
  options: CampaignExclusionOption[]
  selectedIds: string[]
  onChange: (nextIds: string[]) => void
  className?: string
}

function campaignMeta(option: CampaignExclusionOption) {
  const date = option.sentAt || option.createdAt
  const dateLabel = Number.isNaN(Date.parse(date)) ? "Date unavailable" : formatLocalDate(new Date(date))
  return `${option.channel === "EMAIL" ? "Email" : "SMS"} · ${option.totalRecipients.toLocaleString()} recipients · ${dateLabel}`
}

export function CampaignExclusionPicker({
  options,
  selectedIds,
  onChange,
  className,
}: CampaignExclusionPickerProps) {
  const selectedOptions = options.filter((option) => selectedIds.includes(option.id))

  const toggle = (id: string) => {
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((value) => value !== id)
        : [...selectedIds, id]
    )
  }

  return (
    <div className={cn("space-y-3", className)}>
      <div className="space-y-1">
        <p className="text-sm font-medium text-gray-900">Exclude previous campaign recipients</p>
        <p className="text-xs leading-5 text-gray-500">
          Anyone queued in a selected campaign is removed from this audience before preview and sending.
        </p>
      </div>

      <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-gray-900">
              {selectedOptions.length === 0
                ? "No campaign exclusions"
                : `${selectedOptions.length} campaign${selectedOptions.length === 1 ? "" : "s"} excluded`}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              {selectedOptions.length === 0
                ? "Recipients are excluded only when you choose a previous campaign."
                : "Exclusions use both client identity and contact address."}
            </p>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" disabled={options.length === 0} className="shrink-0 bg-white">
                <Ban className="mr-2 h-4 w-4 text-amber-600" />
                Choose campaigns
                <ChevronDown className="ml-2 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[360px] max-w-[calc(100vw-2rem)] p-2">
              <DropdownMenuLabel>Previous campaigns</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {options.map((option) => (
                <DropdownMenuCheckboxItem
                  key={option.id}
                  checked={selectedIds.includes(option.id)}
                  onCheckedChange={() => toggle(option.id)}
                  onSelect={(event) => event.preventDefault()}
                  className="rounded-md py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {option.channel === "EMAIL" ? (
                        <Mail className="h-3.5 w-3.5 text-violet-600" />
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5 text-blue-600" />
                      )}
                      <p className="truncate font-medium text-gray-900">{option.name}</p>
                    </div>
                    <p className="mt-1 text-xs text-gray-500">{campaignMeta(option)}</p>
                  </div>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {selectedOptions.length > 0 ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {selectedOptions.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => toggle(option.id)}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-amber-800 transition hover:bg-amber-100"
              >
                {option.name}
                <span className="text-amber-500">×</span>
              </button>
            ))}
            <Badge variant="outline" className="border-amber-300 bg-amber-100/70 text-amber-800">
              Removed before send
            </Badge>
          </div>
        ) : null}
      </div>
    </div>
  )
}
