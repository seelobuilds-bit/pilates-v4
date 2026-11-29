"use client"

import { useEffect, useState } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AccountantSection } from "./accountant-section"
import { CostsSection } from "./costs-section"
import { OverviewSection } from "./overview-section"
import { ReceiptsSection } from "./receipts-section"
import { StatementsSection } from "./statements-section"
import type { AccountancySectionProps } from "./types"
import { VatSection } from "./vat-section"
import { WagesSection } from "./wages-section"

// Commerce > Accounting. Each tab lives in its own file so each part can change on its own.
const TABS = [
  { value: "overview", label: "Overview", Section: OverviewSection },
  { value: "statements", label: "Statements", Section: StatementsSection },
  { value: "costs", label: "Costs", Section: CostsSection },
  { value: "receipts", label: "Receipts", Section: ReceiptsSection },
  { value: "wages", label: "Wages", Section: WagesSection },
  { value: "vat", label: "VAT", Section: VatSection },
  { value: "accountant", label: "Accountant", Section: AccountantSection },
] as const

type TabValue = (typeof TABS)[number]["value"]

function isTab(value: string | null): value is TabValue {
  return TABS.some((tab) => tab.value === value)
}

export function AccountancyPage(props: AccountancySectionProps) {
  const [tab, setTab] = useState<TabValue>("overview")

  // Keep the open tab in the address (#receipts) so a phone can be sent straight to it.
  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "")
    if (isTab(fromHash)) setTab(fromHash)
  }, [])

  const choose = (value: string) => {
    if (!isTab(value)) return
    setTab(value)
    window.history.replaceState(null, "", `#${value}`)
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-gray-900">Accounting</h1>
          <p className="text-sm text-gray-500">
            {props.businesses.length > 1
              ? `${props.studioName} trades as ${props.businesses.length} businesses: ${props.businesses.map((business) => business.name).join(" and ")}. Each is kept separate.`
              : "Profit, costs, receipts, wages, VAT and your accountant's monthly pack, in one place."}
          </p>
        </div>
        <Tabs value={tab} onValueChange={choose} className="space-y-5">
          {/* As wide as its buttons (it used to stretch across the page with empty space on the right); scrolls on a phone. */}
          <TabsList className="h-auto w-fit max-w-full justify-start gap-1 overflow-x-auto rounded-xl bg-white p-1 shadow-sm">
            {TABS.map((item) => (
              <TabsTrigger
                key={item.value}
                value={item.value}
                className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {TABS.map(({ value, Section }) => (
            <TabsContent key={value} value={value} className="mt-0">
              {tab === value ? <Section {...props} /> : null}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  )
}
