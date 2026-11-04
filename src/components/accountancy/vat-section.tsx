"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > VAT. VAT on sales and costs for each business.
export function VatSection(_props: AccountancySectionProps) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6 text-sm text-gray-600">VAT on sales and costs for each business. Coming soon.</CardContent>
    </Card>
  )
}
