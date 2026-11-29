"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangle, ChevronDown, ChevronUp, PiggyBank } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

// Reports > Utilisation: profit per class, weakest first. Loads on its own when the Utilisation
// tab is open (its own request, so the rest of Reports is unchanged). The money rules are in
// src/lib/reporting/profit-per-class.ts.

type Row = {
  key: string
  label: string
  detail?: string
  classes: number
  fillPercent: number
  moneyIn: number
  instructorCost: number
  runningCost: number
  profit: number
  marginPercent: number | null
  isLoss: boolean
}

type ProfitReport = {
  currency: string
  totals: Row
  byClassType: Row[]
  bySlot: Row[]
  byInstructor: Row[]
  byLocation: Row[]
  classes: Row[]
  classCount: number
  runningCosts: { total: number; unshared: number; anythingEntered: boolean }
  instructorsWithoutPay: Array<{ teacherId: string; name: string; classes: number }>
  accountingOn: boolean
}

const GROUPS = [
  { key: "byClassType", label: "Class type" },
  { key: "bySlot", label: "Day and time" },
  { key: "byInstructor", label: "Instructor" },
  { key: "byLocation", label: "Location" },
  { key: "classes", label: "Each class" },
] as const

type GroupKey = (typeof GROUPS)[number]["key"]

const PAY_TYPES = [
  { value: "PER_CLASS", label: "per class" },
  { value: "PER_HOUR", label: "per hour" },
  { value: "PER_STUDENT", label: "per person who came" },
] as const

const SHORT_LIST = 10

function money(amount: number, currency: string) {
  // Whole pounds/euro from 100 up and for round amounts, cents otherwise: "€652", "€75", "€9.81".
  const digits = Math.abs(amount) >= 100 || Math.round(amount * 100) % 100 === 0 ? 0 : 2
  try {
    return new Intl.NumberFormat("en-IE", {
      style: "currency",
      currency: (currency || "eur").toUpperCase(),
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
    }).format(amount)
  } catch {
    return `${currency.toUpperCase()} ${amount.toFixed(2)}`
  }
}

function margin(row: Row) {
  return row.marginPercent === null ? "–" : `${row.marginPercent}%`
}

function ProfitText({ row, currency, className = "" }: { row: Row; currency: string; className?: string }) {
  return (
    <span className={`whitespace-nowrap font-semibold tabular-nums ${row.isLoss ? "text-red-600" : "text-emerald-700"} ${className}`}>
      {money(row.profit, currency)}
    </span>
  )
}

function LossTag() {
  return <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">Loss</span>
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function PayRateForm({
  teachers,
  currency,
  payRateApiBase,
  onSaved,
}: {
  teachers: ProfitReport["instructorsWithoutPay"]
  currency: string
  payRateApiBase: string
  onSaved: () => void
}) {
  const [values, setValues] = useState<Record<string, { type: string; rate: string }>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const save = async (teacherId: string) => {
    const value = values[teacherId] ?? { type: "PER_CLASS", rate: "" }
    const rate = Number(String(value.rate).replace(",", "."))
    if (!Number.isFinite(rate) || rate <= 0) {
      setError("Type an amount, for example 30.")
      return
    }
    setSaving(teacherId)
    setError(null)
    try {
      const response = await fetch(`${payRateApiBase}/${encodeURIComponent(teacherId)}/pay-rate`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: value.type, rate, currency: currency.toUpperCase(), classTypeRates: null }),
      })
      if (!response.ok) throw new Error(String(response.status))
      onSaved()
    } catch {
      setError("That didn't save. Please try again.")
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="mt-3 space-y-2">
      {teachers.map((teacher) => {
        const value = values[teacher.teacherId] ?? { type: "PER_CLASS", rate: "" }
        return (
          <div key={teacher.teacherId} className="flex flex-wrap items-center gap-2 rounded-md bg-white p-2">
            <span className="min-w-[8rem] flex-1 text-sm font-medium text-gray-900">
              {teacher.name}
              <span className="ml-1 font-normal text-gray-500">({teacher.classes} classes)</span>
            </span>
            <span className="text-sm text-gray-500">{currency.toUpperCase()}</span>
            <input
              inputMode="decimal"
              aria-label={`Pay for ${teacher.name}`}
              className="h-9 w-20 rounded-md border border-gray-200 px-2 text-sm"
              placeholder="30"
              value={value.rate}
              onChange={(event) => setValues((current) => ({ ...current, [teacher.teacherId]: { ...value, rate: event.target.value } }))}
            />
            <select
              aria-label={`How ${teacher.name} is paid`}
              className="h-9 rounded-md border border-gray-200 bg-white px-2 text-sm"
              value={value.type}
              onChange={(event) => setValues((current) => ({ ...current, [teacher.teacherId]: { ...value, type: event.target.value } }))}
            >
              {PAY_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
            <Button size="sm" onClick={() => save(teacher.teacherId)} disabled={saving !== null}>
              {saving === teacher.teacherId ? "Saving…" : "Save"}
            </Button>
          </div>
        )
      })}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <p className="text-xs text-amber-800">This is saved as the pay rate on their instructor profile. If you later set their pay in Accounting › Wages, that is used instead.</p>
    </div>
  )
}

