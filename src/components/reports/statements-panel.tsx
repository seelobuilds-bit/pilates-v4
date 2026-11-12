"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Download, Loader2, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { type StatementPeriod, statementCards, statementFileBusinessKey, statementFileHref } from "@/lib/reporting/statement-links"

// The sales statements for the studio's accountant, all in one place: pick one month or a whole
// year, see each business's figures, then print them or download the spreadsheet file.
// Used by Reports > Accountancy > Statements, by Reports > Sales reports for your accountant
// (studios without Accountancy) and by the demo; each passes its own API path.

type Money = { count: number; amount: string }
type Vat = { ratePercent: number; amount: string; exVat: string } | null
type Business = { key: string; name: string; currency: string }
type Option = { value: string; label: string }

type MonthCurrency = {
  currency: string
  name: string
  sales: Money
  refunds: Money
  net: string
  inStudio: Money
  vat: Vat
  paidInto: Array<{ label: string; kind: string; count: number; net: string }>
  business?: { key: string; name: string } | null
}

type MonthResponse = {
  month: string
  monthLabel: string
  isCurrentMonth: boolean
  basis: string
  feesNote: string
  availableMonths: Option[]
  businesses?: Business[]
  currencies: MonthCurrency[]
  transactionCount: number
  warnings: string[]
}

type YearFigures = { sales: Money; refunds: Money; net: string; vat: Vat }

type YearCurrency = {
  currency: string
  name: string
  business: { key: string; name: string } | null
  months: Array<YearFigures & { month: string; monthLabel: string }>
  total: YearFigures
}

type YearResponse = {
  from: string
  periodLabel: string
  notOverNote: string | null
  availableStarts: Option[]
  businesses: Business[]
  currencies: YearCurrency[]
  warnings: string[]
}

type Period = "month" | "year"
type LoadState<T> = { data: T | null; loading: boolean; error: string | null }

