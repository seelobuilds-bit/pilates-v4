"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { formatCurrency } from "@/lib/utils"

// Reports > Revenue: what people paid for, grouped (memberships, class packs,
// intro offers, drop-in classes …) with each group's products underneath.

export type RevenueSourceProductView = { name: string; amount: number; sales: number }
export type RevenueSourceGroupView = {
  category: string
  label: string
  amount: number
  sales: number
  products: RevenueSourceProductView[]
}

const CATEGORY_COLORS: Record<string, string> = {
  membership: "bg-violet-500",
  pack: "bg-blue-500",
  intro: "bg-emerald-500",
  dropin: "bg-amber-500",
  gift: "bg-pink-500",
  vault: "bg-cyan-500",
  store: "bg-orange-400",
  other: "bg-gray-400",
}

function colorFor(category: string) {
  return CATEGORY_COLORS[category] || "bg-gray-400"
}

function share(amount: number, total: number) {
  if (total <= 0) return 0
  return Math.max(0, Math.round((amount / total) * 100))
}

function salesLabel(sales: number) {
  return `${sales.toLocaleString()} ${sales === 1 ? "sale" : "sales"}`
}

function SourceGroup({
  group,
  total,
  currency,
}: {
  group: RevenueSourceGroupView
  total: number
  currency: string
}) {
  const [open, setOpen] = useState(true)
  const percent = share(group.amount, total)
  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center gap-3 text-left"
        aria-expanded={open}
      >
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${colorFor(group.category)}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium text-gray-900">{group.label}</span>
        <span className="shrink-0 text-sm tabular-nums text-gray-500">{percent}%</span>
        <span className="w-24 shrink-0 text-right font-semibold tabular-nums text-gray-900 sm:w-28">
          {formatCurrency(group.amount, currency)}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      <div className="mt-2 ml-5 mr-7 h-2 rounded-full bg-gray-100">
        <div className={`h-2 rounded-full ${colorFor(group.category)}`} style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      {open && group.products.length > 0 ? (
        <ul className="mt-3 ml-5 mr-7 space-y-1.5">
          {group.products.map((product) => (
            <li key={product.name} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-gray-700">{product.name}</span>
              <span className="hidden shrink-0 tabular-nums text-gray-400 sm:inline">{salesLabel(product.sales)}</span>
              <span className="w-24 shrink-0 text-right tabular-nums text-gray-700">
                {formatCurrency(product.amount, currency)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function RevenueBySourceCard({
  groups,
  currency,
}: {
  groups: RevenueSourceGroupView[]
  currency: string
}) {
  const total = groups.reduce((sum, group) => sum + Math.max(0, group.amount), 0)
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-4 sm:p-6">
        <h3 className="font-semibold text-gray-900">Revenue by Source</h3>
        <p className="mt-1 text-sm text-gray-500">What people paid for in this period.</p>

        {groups.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            No sales in this period yet.
          </div>
        ) : (
          <>
            <div className="mt-5 flex h-3 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden>
              {groups.map((group) => (
                <div
                  key={group.category}
                  className={colorFor(group.category)}
                  style={{ width: `${(Math.max(0, group.amount) / (total || 1)) * 100}%` }}
                  title={`${group.label}: ${share(group.amount, total)}%`}
                />
              ))}
            </div>
            <div className="mt-6 divide-y divide-gray-100">
              {groups.map((group) => (
                <SourceGroup key={group.category} group={group} total={total} currency={currency} />
              ))}
            </div>
            <p className="mt-5 text-xs text-gray-500">
              A pack or membership bought together with a first class counts under the pack or membership. Drop-in
              classes are classes paid for on their own.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
