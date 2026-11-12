"use client"

import { StatementsPanel } from "@/components/reports/statements-panel"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Statements: each business's own sales statement for one month or a
// whole year ("dual statements" for studios that trade as two businesses), all on this tab.
export function StatementsSection({ businesses }: AccountancySectionProps) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        {businesses.length > 1
          ? "Each of your businesses has its own sales statement, so each set of accounts only gets its own sales, refunds and VAT. Pick one month or a whole year, then print it or download the spreadsheet."
          : "Your sales statement: sales, refunds and VAT. Pick one month or a whole year, then print it or download the spreadsheet."}
      </p>
      <StatementsPanel apiPath="/api/studio/reports/accountant" />
    </div>
  )
}
