"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Download, FlaskConical, Loader2, Search, Users } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  EMAIL_RECIPIENT_FILTERS,
  EMAIL_RECIPIENT_FILTER_LABELS,
  type EmailRecipientFilter,
  type EmailVariant,
  type EmailVariantResult,
} from "@/lib/marketing/email-recipients-logic"
import { emailActivityOperatorForFilter } from "@/lib/segment-email-activity"

type RecipientRow = {
  clientId: string
  name: string
  email: string
  lastSentAt: string | null
  emails: number
  openedAt: string | null
  clickedAt: string | null
  bookedAt: string | null
  bouncedAt: string | null
  variant: EmailVariant | null
}

type RecipientsResponse = {
  counts: Record<EmailRecipientFilter, number>
  total: number
  offset: number
  pageSize: number
  bookedDays: number
  variants: EmailVariantResult[] | null
  rows: RecipientRow[]
}

function formatWhen(iso: string | null) {
  if (!iso) return null
  return new Date(iso).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

function rate(part: number, whole: number) {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–"
}

function Cell({ iso, tone }: { iso: string | null; tone: string }) {
  const label = formatWhen(iso)
  return label ? (
    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
  ) : (
    <span className="text-gray-300">–</span>
  )
}

/** A/B test results: the two versions side by side. */
function VariantResults({ variants, bookedDays }: { variants: EmailVariantResult[]; bookedDays: number }) {
  const [a, b] = variants
  const metrics: Array<{ label: string; value: (result: EmailVariantResult) => number }> = [
    { label: "Opened", value: (result) => result.opened },
    { label: "Clicked", value: (result) => result.clicked },
    { label: "Booked from this email", value: (result) => result.booked },
  ]
  return (
    <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4" data-testid="ab-test-results">
      <div className="mb-3 flex items-center gap-2">
        <FlaskConical className="h-4 w-4 text-indigo-600" />
        <h3 className="text-sm font-semibold text-gray-900">A/B test results</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="py-1 pr-4 font-medium" />
              <th className="py-1 pr-4 text-right font-medium">Version A</th>
              <th className="py-1 text-right font-medium">Version B</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-t border-indigo-100">
              <td className="py-1.5 pr-4 text-gray-700">Sent</td>
              <td className="py-1.5 pr-4 text-right text-gray-900">{a.sent}</td>
              <td className="py-1.5 text-right text-gray-900">{b.sent}</td>
            </tr>
            {metrics.map((metric) => {
              const rateA = a.sent > 0 ? metric.value(a) / a.sent : 0
              const rateB = b.sent > 0 ? metric.value(b) / b.sent : 0
              const leader = a.sent > 0 && b.sent > 0 && rateA !== rateB ? (rateA > rateB ? "A" : "B") : null
              return (
                <tr key={metric.label} className="border-t border-indigo-100">
                  <td className="py-1.5 pr-4 text-gray-700">{metric.label}</td>
                  {(["A", "B"] as const).map((version) => {
                    const result = version === "A" ? a : b
                    return (
                      <td key={version} className={`py-1.5 text-right ${version === "A" ? "pr-4" : ""}`}>
                        <span className={leader === version ? "font-semibold text-indigo-700" : "text-gray-900"}>
                          {rate(metric.value(result), result.sent)}
                        </span>
                        <span className="ml-1 text-xs text-gray-500">({metric.value(result)})</span>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Half the people got each version, picked at random. With small numbers a difference of a few people can be chance.
      </p>
    </div>
  )
}

/**
 * The "People" list on a campaign or automation page: who was sent it and who opened, clicked,
 * booked or bounced. Each tab can be downloaded or turned into a group.
 */
export function EmailRecipientsCard({ kind, id, name }: { kind: "campaign" | "automation"; id: string; name: string }) {
  const [filter, setFilter] = useState<EmailRecipientFilter>("all")
  const [variant, setVariant] = useState<EmailVariant | null>(null)
  const [search, setSearch] = useState("")
  const [query, setQuery] = useState("")
  const [data, setData] = useState<RecipientsResponse | null>(null)
  const [rows, setRows] = useState<RecipientRow[]>([])
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [loadingMore, setLoadingMore] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  const base = `/api/studio/${kind === "campaign" ? "campaigns" : "automations"}/${id}/recipients`
  const params = (extra: Record<string, string> = {}) => {
    const search = new URLSearchParams({ filter, ...(variant ? { variant } : {}), ...(query ? { q: query } : {}), ...extra })
    return search.toString()
  }

  // Search waits until typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let cancelled = false
    setStatus((current) => (current === "ready" ? "ready" : "loading"))
    fetch(`${base}?${params()}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!res.ok || !body?.counts) throw new Error(body?.error || "Failed to load people")
        if (cancelled) return
        setData(body)
        setRows(body.rows)
        setStatus("ready")
      })
      .catch((error) => {
        if (cancelled) return
        console.error("Failed to load email recipients", error)
        setStatus("error")
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, filter, variant, query, reloadKey])

  const loadMore = async () => {
    if (!data) return
    setLoadingMore(true)
    try {
      const res = await fetch(`${base}?${params({ offset: String(rows.length) })}`, { cache: "no-store" })
      const body = await res.json().catch(() => null)
      if (!res.ok || !Array.isArray(body?.rows)) throw new Error(body?.error || "Failed to load more")
      setRows((current) => [...current, ...body.rows])
    } catch (error) {
      console.error("Failed to load more recipients", error)
    } finally {
      setLoadingMore(false)
    }
  }

  const operator = emailActivityOperatorForFilter(filter)
  const groupHref = operator
    ? `/studio/marketing/segments/new?${new URLSearchParams({ emailKind: kind, emailId: id, activity: operator, emailName: name }).toString()}`
    : null
  const showVersion = Boolean(data?.variants)

  return (
    <Card className="border-0 shadow-sm" data-testid="email-recipients-card">
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-violet-600" />
            <h2 className="text-lg font-semibold text-gray-900">People</h2>
          </div>
          <p className="text-xs text-gray-500">
            {kind === "automation" ? "Everyone this automatic email has gone to." : "Everyone this campaign went to."}
          </p>
        </div>

        {data?.variants ? <VariantResults variants={data.variants} bookedDays={data.bookedDays} /> : null}

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Show people who">
          {EMAIL_RECIPIENT_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={filter === option}
              onClick={() => setFilter(option)}
              className={`rounded-full px-3 py-1 text-sm font-medium transition ${
                filter === option ? "bg-violet-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              {EMAIL_RECIPIENT_FILTER_LABELS[option]}
              <span className={`ml-1.5 tabular-nums ${filter === option ? "text-violet-100" : "text-gray-500"}`}>
                {data ? data.counts[option] : "…"}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name or email"
                aria-label="Search people"
                className="h-9 w-56 pl-8"
              />
            </div>
            {showVersion ? (
              <div className="flex rounded-lg border border-gray-200 bg-white p-0.5 text-xs" aria-label="Version">
                {([null, "A", "B"] as const).map((option) => (
                  <button
                    key={option || "both"}
                    type="button"
                    onClick={() => setVariant(option)}
                    className={`rounded-md px-2.5 py-1 font-medium ${variant === option ? "bg-indigo-600 text-white" : "text-gray-600 hover:text-gray-900"}`}
                  >
                    {option ? `Version ${option}` : "Both versions"}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <a href={`${base}?${params({ format: "csv" })}`} className="inline-flex items-center gap-1.5 font-medium text-violet-700 hover:text-violet-900">
              <Download className="h-4 w-4" /> Download list
            </a>
            {groupHref ? (
              <Link href={groupHref} className="inline-flex items-center gap-1.5 font-medium text-violet-700 hover:text-violet-900">
                <Users className="h-4 w-4" /> Make a group from this list
              </Link>
            ) : null}
          </div>
        </div>

        {status === "loading" ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading people…
          </div>
        ) : status === "error" || !data ? (
          <p className="text-sm text-red-600">
            The list couldn&apos;t be loaded.{" "}
            <button type="button" className="font-semibold underline" onClick={() => setReloadKey((key) => key + 1)}>
              Try again
            </button>
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-gray-500">Nobody here yet.</p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-gray-100">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium">Sent</th>
                    <th className="px-3 py-2 font-medium">Opened</th>
                    <th className="px-3 py-2 font-medium">Clicked</th>
                    <th className="px-3 py-2 font-medium">Booked</th>
                    {showVersion ? <th className="px-3 py-2 font-medium">Version</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.clientId} className="border-b border-gray-50 last:border-0">
                      <td className="px-3 py-2">
                        <Link href={`/studio/clients/${row.clientId}`} className="font-medium text-gray-900 hover:text-violet-700">
                          {row.name}
                        </Link>
                        <p className="text-xs text-gray-500">{row.email}</p>
                      </td>
                      <td className="px-3 py-2 text-gray-600">
                        <span className="whitespace-nowrap">{formatWhen(row.lastSentAt)}</span>
                        {row.emails > 1 ? <span className="ml-1 text-xs text-gray-400">×{row.emails}</span> : null}
                        {row.bouncedAt ? <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Bounced</span> : null}
                      </td>
                      <td className="px-3 py-2"><Cell iso={row.openedAt} tone="bg-violet-50 text-violet-700" /></td>
                      <td className="px-3 py-2"><Cell iso={row.clickedAt} tone="bg-teal-50 text-teal-700" /></td>
                      <td className="px-3 py-2"><Cell iso={row.bookedAt} tone="bg-emerald-50 text-emerald-700" /></td>
                      {showVersion ? <td className="px-3 py-2 text-gray-700">{row.variant || "–"}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>
                Showing {rows.length} of {data.total}
              </span>
              {rows.length < data.total ? (
                <button type="button" onClick={loadMore} disabled={loadingMore} className="font-semibold text-violet-700 hover:text-violet-900">
                  {loadingMore ? "Loading…" : "Show more"}
                </button>
              ) : null}
            </div>
          </>
        )}

        <p className="text-xs leading-5 text-gray-500">
          Booked means they used the email&apos;s offer or discount code, or clicked a link in it and booked within{" "}
          {data?.bookedDays ?? 7} days, the same rule as the rest of your email results. Opens are counted when the
          email&apos;s images load, so some email apps (and security scanners) can make an open look higher or lower than it
          really is. Opens and clicks are tracked from 21 September 2026.
        </p>
      </CardContent>
    </Card>
  )
}