export function ProfitPerClassCard({
  apiPath,
  query,
  currency,
  active,
  accountingHref,
  payRateApiBase,
}: {
  /** "/api/studio/reports/profit" (the demo copy uses its own). */
  apiPath: string
  /** The Reports period and location, as the main report asks for them. */
  query: string
  /** The money shown on the rest of the page. */
  currency: string
  /** Only loads while the Utilisation tab is open. */
  active: boolean
  accountingHref: string
  /** Where instructor pay rates are saved; editing is only offered for the studio itself. */
  payRateApiBase: string
}) {
  const editable = apiPath.startsWith("/api/studio/")
  const [report, setReport] = useState<ProfitReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [group, setGroup] = useState<GroupKey>("byClassType")
  const [showAll, setShowAll] = useState(false)
  const [showPayForm, setShowPayForm] = useState(false)
  const [showHow, setShowHow] = useState(false)
  const loadedKey = useRef<string | null>(null)
  const requestKey = `${query}|${currency}`

  const load = useCallback(
    async (fresh: boolean, signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams(query)
        if (currency) params.set("currency", currency)
        if (fresh) params.set("fresh", "1")
        const response = await fetch(`${apiPath}?${params.toString()}`, { signal, cache: "no-store" })
        if (!response.ok) throw new Error(String(response.status))
        const data = (await response.json()) as ProfitReport
        if (signal?.aborted) return
        setReport(data)
        loadedKey.current = requestKey
      } catch (caught) {
        if (signal?.aborted || (caught instanceof DOMException && caught.name === "AbortError")) return
        setError("Profit per class couldn't load just now.")
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [apiPath, query, currency, requestKey]
  )

  useEffect(() => {
    if (!active || loadedKey.current === requestKey) return
    const controller = new AbortController()
    void load(false, controller.signal)
    return () => controller.abort()
  }, [active, requestKey, load])

  useEffect(() => setShowAll(false), [group, requestKey])

  const rows = useMemo(() => (report ? report[group] : []), [report, group])
  const shown = showAll ? rows : rows.slice(0, SHORT_LIST)
  const lossCount = rows.filter((row) => row.isLoss).length
  const cur = report?.currency || currency || "eur"
  const noCosts = Boolean(report && report.runningCosts.total <= 0)

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-violet-50 p-2">
            <PiggyBank className="h-5 w-5 text-violet-600" />
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-gray-900">Profit per class</h3>
            <p className="text-sm text-gray-500">Which classes make money and which don&apos;t, weakest first.</p>
          </div>
        </div>

        {loading && !report ? <p className="text-sm text-gray-500">Working out profit for each class…</p> : null}
        {error ? (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void load(true)}>
              Try again
            </Button>
          </div>
        ) : null}

        {report && report.classCount === 0 ? (
          <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">No classes ran in these dates.</p>
        ) : null}

        {report && report.classCount > 0 ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <div className="rounded-lg bg-gray-50 p-3">
                <p className="text-xs text-gray-500">Money in</p>
                <p className="text-lg font-bold tabular-nums text-gray-900">{money(report.totals.moneyIn, cur)}</p>
              </div>
              <div className="rounded-lg bg-gray-50 p-3">
                <p className="text-xs text-gray-500">Instructor pay</p>
                <p className="text-lg font-bold tabular-nums text-gray-900">{money(report.totals.instructorCost, cur)}</p>
              </div>
              <div className="rounded-lg bg-gray-50 p-3">
                <p className="text-xs text-gray-500">Running costs</p>
                <p className="text-lg font-bold tabular-nums text-gray-900">{noCosts ? "Not added" : money(report.totals.runningCost, cur)}</p>
              </div>
              <div className={`rounded-lg p-3 ${report.totals.isLoss ? "bg-red-50" : "bg-emerald-50"}`}>
                <p className="text-xs text-gray-500">{noCosts ? "Profit before running costs" : "Profit"}</p>
                <p className={`text-lg font-bold tabular-nums ${report.totals.isLoss ? "text-red-600" : "text-emerald-700"}`}>
                  {money(report.totals.profit, cur)}
                  <span className="ml-1 text-xs font-medium text-gray-500">{margin(report.totals)}</span>
                </p>
              </div>
              <div className="col-span-2 rounded-lg bg-gray-50 p-3 lg:col-span-1">
                <p className="text-xs text-gray-500">Classes run</p>
                <p className="text-lg font-bold tabular-nums text-gray-900">
                  {report.classCount}
                  <span className="ml-1 text-xs font-medium text-gray-500">{report.totals.fillPercent}% full on average</span>
                </p>
              </div>
            </div>

            {noCosts ? (
              <Notice>
                {report.accountingOn ? (
                  <>
                    Add your costs in Accounting (rent, bills and so on) to see profit after running costs.{" "}
                    {editable ? (
                      <Link href={accountingHref} className="font-semibold text-amber-900 underline">
                        Add costs
                      </Link>
                    ) : null}
                  </>
                ) : (
                  <>Running costs (rent, bills and so on) come from Accounting, which isn&apos;t switched on for your studio yet. Ask us and we&apos;ll turn it on.</>
                )}
              </Notice>
            ) : null}

            {report.instructorsWithoutPay.length > 0 ? (
              <Notice>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    No pay is set for {report.instructorsWithoutPay.map((teacher) => teacher.name).join(", ")}, (not in Accounting › Wages, their profile or Payroll), so their classes show no instructor pay.
                  </span>
                  {editable ? (
                    <Button variant="outline" size="sm" className="bg-white" onClick={() => setShowPayForm((value) => !value)}>
                      {showPayForm ? "Close" : "Set pay"}
                    </Button>
                  ) : null}
                </div>
                {editable && showPayForm ? (
                  <PayRateForm
                    teachers={report.instructorsWithoutPay}
                    currency={cur}
                    payRateApiBase={payRateApiBase}
                    onSaved={() => {
                      setShowPayForm(false)
                      void load(true)
                    }}
                  />
                ) : null}
              </Notice>
            ) : null}

            {report.runningCosts.unshared > 0 ? (
              <Notice>
                {money(report.runningCosts.unshared, cur)} of costs belong to a location with no classes in these dates, so they aren&apos;t shared out below.
              </Notice>
            ) : null}

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Group profit by">
              {GROUPS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={group === option.key}
                  onClick={() => setGroup(option.key)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                    group === option.key ? "bg-violet-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <p className="text-sm text-gray-500">
              {lossCount > 0
                ? `${lossCount} of ${rows.length} ${lossCount === 1 ? "is" : "are"} losing money${group === "classes" && report.classCount > rows.length ? ` (weakest ${rows.length} classes shown)` : ""}.`
                : `None of these are losing money.`}
            </p>

            {/* Wide screens: a table. */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-left text-xs text-gray-500">
                    <th className="py-2 pr-3 font-medium">{GROUPS.find((option) => option.key === group)?.label}</th>
                    <th className="px-2 py-2 text-right font-medium">Classes</th>
                    <th className="px-2 py-2 text-right font-medium">Fill</th>
                    <th className="px-2 py-2 text-right font-medium">Money in</th>
                    <th className="px-2 py-2 text-right font-medium">Instructor</th>
                    <th className="px-2 py-2 text-right font-medium">Running costs</th>
                    <th className="px-2 py-2 text-right font-medium">Profit</th>
                    <th className="py-2 pl-2 text-right font-medium">Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr key={row.key} className={`border-b border-gray-50 ${row.isLoss ? "bg-red-50/60" : ""}`}>
                      <td className="py-2 pr-3">
                        <span className="font-medium text-gray-900">{row.label}</span>
                        {row.isLoss ? <LossTag /> : null}
                        {row.detail ? <p className="text-xs text-gray-500">{row.detail}</p> : null}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-gray-700">{row.classes}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-gray-700">{row.fillPercent}%</td>
                      <td className="px-2 py-2 text-right tabular-nums text-gray-700">{money(row.moneyIn, cur)}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-gray-700">{money(row.instructorCost, cur)}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-gray-700">{money(row.runningCost, cur)}</td>
                      <td className="px-2 py-2 text-right">
                        <ProfitText row={row} currency={cur} />
                      </td>
                      <td className={`py-2 pl-2 text-right tabular-nums ${row.isLoss ? "text-red-600" : "text-gray-700"}`}>{margin(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phones: one card per row. */}
            <div className="space-y-2 sm:hidden">
              {shown.map((row) => (
                <div key={row.key} className={`rounded-lg border p-3 ${row.isLoss ? "border-red-200 bg-red-50/60" : "border-gray-100"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">
                        {row.label}
                        {row.isLoss ? <LossTag /> : null}
                      </p>
                      {row.detail ? <p className="text-xs text-gray-500">{row.detail}</p> : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <ProfitText row={row} currency={cur} />
                      {row.marginPercent !== null ? <p className="whitespace-nowrap text-xs text-gray-500">{row.marginPercent}% margin</p> : null}
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-gray-600">
                    {row.classes} {row.classes === 1 ? "class" : "classes"} · {row.fillPercent}% full · in {money(row.moneyIn, cur)} · instructor{" "}
                    {money(row.instructorCost, cur)} · costs {money(row.runningCost, cur)}
                  </p>
                </div>
              ))}
            </div>

            {rows.length > SHORT_LIST ? (
              <Button variant="outline" size="sm" onClick={() => setShowAll((value) => !value)}>
                {showAll ? "Show fewer" : `Show all ${rows.length}`}
              </Button>
            ) : null}

            <div className="border-t border-gray-100 pt-3">
              <button
                type="button"
                className="flex items-center gap-1 text-sm font-medium text-violet-700"
                onClick={() => setShowHow((value) => !value)}
                aria-expanded={showHow}
              >
                How this is worked out
                {showHow ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              <p className="mt-1 text-xs text-gray-500">
                Money in is what each place was worth when the class ran, so it won&apos;t match Revenue, which counts money on the day it was paid.
              </p>
              {showHow ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-gray-600">
                  <li>Drop-ins: the price paid, less any refund.</li>
                  <li>Class packs and intro offers: the price divided by the classes in it (a 10-class pack for €150 is €15 a class).</li>
                  <li>Memberships: each month&apos;s price shared across the classes booked with it.</li>
                  <li>Free places count as nothing. A cancelled booking only counts if you kept the money.</li>
                  <li>Instructor pay: Accounting › Wages first; if they aren&apos;t there, the pay rate on their instructor profile; if not, the hourly rate in Employees › Payroll.</li>
                  <li>
                    Running costs: your costs in Accounting for these dates (rent, bills, finance and so on), shared out by class hour at each location.
                    Wages entered as costs are left out so pay isn&apos;t counted twice, and so are tax payments.
                  </li>
                  <li>Classes cancelled by the studio aren&apos;t counted. Amounts include VAT.</li>
                </ul>
              ) : null}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
