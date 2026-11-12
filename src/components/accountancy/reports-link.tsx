"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { FileSpreadsheet } from "lucide-react"

// The link under the Reports title for studios without Accounting: the sales reports for the
// accountant. Studios with Accounting switched on find all of that under Commerce > Accounting,
// so Reports shows nothing here for them.
export function AccountancyReportsLink() {
  const [accounting, setAccounting] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch("/api/studio/accountancy/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled) setAccounting(body?.enabled === true)
      })
      .catch(() => {
        if (!cancelled) setAccounting(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Nothing until we know, so the link never flashes up for a studio that has Accounting.
  if (accounting !== false) return null
  return (
    <Link href="/studio/reports/accountant" className="inline-flex items-center gap-1.5 text-sm font-medium text-violet-700 hover:text-violet-800">
      <FileSpreadsheet className="h-4 w-4" />
      Sales reports for your accountant
    </Link>
  )
}
