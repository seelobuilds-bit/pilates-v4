"use client"

import { Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { formatMoneyMinor } from "@/lib/accountancy/money"
import { PAY_TYPE_LABELS, TIME_KIND_LABELS, type HolidayBalance, type WagePersonMonth } from "@/lib/accountancy/wages"
import type { WagesMonthView } from "@/lib/accountancy/wages-views"
import { formatDayLabel, formatHours } from "./wages-format"

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-gray-500">{label}</span>
      <span className={strong ? "font-semibold text-gray-900" : "text-gray-800"}>{value}</span>
    </div>
  )
}

function PersonCard({ person, balance }: { person: WagePersonMonth; balance: HolidayBalance | undefined }) {
  const money = (minor: number) => formatMoneyMinor(minor, person.currency)
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="font-semibold text-gray-900">{person.displayName}</h4>
            <p className="text-xs text-gray-500">{[person.role, PAY_TYPE_LABELS[person.payType]].filter(Boolean).join(" · ")}</p>
          </div>
          <span className="text-lg font-semibold text-gray-900">{money(person.totalMinor)}</span>
        </div>
        <div className="grid gap-x-6 sm:grid-cols-2">
          <div className="divide-y divide-gray-100">
            <Stat label="Classes taught" value={person.classCount > 0 ? `${person.classCount} (${formatHours(person.classHours)})` : "None"} />
            <Stat label="Other hours worked" value={formatHours(person.otherHours)} />
            <Stat label="Holiday taken" value={formatHours(person.holidayHours)} />
            <Stat label="Sick days" value={String(person.sickDays)} />
          </div>
          <div className="divide-y divide-gray-100">
            <Stat label={person.payType === "SALARY" ? "Salary" : "Pay for hours and classes"} value={money(person.basePayMinor)} />
            <Stat
              label="Holiday pay"
              value={person.payType === "SALARY" ? "In salary" : money(person.holidayPayMinor)}
            />
            <Stat label="Employer costs" value={money(person.employerCostMinor)} />
            <Stat label="Total cost" value={money(person.totalMinor)} strong />
          </div>
        </div>
        {person.holidayRateSource === "average" && person.holidayHours > 0 && person.holidayRateMinor !== null ? (
          <p className="text-xs text-gray-500">
            Holiday paid at {money(person.holidayRateMinor)} an hour: their average for classes over the last 13 weeks.
          </p>
        ) : null}
        {balance ? (
          <p className="rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800">
            Holiday this year: built up {formatHours(balance.builtUpHours)}, taken {formatHours(balance.takenHours)},{" "}
            <span className="font-semibold">{balance.leftHours < 0 ? `over by ${formatHours(-balance.leftHours)}` : `${formatHours(balance.leftHours)} left`}</span>
          </p>
        ) : null}
        {person.warnings.map((warning) => (
          <p key={warning} className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {warning}
          </p>
        ))}
      </CardContent>
    </Card>
  )
}

export function WagesMonthPanel(props: {
  view: WagesMonthView
  businesses: AccountingBusiness[]
  onDeleteEntry: (entryId: string) => void
  deletingId: string | null
}) {
  const { view, businesses } = props
  const businessName = new Map(businesses.map((business) => [business.currency, business.name]))
  const balanceById = new Map(view.balances.map((balance) => [balance.profileId, balance]))
  const currencies = [...new Set(view.people.map((person) => person.currency))]

  if (view.people.length === 0) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6 text-sm text-gray-600">Nobody is on the wages list for this month yet. Add a person below to get started.</CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        {view.costs.map((row) => {
          const money = (minor: number) => formatMoneyMinor(minor, row.currency)
          return (
            <Card key={row.currency} className="border-0 shadow-sm">
              <CardContent className="space-y-2 p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-semibold text-gray-900">{businessName.get(row.currency) ?? row.currency.toUpperCase()}</h3>
                  <span className="text-xs text-gray-500">
                    {row.people} {row.people === 1 ? "person" : "people"} · {formatHours(row.hours)}
                  </span>
                </div>
                <p className="text-2xl font-bold text-gray-900">{money(row.totalMinor)}</p>
                <div className="divide-y divide-gray-100">
                  <Stat label="Pay for hours, classes and salary" value={money(row.basePayMinor)} />
                  <Stat label="Holiday pay" value={money(row.holidayPayMinor)} />
                  <Stat label="Employer costs" value={money(row.employerCostMinor)} />
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {currencies.map((currency) => (
        <div key={currency} className="space-y-3">
          {currencies.length > 1 ? <h3 className="text-sm font-semibold text-gray-700">{businessName.get(currency) ?? currency.toUpperCase()}</h3> : null}
          <div className="grid gap-4 lg:grid-cols-2">
            {view.people
              .filter((person) => person.currency === currency)
              .map((person) => (
                <PersonCard key={person.profileId} person={person} balance={balanceById.get(person.profileId)} />
              ))}
          </div>
        </div>
      ))}

      <p className="text-xs text-gray-500">
        Classes come from your timetable (cancelled classes are left out). Holiday builds up on hours worked since 1 January. Sick pay
        isn&apos;t added automatically. These figures are a guide for your accountant or payroll, not payslips.
      </p>

      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-2 p-4">
          <h3 className="font-semibold text-gray-900">Hours, holidays and sick days added this month</h3>
          {view.entries.length === 0 ? (
            <p className="text-sm text-gray-500">Nothing added yet.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {view.entries.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="text-gray-900">
                      {entry.personName}{" "}
                      <span className="ml-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{TIME_KIND_LABELS[entry.kind]}</span>
                    </p>
                    <p className="truncate text-xs text-gray-500">
                      {formatDayLabel(entry.date)}
                      {entry.hours > 0 ? ` · ${formatHours(entry.hours)}` : ""}
                      {entry.note ? ` · ${entry.note}` : ""}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Remove"
                    disabled={props.deletingId === entry.id}
                    onClick={() => props.onDeleteEntry(entry.id)}
                  >
                    <Trash2 className="h-4 w-4 text-gray-500" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
