"use client"

import { useState } from "react"
import { BarChart3, Settings2 } from "lucide-react"
import { ReferralReport } from "@/components/studio/owner-reports/referral-report"
import { ReferFriendSection } from "./refer-friend-section"

// Marketing > Offers > Refer a friend: the programme settings, and a Report tab beside them.
export function ReferFriendArea() {
  const [view, setView] = useState<"setup" | "report">("setup")
  return (
    <div className="space-y-6">
      <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1" role="tablist" aria-label="Refer a friend">
        {([
          ["setup", "Programme", Settings2],
          ["report", "Report", BarChart3],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium ${view === key ? "bg-violet-50 text-violet-700" : "text-gray-600 hover:text-gray-900"}`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>
      {view === "setup" ? <ReferFriendSection /> : <ReferralReport />}
    </div>
  )
}
