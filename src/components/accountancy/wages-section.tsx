"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Wages. Staff pay that follows hours worked and holidays.
export function WagesSection(_props: AccountancySectionProps) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6 text-sm text-gray-600">Staff pay that follows hours worked and holidays. Coming soon.</CardContent>
    </Card>
  )
}
