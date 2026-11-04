"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Accountant. The monthly email to your accountant.
export function AccountantSection(_props: AccountancySectionProps) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-6 text-sm text-gray-600">The monthly email to your accountant. Coming soon.</CardContent>
    </Card>
  )
}
