"use client"

import { Badge } from "@/components/ui/badge"
import type { AccountantSendHistoryItem } from "@/lib/accountancy/accountant-settings"

// The last few packs sent (or tried), newest first.

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

function statusBadge(item: AccountantSendHistoryItem) {
  if (item.status === "SENT") {
    return <Badge className="border-0 bg-emerald-50 text-emerald-700 hover:bg-emerald-50">{item.trigger === "test" ? "Test sent" : "Sent"}</Badge>
  }
  if (item.status === "SENDING") return <Badge className="border-0 bg-gray-100 text-gray-700 hover:bg-gray-100">Sending</Badge>
  if (item.status === "SKIPPED") return <Badge className="border-0 bg-gray-100 text-gray-700 hover:bg-gray-100">Skipped</Badge>
  return <Badge className="border-0 bg-red-50 text-red-700 hover:bg-red-50">Not sent</Badge>
}

const HOW: Record<string, string> = { schedule: "Monthly email", manual: "Sent by hand", test: "Test" }

export function SendHistory({ items }: { items: AccountantSendHistoryItem[] }) {
  if (items.length === 0) {
    return <p className="text-sm text-gray-500">Nothing has been sent yet, not even a test.</p>
  }
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((item) => (
        <li key={item.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-medium text-gray-900">
              {item.monthLabel} <span className="font-normal text-gray-500">· {HOW[item.trigger] ?? "Sent"}</span>
            </p>
            <p className="break-words text-xs text-gray-500">To {item.recipients.join(", ") || "nobody"}</p>
            {item.status === "FAILED" && item.error ? <p className="text-xs text-red-700">{item.error}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs text-gray-500">{WHEN.format(new Date(item.at))}</span>
            {statusBadge(item)}
          </div>
        </li>
      ))}
    </ul>
  )
}
