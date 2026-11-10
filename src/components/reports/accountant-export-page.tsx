"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, CalendarRange, Download, Loader2, Printer, Info } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

// Reports > Sales reports for your accountant: the yearly report and the monthly export
// (RRF-038). Shared by the studio dashboard and the demo; each passes its own API path.

type ExportCurrency = {
  currency: string
  name: string
  sales: { count: number; amount: string }
  refunds: { count: number; amount: string }
  net: string
  inStudio: { count: number; amount: string }
  vat: { ratePercent: number; amount: string; exVat: string } | null
  paidInto: Array<{ label: string; kind: string; count: number; net: string }>
  /** The business that takes money in this currency; each has its own statement. */
  business?: { key: string; name: string } | null
}

type ExportResponse = {
  studioName: string
  month: string
  monthLabel: string
  isCurrentMonth: boolean
  timeZone: string
  basis: string
  feesNote: string
  availableMonths: Array<{ value: string; label: string }>
  businesses?: Array<{ key: string; name: string; currency: string }>
  currencies: ExportCurrency[]
  transactionCount: number
  warnings: string[]
}

const count = (value: number) => value.toLocaleString("en-GB")

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1.5 tabular-nums ${strong ? "border-t border-gray-200 pt-2.5 font-semibold text-gray-900" : ""}`}>
      <span className={strong ? "text-gray-900" : "text-gray-600"}>{label}</span>
      <span className={muted ? "text-sm italic text-gray-500" : "text-gray-900"}>{value}</span>
    </div>
  )
}

type YearResponse = {
  from: string
  to: string
  periodLabel: string
  isComplete: boolean
  notOverNote: string | null
  availableStarts: Array<{ value: string; label: string }>
  businesses: Array<{ key: string; name: string; currency: string }>
  currencies: Array<{ currency: string; name: string; business: { key: string; name: string } | null; total: { net: string } }>
}

// The yearly report: 12 months in a row from the month the owner picks (January by default),
// printed or downloaded for all businesses together or one business at a time.
function YearlyReportCard({ apiPath }: { apiPath: string }) {
  const [year, setYear] = useState<YearResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (from: string | null) => {
      setLoading(true)
      setError(null)
      try {
        const query = from ? `&from=${encodeURIComponent(from)}` : ""
        const res = await fetch(`${apiPath}?period=year${query}`, { cache: "no-store" })
        const body = await res.json().catch(() => null)
        if (!res.ok || !body) {
          setError(body?.error || "Could not load the yearly report. Please try again.")
          return
        }
        setYear(body as YearResponse)
      } catch {
        setError("Could not load the yearly report. Please check your connection and try again.")
      } finally {
        setLoading(false)
      }
    },
    [apiPath]
  )

  useEffect(() => {
    void load(null)
  }, [load])

  const fileHref = (format: "print" | "csv", businessKey?: string) =>
    `${apiPath}?period=year&from=${encodeURIComponent(year?.from ?? "")}${businessKey ? `&business=${encodeURIComponent(businessKey)}` : ""}&format=${format}`
  const netFor = (currency: string) => year?.currencies.find((totals) => totals.currency === currency)?.total.net ?? null
  const businesses = year?.businesses ?? []
  const several = businesses.length > 1

  return (
    <Card className="border border-violet-100 shadow-sm">
      <CardContent className={`space-y-4 p-5 ${loading && year ? "opacity-60" : ""}`} aria-busy={loading}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
              <CalendarRange className="h-5 w-5 text-violet-600" />
              Yearly report
            </h2>
            <p className="max-w-xl text-sm text-gray-500">
              Every month&apos;s sales, refunds and VAT for a whole year, with the total for the year. Pick the month your
              accountant&apos;s year starts.
              {several ? " Each business has its own yearly statement for its own accountant." : ""}
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-gray-500">12 months from</span>
            <Select value={year?.from} onValueChange={(value) => void load(value)} disabled={!year}>
              <SelectTrigger className="w-full bg-white sm:w-[190px]" aria-label="12 months from">
                <SelectValue placeholder="Start month" />
              </SelectTrigger>
              <SelectContent>
                {(year?.availableStarts ?? []).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {error ? <p className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p> : null}
        {loading && !year ? <Loader2 className="h-5 w-5 animate-spin text-violet-600" /> : null}

        {year ? (
          <>
            <p className="text-sm font-medium text-gray-900">{year.periodLabel}</p>
            {year.notOverNote ? (
              <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">{year.notOverNote}</p>
            ) : null}

            {several ? (
              <div className="space-y-3">
                <Button asChild className="bg-violet-600 hover:bg-violet-700">
                  <a href={fileHref("print")} target="_blank" rel="noopener">
                    <Printer className="mr-2 h-4 w-4" />
                    Print all businesses
                  </a>
                </Button>
                <div className="grid gap-3 md:grid-cols-2">
                  {businesses.map((business) => (
                    <div key={business.key} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium text-gray-900">{business.name}</span>
                        <span className="text-sm tabular-nums text-gray-600">{netFor(business.currency) ?? "No sales"}</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button asChild size="sm" className="bg-violet-600 hover:bg-violet-700">
                          <a href={fileHref("print", business.key)} target="_blank" rel="noopener">
                            <Printer className="mr-2 h-4 w-4" />
                            Yearly statement for {business.name}
                          </a>
                        </Button>
                        <Button asChild size="sm" variant="outline" className="bg-white">
                          <a href={fileHref("csv", business.key)} download>
                            <Download className="mr-2 h-4 w-4" />
                            CSV
                          </a>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-gray-500">The amount next to each business is its net sales for these months.</p>
              </div>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Button asChild className="bg-violet-600 hover:bg-violet-700">
                  <a href={fileHref("print")} target="_blank" rel="noopener">
                    <Printer className="mr-2 h-4 w-4" />
                    Print or save as PDF
                  </a>
                </Button>
                <Button asChild variant="outline" className="bg-white">
                  <a href={fileHref("csv")} download>
                    <Download className="mr-2 h-4 w-4" />
                    Download CSV
                  </a>
                </Button>
                {year.currencies.length === 0 ? (
                  <span className="text-sm text-gray-500">No sales or refunds in these months.</span>
                ) : null}
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function AccountantExportPage({ apiPath, backHref }: { apiPath: string; backHref: string }) {
  const [month, setMonth] = useState<string | null>(null)
  const [data, setData] = useState<ExportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (requestedMonth: string | null) => {
      setLoading(true)
      setError(null)
      try {
        const query = requestedMonth ? `?month=${encodeURIComponent(requestedMonth)}` : ""
        const res = await fetch(`${apiPath}${query}`, { cache: "no-store" })
        const body = await res.json().catch(() => null)
        if (!res.ok || !body) {
          setError(body?.error || "Could not load the export. Please try again.")
          return
        }
        setData(body as ExportResponse)
        setMonth((body as ExportResponse).month)
      } catch {
        setError("Could not load the export. Please check your connection and try again.")
      } finally {
        setLoading(false)
      }
    },
    [apiPath]
  )

  useEffect(() => {
    void load(null)
  }, [load])

  const fileQuery = month ? `month=${encodeURIComponent(month)}&` : ""

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to reports
        </Link>

        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-gray-900">Sales reports for your accountant</h1>
          <p className="max-w-2xl text-sm text-gray-500">
            Sales, refunds and where the money was paid into, for a whole year or for one month. Print them or download them as
            spreadsheet files.
          </p>
        </div>

        <YearlyReportCard apiPath={apiPath} />

        <div className="flex flex-col gap-4 border-t border-gray-200 pt-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-gray-900">Monthly export</h2>
            <p className="max-w-xl text-sm text-gray-500">
              Sales, refunds and where the money was paid into, for one month. Download it as a spreadsheet file or print it.
              {(data?.businesses?.length ?? 0) > 1
                ? " Each of your businesses also has its own statement, so each set of accounts gets only its own sales."
                : ""}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select value={month ?? undefined} onValueChange={(value) => void load(value)} disabled={!data}>
              <SelectTrigger className="w-full bg-white sm:w-[190px]" aria-label="Month">
                <SelectValue placeholder="Month" />
              </SelectTrigger>
              <SelectContent>
                {(data?.availableMonths ?? []).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button asChild variant="outline" className="bg-white" disabled={!month}>
              <a href={`${apiPath}?${fileQuery}format=csv`} download>
                <Download className="mr-2 h-4 w-4" />
                Download CSV
              </a>
            </Button>
            <Button asChild className="bg-violet-600 hover:bg-violet-700" disabled={!month}>
              <a href={`${apiPath}?${fileQuery}format=print`} target="_blank" rel="noopener">
                <Printer className="mr-2 h-4 w-4" />
                Print or save as PDF
              </a>
            </Button>
          </div>
        </div>

        {error ? (
          <Card className="border border-red-200 bg-red-50">
            <CardContent className="p-4 text-sm text-red-700">{error}</CardContent>
          </Card>
        ) : null}

        {loading && !data ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
          </div>
        ) : null}

        {data ? (
          <div className={`space-y-5 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
            {data.isCurrentMonth ? (
              <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                {data.monthLabel} is not over yet, so these figures will still change.
              </p>
            ) : null}

            {data.currencies.length === 0 ? (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6 text-sm text-gray-600">No sales or refunds were recorded in {data.monthLabel}.</CardContent>
              </Card>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {data.currencies.map((totals) => (
                  <Card key={totals.currency} className="border-0 shadow-sm">
                    <CardContent className="p-5">
                      <h2 className="font-semibold text-gray-900">
                        {totals.business ? totals.business.name : `${totals.name} (${totals.currency.toUpperCase()})`}
                      </h2>
                      {totals.business ? (
                        <p className="mb-2 text-xs text-gray-500">
                          {totals.name} ({totals.currency.toUpperCase()})
                        </p>
                      ) : (
                        <div className="mb-2" />
                      )}
                      <Row label={`Sales (${count(totals.sales.count)})`} value={totals.sales.amount} />
                      <Row label={`Refunds (${count(totals.refunds.count)})`} value={totals.refunds.amount} />
                      <Row label="Net sales" value={totals.net} strong />
                      {totals.inStudio.count > 0 ? (
                        <Row label={`Of which taken in the studio (${count(totals.inStudio.count)})`} value={totals.inStudio.amount} />
                      ) : null}
                      {totals.vat ? (
                        <>
                          <Row label={`VAT included at ${totals.vat.ratePercent}%`} value={totals.vat.amount} />
                          <Row label="Net of VAT" value={totals.vat.exVat} />
                        </>
                      ) : (
                        <Row label="VAT" value="Not set up" muted />
                      )}
                      <Row label="Card fees" value="See your Stripe statement" muted />
                      <div className="mt-3 border-t border-dashed border-gray-200 pt-3">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Paid into</p>
                        {totals.paidInto.map((place) => (
                          <div key={place.label} className="flex items-baseline justify-between gap-4 py-1 text-sm tabular-nums">
                            <span className="text-gray-600">{place.label}</span>
                            <span className="text-gray-900">{place.net}</span>
                          </div>
                        ))}
                      </div>
                      {totals.business && (data.businesses?.length ?? 0) > 1 ? (
                        <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
                          <Button asChild size="sm" className="bg-violet-600 hover:bg-violet-700">
                            <a
                              href={`${apiPath}?${fileQuery}business=${encodeURIComponent(totals.business.key)}&format=print`}
                              target="_blank"
                              rel="noopener"
                            >
                              <Printer className="mr-2 h-4 w-4" />
                              Statement for this business
                            </a>
                          </Button>
                          <Button asChild size="sm" variant="outline" className="bg-white">
                            <a href={`${apiPath}?${fileQuery}business=${encodeURIComponent(totals.business.key)}&format=csv`} download>
                              <Download className="mr-2 h-4 w-4" />
                              CSV
                            </a>
                          </Button>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            <div className="flex gap-3 rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
              <div className="space-y-1">
                <p>{data.basis}</p>
                <p>
                  {data.feesNote} The CSV lists every sale and refund ({count(data.transactionCount)}) with its date, amount, where it was paid
                  into and its payment reference.
                </p>
                {data.currencies.some((totals) => !totals.vat) ? (
                  <p>VAT is not set up for your studio yet. Once your accountant confirms your VAT rate, ask CURRENT to add it and it will show here.</p>
                ) : null}
                {data.warnings.length > 0 ? (
                  <p className="text-amber-800">Please check: {data.warnings.join(" ")}</p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
