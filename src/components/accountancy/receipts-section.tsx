"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Receipts. Snap a receipt; it is dated, renamed and filed by month.
export function ReceiptsSection(_props: AccountancySectionProps) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6 text-sm text-gray-600">Snap a receipt; it is dated, renamed and filed by month. Coming soon.</CardContent>
    </Card>
  )
}
