"use client"

import Link from "next/link"
import { FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Statements: each business's own monthly sales statement
// ("dual statements" for studios that trade as two businesses).
export function StatementsSection({ businesses }: AccountancySectionProps) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        {businesses.length > 1
          ? "Each of your businesses has its own monthly sales statement, so each set of accounts only gets its own sales, refunds and VAT."
          : "Your monthly sales statement: sales, refunds, VAT and where the money was paid into."}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {businesses.map((business) => (
          <Card key={business.key} className="border-0 shadow-sm">
            <CardContent className="space-y-3 p-5">
              <div>
                <h3 className="font-semibold text-gray-900">{business.name}</h3>
                <p className="text-xs text-gray-500">
                  {business.currency.toUpperCase()}
                  {business.vatCountry ? ` · ${business.vatCountry === "UK" ? "UK" : "Irish"} VAT` : ""}
                  {business.locationNames.length ? ` · ${business.locationNames.join(", ")}` : ""}
                </p>
              </div>
              <Button asChild size="sm" className="bg-violet-600 hover:bg-violet-700">
                <a href={`/api/studio/reports/accountant?business=${encodeURIComponent(business.key)}&format=print`} target="_blank" rel="noopener">
                  <FileText className="mr-2 h-4 w-4" />
                  Last month&apos;s statement
                </a>
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
      <Link href="/studio/reports/accountant" className="inline-block text-sm font-medium text-violet-700 hover:text-violet-800">
        Yearly reports, other months and the spreadsheet files
      </Link>
    </div>
  )
}
