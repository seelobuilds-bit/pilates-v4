"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Overview. Net profit, profit by source and costs coming up.
export function OverviewSection(_props: AccountancySectionProps) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6 text-sm text-gray-600">Net profit, profit by source and costs coming up. Coming soon.</CardContent>
    </Card>
  )
}
