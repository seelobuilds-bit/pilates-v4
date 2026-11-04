"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Costs. Rent, rates, direct debits, standing orders and other costs.
export function CostsSection(_props: AccountancySectionProps) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6 text-sm text-gray-600">Rent, rates, direct debits, standing orders and other costs. Coming soon.</CardContent>
    </Card>
  )
}
