"use client"

import { Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { formatMoneyMinor } from "@/lib/accountancy/money"
import { HOLIDAY_AVERAGE_WEEKS, PAY_TYPE_LABELS, TIME_KIND_LABELS, type HolidayBalance, type WagePersonMonth } from "@/lib/accountancy/wages"
import type { WageClassView, WageEntryView, WagesMonthView } from "@/lib/accountancy/wages-views"
import { formatDayLabel, formatHours } from "./wages-format"

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-gray-500">{label}</span>
      <span className={strong ? "font-semibold text-gray-900" : "text-right text-gray-800"}>{value}</span>
    </div>
  )
}

function HolidayLine({ person, balance }: { person: WagePersonMonth; balance: HolidayBalance | undefined }) {
  if (!balance) return null
  if (person.payType === "SALARY") {
    return (
      <p className="rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800">
        Holiday taken this year: <span className="font-semibold">{formatHours(balance.takenHours)}</span>. Salaried staff get a set amount
        of paid leave: at least 4 working weeks a year in Ireland, 5.6 weeks in the UK.
      </p>
    )
  }
  return (
    <p className="rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800">
      Holiday this year: built up {formatHours(balance.builtUpHours)} ({balance.accrualPercent}% of {formatHours(balance.hoursWorked)} worked),
      taken {formatHours(balance.takenHours)},{" "}
      <span className="font-semibold">
        {balance.leftHours < 0 ? `${formatHours(-balance.leftHours)} more taken than built up` : `${formatHours(balance.leftHours)} left`}
      </span>
    </p>
  )
}

