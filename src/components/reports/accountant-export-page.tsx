"use client"

import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { StatementsPanel } from "./statements-panel"

// Reports > Sales reports for your accountant (RRF-038), for studios without Accountancy and
// for the demo; each passes its own API path. The statements themselves are in StatementsPanel,
// which Reports > Accountancy > Statements shows too.
export function AccountantExportPage({ apiPath, backHref }: { apiPath: string; backHref: string }) {
  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to reports
        </Link>

        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-gray-900">Sales reports for your accountant</h1>
          <p className="max-w-2xl text-sm text-gray-500">
            Sales, refunds and VAT for one month or a whole year. Print a statement or download it as a spreadsheet file.
          </p>
        </div>

        <StatementsPanel apiPath={apiPath} />
      </div>
    </div>
  )
}