const count = (value: number) => value.toLocaleString("en-GB")

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1.5 tabular-nums ${strong ? "border-t border-gray-200 pt-2.5 font-semibold text-gray-900" : ""}`}>
      <span className={strong ? "text-gray-900" : "text-gray-600"}>{label}</span>
      <span className={muted ? "text-sm italic text-gray-500" : "text-gray-900"}>{value}</span>
    </div>
  )
}

function VatRows({ vat }: { vat: Vat }) {
  return vat ? (
    <>
      <Row label={`VAT included at ${vat.ratePercent}%`} value={vat.amount} />
      <Row label="Sales before VAT" value={vat.exVat} />
    </>
  ) : (
    <Row label="VAT" value="Not set up yet" muted />
  )
}

function FileButtons({ printHref, sheetHref, printLabel }: { printHref: string; sheetHref: string; printLabel: string }) {
  return (
    <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
      <Button asChild size="sm" className="h-10 bg-violet-600 hover:bg-violet-700">
        <a href={printHref} target="_blank" rel="noopener">
          <Printer className="mr-2 h-4 w-4" />
          {printLabel}
        </a>
      </Button>
      <Button asChild size="sm" variant="outline" className="h-10 bg-white">
        <a href={sheetHref} download>
          <Download className="mr-2 h-4 w-4" />
          Spreadsheet
        </a>
      </Button>
    </div>
  )
}

export function StatementsPanel({ apiPath }: { apiPath: string }) {
  const [period, setPeriod] = useState<Period>("month")
  // Each view keeps its own figures, spinner and error, so a slow or failed request for one
  // never shows up on the other. Only the newest request for a view is allowed to answer.
  const [monthState, setMonthState] = useState<LoadState<MonthResponse>>({ data: null, loading: true, error: null })
  const [yearState, setYearState] = useState<LoadState<YearResponse>>({ data: null, loading: false, error: null })
  const monthRequest = useRef(0)
  const yearRequest = useRef(0)

  const loadMonth = useCallback(
    async (month: string | null) => {
      const request = ++monthRequest.current
      setMonthState((current) => ({ ...current, loading: true, error: null }))
      let data: MonthResponse | null = null
      let error: string | null = null
      try {
        const res = await fetch(`${apiPath}${month ? `?month=${encodeURIComponent(month)}` : ""}`, { cache: "no-store" })
        const body = await res.json().catch(() => null)
        if (res.ok && body) data = body as MonthResponse
        else error = body?.error || "Could not load the statement. Please try again."
      } catch {
        error = "Could not load the statement. Please check your connection and try again."
      }
      if (request !== monthRequest.current) return
      setMonthState((current) => ({ data: data ?? current.data, loading: false, error }))
    },
    [apiPath]
  )

  const loadYear = useCallback(
    async (from: string | null) => {
      const request = ++yearRequest.current
      setYearState((current) => ({ ...current, loading: true, error: null }))
      let data: YearResponse | null = null
      let error: string | null = null
      try {
        const res = await fetch(`${apiPath}?period=year${from ? `&from=${encodeURIComponent(from)}` : ""}`, { cache: "no-store" })
        const body = await res.json().catch(() => null)
        if (res.ok && body) data = body as YearResponse
        else error = body?.error || "Could not load the yearly statement. Please try again."
      } catch {
        error = "Could not load the yearly statement. Please check your connection and try again."
      }
      if (request !== yearRequest.current) return
      setYearState((current) => ({ data: data ?? current.data, loading: false, error }))
    },
    [apiPath]
  )

  useEffect(() => {
    void loadMonth(null)
  }, [loadMonth])

  const monthData = monthState.data
  const yearData = yearState.data
  const { loading, error } = period === "month" ? monthState : yearState

  const choosePeriod = (next: Period) => {
    setPeriod(next)
    // The year is only fetched the first time it is asked for; after that it stays on screen.
    if (next === "year" && !yearData && !yearState.loading) void loadYear(null)
  }
  const tryAgain = () => (period === "month" ? void loadMonth(monthData?.month ?? null) : void loadYear(yearData?.from ?? null))

  // Files are only offered once the figures on screen have loaded, so a file always matches them.
  const filePeriod: StatementPeriod | null =
    period === "month" ? (monthData ? { kind: "month", month: monthData.month } : null) : yearData ? { kind: "year", from: yearData.from } : null
  const fileHref = (format: "print" | "csv", businessKey: string | null) =>
    filePeriod ? statementFileHref({ apiPath, period: filePeriod, format, businessKey }) : "#"

  const showing = period === "month" ? monthData : yearData
  const cards =
    period === "month"
      ? statementCards(monthData?.businesses ?? [], monthData?.currencies ?? [])
      : statementCards(yearData?.businesses ?? [], yearData?.currencies ?? [])
  const warnings = (period === "month" ? monthData?.warnings : yearData?.warnings) ?? []
  const notOverNote =
    period === "month"
      ? monthData?.isCurrentMonth
        ? `${monthData.monthLabel} is not over yet, so these figures will still change.`
        : null
      : yearData?.notOverNote ?? null
  const vatMissing =
    period === "month" ? (monthData?.currencies ?? []).some((totals) => !totals.vat) : (yearData?.currencies ?? []).some((totals) => !totals.total.vat)

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="inline-flex w-full rounded-lg border border-gray-200 bg-white p-1 sm:w-auto" role="group" aria-label="Statement for">
          {(["month", "year"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={period === option}
              onClick={() => choosePeriod(option)}
              className={`h-10 flex-1 rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:flex-none ${
                period === option ? "bg-violet-600 text-white" : "text-gray-600 hover:bg-gray-50"
              }`}
            >
              {option === "month" ? "One month" : "A whole year"}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500">{period === "month" ? "Month" : "12 months from"}</span>
          {period === "month" ? (
            <Select value={monthData?.month} onValueChange={(value) => void loadMonth(value)} disabled={!monthData}>
              <SelectTrigger className="h-10 w-full bg-white sm:w-[210px]" aria-label="Month">
                <SelectValue placeholder="Month" />
              </SelectTrigger>
              <SelectContent>
                {(monthData?.availableMonths ?? []).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Select value={yearData?.from} onValueChange={(value) => void loadYear(value)} disabled={!yearData}>
              <SelectTrigger className="h-10 w-full bg-white sm:w-[210px]" aria-label="12 months from">
                <SelectValue placeholder="Start month" />
              </SelectTrigger>
              <SelectContent>
                {(yearData?.availableStarts ?? []).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {error ? (
        <div className="flex flex-col gap-2 rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <span>{error}</span>
          <Button type="button" size="sm" variant="outline" className="h-9 shrink-0 bg-white" onClick={tryAgain}>
            Try again
          </Button>
        </div>
      ) : null}

      {loading && !showing ? (
        <div className="flex justify-center py-12" role="status" aria-label="Loading the statement">
          <Loader2 className="h-7 w-7 animate-spin text-violet-600" />
        </div>
      ) : null}

      {showing ? (
        <div className={`space-y-4 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {period === "year" && yearData ? <p className="text-sm font-medium text-gray-900">{yearData.periodLabel}</p> : null}
          {notOverNote ? <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">{notOverNote}</p> : null}

          {cards.length === 0 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6 text-sm text-gray-600">
                No sales or refunds were recorded {period === "month" ? `in ${monthData?.monthLabel}` : "in these months"}.
              </CardContent>
            </Card>
          ) : (
            <div className={`grid gap-4 ${cards.length > 1 ? "md:grid-cols-2" : ""}`}>
              {cards.map((card) => {
                const monthTotals = period === "month" ? monthData?.currencies.find((totals) => totals.currency === card.currency) : undefined
                const yearTotals = period === "year" ? yearData?.currencies.find((totals) => totals.currency === card.currency) : undefined
                return (
                  <Card key={card.id} className="border-0 shadow-sm">
                    <CardContent className="p-5">
                      <h3 className="mb-2 font-semibold text-gray-900">{card.title}</h3>

                      {period === "month" ? (
                        monthTotals ? (
                          <>
                            <Row label={`Sales (${count(monthTotals.sales.count)})`} value={monthTotals.sales.amount} />
                            <Row label={`Refunds (${count(monthTotals.refunds.count)})`} value={monthTotals.refunds.amount} />
                            <Row label="Sales after refunds" value={monthTotals.net} strong />
                            <VatRows vat={monthTotals.vat} />
                            <div className="mt-3 border-t border-dashed border-gray-200 pt-3">
                              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Where it was paid</p>
                              {monthTotals.paidInto.map((place) => (
                                <div key={place.label} className="flex items-baseline justify-between gap-4 py-1 text-sm tabular-nums">
                                  <span className="text-gray-600">{place.label}</span>
                                  <span className="text-gray-900">{place.net}</span>
                                </div>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="py-2 text-sm text-gray-500">No sales or refunds in {monthData?.monthLabel}.</p>
                        )
                      ) : yearTotals ? (
                        <>
                          <div className="divide-y divide-gray-100 text-sm">
                            {yearTotals.months.map((row) => (
                              <div key={row.month} className="flex items-baseline justify-between gap-4 py-1.5 tabular-nums">
                                <span className="text-gray-600">{row.monthLabel}</span>
                                <span className="text-gray-900">{row.net}</span>
                              </div>
                            ))}
                          </div>
                          <Row label="Sales after refunds, whole year" value={yearTotals.total.net} strong />
                          <VatRows vat={yearTotals.total.vat} />
                        </>
                      ) : (
                        <p className="py-2 text-sm text-gray-500">No sales or refunds in these months.</p>
                      )}

                      <FileButtons
                        printHref={fileHref("print", statementFileBusinessKey(cards, card))}
                        sheetHref={fileHref("csv", statementFileBusinessKey(cards, card))}
                        printLabel={period === "month" ? "Print statement" : "Print yearly statement"}
                      />
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}

          {cards.length > 1 ? (
            <p className="text-sm text-gray-600">
              Need both in one file?{" "}
              <a
                className="font-medium text-violet-700 hover:text-violet-800"
                href={fileHref("print", null)}
                target="_blank"
                rel="noopener"
              >
                Print all businesses
              </a>{" "}
              or{" "}
              <a
                className="font-medium text-violet-700 hover:text-violet-800"
                href={fileHref("csv", null)}
                download
              >
                download one spreadsheet
              </a>
              .
            </p>
          ) : null}

          <div className="space-y-1 rounded-lg border border-gray-200 bg-white p-4 text-xs text-gray-500">
            {monthData ? <p>{monthData.basis}</p> : null}
            {monthData ? <p>{monthData.feesNote} The spreadsheet lists every sale and refund with its date, amount and payment reference.</p> : null}
            {vatMissing ? <p>VAT is not set up yet. Once your accountant confirms your VAT rate, ask CURRENT to add it and it will show here.</p> : null}
            {warnings.length > 0 ? <p className="text-amber-800">Please check: {warnings.join(" ")}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