function PersonCard(props: { person: WagePersonMonth; balance: HolidayBalance | undefined; classes: WageClassView[]; soFar: boolean }) {
  const { person, classes } = props
  const money = (minor: number) => formatMoneyMinor(minor, person.currency)
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="truncate font-semibold text-gray-900">{person.displayName}</h4>
            <p className="text-xs text-gray-500">{[person.role, PAY_TYPE_LABELS[person.payType]].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-lg font-semibold text-gray-900">{money(person.totalMinor)}</p>
            {props.soFar ? <p className="text-xs text-gray-500">so far</p> : null}
          </div>
        </div>
        <div className="grid gap-x-6 sm:grid-cols-2">
          <div className="divide-y divide-gray-100">
            <Stat label="Classes taught" value={person.classCount > 0 ? `${person.classCount} (${formatHours(person.classHours)})` : "None"} />
            <Stat label="Other hours worked" value={formatHours(person.otherHours)} />
            <Stat label="Holiday taken" value={formatHours(person.holidayHours)} />
            <Stat label="Sick days" value={String(person.sickDays)} />
            {person.unpaidLeaveHours > 0 ? <Stat label="Unpaid leave" value={formatHours(person.unpaidLeaveHours)} /> : null}
          </div>
          <div className="divide-y divide-gray-100">
            <Stat label={person.payType === "SALARY" ? "Salary" : "Pay for hours and classes"} value={money(person.basePayMinor)} />
            <Stat label="Holiday pay" value={person.payType === "SALARY" ? "In salary" : money(person.holidayPayMinor)} />
            <Stat label="Employer costs" value={money(person.employerCostMinor)} />
            <Stat label="Total cost" value={money(person.totalMinor)} strong />
          </div>
        </div>
        {person.unpaidLeaveDeductionMinor > 0 ? (
          <p className="text-xs text-gray-500">{money(person.unpaidLeaveDeductionMinor)} taken off their salary for unpaid leave.</p>
        ) : null}
        {person.holidayRateSource === "average" && person.holidayHours > 0 && person.holidayRateMinor !== null ? (
          <p className="text-xs text-gray-500">
            Holiday paid at {money(person.holidayRateMinor)} an hour: what they earned per class hour over the last {HOLIDAY_AVERAGE_WEEKS} weeks.
          </p>
        ) : null}
        <HolidayLine person={person} balance={props.balance} />
        {person.warnings.map((warning) => (
          <p key={warning} className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {warning}
          </p>
        ))}
        {classes.length > 0 ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-violet-700">Check the {classes.length === 1 ? "class" : `${classes.length} classes`} counted</summary>
            <ul className="mt-2 max-h-64 divide-y divide-gray-100 overflow-y-auto text-xs text-gray-600">
              {classes.map((item, index) => (
                <li key={`${item.date}-${item.time}-${index}`} className="flex justify-between gap-3 py-1.5">
                  <span className="min-w-0 truncate">
                    {formatDayLabel(item.date)} · {item.time}
                    {item.name ? ` · ${item.name}` : ""}
                  </span>
                  <span className="shrink-0">{formatHours(item.hours)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-gray-500">
              From your timetable. If one is wrong, change it on the timetable and this updates. Cancelled classes are left out.
            </p>
          </details>
        ) : null}
      </CardContent>
    </Card>
  )
}

function EntryList(props: {
  entries: WageEntryView[]
  busyId: string | null
  onEdit: (entry: WageEntryView) => void
  onDelete: (entry: WageEntryView) => void
}) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-2 p-4">
        <h3 className="font-semibold text-gray-900">Hours, holidays and time off added this month</h3>
        {props.entries.length === 0 ? (
          <p className="text-sm text-gray-500">
            Nothing added yet. Use &ldquo;Add hours or holiday&rdquo; for work outside classes, holidays, sick days and unpaid leave.
          </p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {props.entries.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <p className="text-gray-900">
                    {entry.personName}
                    <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{TIME_KIND_LABELS[entry.kind]}</span>
                  </p>
                  <p className="truncate text-xs text-gray-500">
                    {formatDayLabel(entry.date)}
                    {entry.hours > 0 ? ` · ${formatHours(entry.hours)}` : ""}
                    {entry.note ? ` · ${entry.note}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0">
                  <Button variant="ghost" size="sm" aria-label={`Change ${entry.personName}'s entry`} disabled={props.busyId === entry.id} onClick={() => props.onEdit(entry)}>
                    <Pencil className="h-4 w-4 text-gray-500" />
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Remove ${entry.personName}'s entry`} disabled={props.busyId === entry.id} onClick={() => props.onDelete(entry)}>
                    <Trash2 className="h-4 w-4 text-gray-500" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export function WagesMonthPanel(props: {
  view: WagesMonthView
  businesses: AccountingBusiness[]
  busyId: string | null
  onEditEntry: (entry: WageEntryView) => void
  onDeleteEntry: (entry: WageEntryView) => void
}) {
  const { view, businesses } = props
  const businessName = new Map(businesses.map((business) => [business.currency, business.name]))
  const nameOf = (currency: string) => businessName.get(currency) ?? currency.toUpperCase()
  const balanceById = new Map(view.balances.map((balance) => [balance.profileId, balance]))
  const classesById = new Map<string, WageClassView[]>()
  for (const item of view.classes) classesById.set(item.profileId, [...(classesById.get(item.profileId) ?? []), item])
  // Businesses in the usual order, then any other currency someone is paid in.
  const order = businesses.map((business) => business.currency)
  const rank = (currency: string) => (order.indexOf(currency) === -1 ? order.length : order.indexOf(currency))
  const currencies = [...new Set(view.people.map((person) => person.currency))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const soFar = view.month === view.today.slice(0, 7)
  const future = view.month > view.today.slice(0, 7)

  return (
    <div className="space-y-5">
      {view.people.length === 0 ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 text-sm text-gray-600">
            Nobody on your wages list was working this month. Check their start and last days under Staff below.
          </CardContent>
        </Card>
      ) : (
        <>
          {future ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">This month hasn&apos;t started yet, so no classes are counted.</p>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            {view.costs.map((row) => {
              const money = (minor: number) => formatMoneyMinor(minor, row.currency)
              return (
                <Card key={row.currency} className="border-0 shadow-sm">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="font-semibold text-gray-900">{nameOf(row.currency)}</h3>
                      <span className="text-xs text-gray-500">
                        {row.people} {row.people === 1 ? "person" : "people"} · {formatHours(row.hours)} worked
                      </span>
                    </div>
                    <p className="text-2xl font-bold text-gray-900">
                      {money(row.totalMinor)}
                      {soFar ? <span className="ml-2 text-sm font-normal text-gray-500">so far this month</span> : null}
                    </p>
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
              {currencies.length > 1 ? <h3 className="text-sm font-semibold text-gray-700">{nameOf(currency)}</h3> : null}
              <div className="grid gap-4 lg:grid-cols-2">
                {view.people
                  .filter((person) => person.currency === currency)
                  .map((person) => (
                    <PersonCard
                      key={person.profileId}
                      person={person}
                      balance={balanceById.get(person.profileId)}
                      classes={classesById.get(person.profileId) ?? []}
                      soFar={soFar}
                    />
                  ))}
              </div>
            </div>
          ))}
        </>
      )}

      <EntryList entries={view.entries} busyId={props.busyId} onEdit={props.onEditEntry} onDelete={props.onDeleteEntry} />
    </div>
  )
}
