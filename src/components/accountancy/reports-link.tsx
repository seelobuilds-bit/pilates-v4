"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { Calculator, FileSpreadsheet } from "lucide-react"

// The link under the Reports title: Accountancy when it is switched on for the studio,
// otherwise the monthly export for the accountant as before.
export function AccountancyReportsLink() {
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch("/api/studio/accountancy/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body?.enabled === true) setEnabled(true)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  return enabled ? (
    <Link href="/studio/reports/accountancy" className="inline-flex items-center gap-1.5 text-sm font-medium text-violet-700 hover:text-violet-800">
      <Calculator className="h-4 w-4" />
      Accountancy: profit, costs, receipts, wages, VAT and your accountant
    </Link>
  ) : (
    <Link href="/studio/reports/accountant" className="inline-flex items-center gap-1.5 text-sm font-medium text-violet-700 hover:text-violet-800">
      <FileSpreadsheet className="h-4 w-4" />
      Monthly export for your accountant
    </Link>
  )
}
