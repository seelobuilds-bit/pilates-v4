"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { WebsiteAnalyticsPayload } from "@/lib/website-analytics/payload"
import { WEBSITE_BOOKING_WINDOW_DAYS } from "@/lib/website-analytics/metrics"
import {
  Activity,
  CalendarCheck,
  CheckCircle,
  Code,
  Copy,
  Eye,
  Globe,
  Loader2,
  LogOut,
  Monitor,
  Settings,
  Smartphone,
  Tablet,
  UserPlus,
  Users,
  X,
} from "lucide-react"

type WebsiteConfig = {
  trackingId: string
  websiteUrl: string | null
  platform: string | null
  isEnabled: boolean
}

const PLATFORM_STEPS: Record<string, { name: string; steps: string[] }> = {
  wordpress: {
    name: "WordPress",
    steps: [
      "Install a plugin such as 'WPCode' or 'Insert Headers and Footers' (or open your theme's header.php)",
      "Paste the tracking code into the header section, before </head>",
      "Save",
    ],
  },
  wix: {
    name: "Wix",
    steps: [
      "Go to Settings → Custom Code",
      "Click '+ Add Custom Code' and paste the tracking code",
      "Set placement to 'Head' and apply to 'All Pages'",
      "Click 'Apply'",
    ],
  },
  shopify: {
    name: "Shopify",
    steps: ["Go to Online Store → Themes → Edit Code", "Open theme.liquid in the Layout folder", "Paste the tracking code just before </head>", "Save"],
  },
  squarespace: {
    name: "Squarespace",
    steps: ["Go to Settings → Advanced → Code Injection", "Paste the tracking code in the Header box", "Save"],
  },
  webflow: {
    name: "Webflow",
    steps: ["Go to Site Settings → Custom Code", "Paste the tracking code in the Head Code box", "Save and Publish"],
  },
  custom: {
    name: "your website",
    steps: [
      "Paste the tracking code inside <head> on every page of your site",
      "Publish the site, then open it once: this page shows the visit within a minute",
    ],
  },
}

function timeAgo(iso: string | null, now: number) {
  if (!iso) return null
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`
  const days = Math.round(hours / 24)
  return `${days} day${days === 1 ? "" : "s"} ago`
}

function countryName(code: string | null) {
  if (!code) return "Unknown"
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) || code
  } catch {
    return code
  }
}

function displayHost(url: string | null | undefined) {
  if (!url) return null
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

function trendLabel(period: string, hourly: boolean) {
  const [date, time] = period.split("T")
  if (hourly) return time
  const [, month, day] = date.split("-")
  return `${Number(day)}/${Number(month)}`
}

function Stat({
  icon: Icon,
  tone,
  value,
  label,
  hint,
}: {
  icon: typeof Eye
  tone: string
  value: string
  label: string
  hint?: string
}) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-4">
        <div className={`mb-2 flex h-9 w-9 items-center justify-center rounded-lg ${tone}`}>
          <Icon className="h-4 w-4" />
        </div>
        <p className="text-xl font-bold text-gray-900 sm:text-2xl">{value}</p>
        <p className="text-sm text-gray-600">{label}</p>
        {hint ? <p className="mt-1 text-xs text-gray-400">{hint}</p> : null}
      </CardContent>
    </Card>
  )
}

export function WebsiteAnalyticsSection({ apiPath }: { apiPath: string }) {
  const [loading, setLoading] = useState(true)
  const [period, setPeriod] = useState("30d")
  const [config, setConfig] = useState<WebsiteConfig | null>(null)
  const [analytics, setAnalytics] = useState<WebsiteAnalyticsPayload | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [showSetup, setShowSetup] = useState(false)
  const [platform, setPlatform] = useState("custom")
  const [websiteUrl, setWebsiteUrl] = useState("")
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const fetchAnalytics = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`${apiPath}?period=${period}`, { cache: "no-store" })
      if (res.ok) {
        const data = await res.json()
        setConfig(data.config)
        setAnalytics(data.analytics)
        setWarning(data.warning || null)
        setWebsiteUrl(data.config?.websiteUrl || "")
        setPlatform(data.config?.platform || "custom")
        setNow(Date.now())
      }
    } catch (error) {
      console.error("Failed to fetch website analytics:", error)
    } finally {
      setLoading(false)
    }
  }, [apiPath, period])

  useEffect(() => {
    void fetchAnalytics()
  }, [fetchAnalytics])

  async function saveConfig() {
    setSaving(true)
    setSaveError(null)
    try {
      const res = await fetch(apiPath, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ websiteUrl, platform }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        setSaveError(body?.error || "Could not save. Please try again.")
        return
      }
      setShowSetup(false)
      void fetchAnalytics()
    } catch {
      setSaveError("Could not save. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  function copyToClipboard(text: string) {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const scriptOrigin = typeof window !== "undefined" ? window.location.origin : ""
  const trackingScript = config ? `<script src="${scriptOrigin}/api/analytics/script/${config.trackingId}" async></script>` : ""
  const siteHost = displayHost(config?.websiteUrl)
  const hourly = period === "24h"
  const trendMax = useMemo(
    () => Math.max(1, ...(analytics?.visitorTrend || []).map((point) => point.visitors)),
    [analytics?.visitorTrend]
  )

  if (loading && !analytics) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  const overview = analytics?.overview
  const lastEventAt = analytics?.status?.lastEventAt ?? null
  const lastEventAgeMs = lastEventAt ? now - new Date(lastEventAt).getTime() : null
  const receiving = lastEventAgeMs !== null && lastEventAgeMs < 24 * 60 * 60 * 1000
  const totalSourceVisits = (analytics?.topSources || []).reduce((sum, row) => sum + row.visits, 0)
  const totalDevices = (analytics?.deviceBreakdown || []).reduce((sum, row) => sum + row.count, 0)
  const totalCountries = (analytics?.countries || []).reduce((sum, row) => sum + row.visitors, 0)

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold text-gray-900">Website</h3>
          <p className="text-sm text-gray-500">
            Who visits {siteHost || "your website"}, where they come from, and who goes on to book
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="24h">Last 24 hours</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="90d">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => setShowSetup(true)}>
            <Settings className="mr-2 h-4 w-4" />
            Set up
          </Button>
        </div>
      </div>

      {warning ? (
        <Card className="border-0 bg-amber-50 shadow-sm">
          <CardContent className="p-4 text-sm text-amber-800">{warning}</CardContent>
        </Card>
      ) : null}

      <Card className={`border-0 shadow-sm ${receiving ? "bg-emerald-50" : lastEventAt ? "bg-amber-50" : "bg-blue-50"}`}>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${receiving ? "bg-emerald-500" : lastEventAt ? "bg-amber-500" : "bg-blue-400"}`}
            />
            <div className="text-sm">
              {receiving ? (
                <p className="font-medium text-emerald-900">
                  Tracking is working{siteHost ? ` on ${siteHost}` : ""}: last visit {timeAgo(lastEventAt, now)}
                </p>
              ) : lastEventAt ? (
                <p className="font-medium text-amber-900">
                  No visits for {timeAgo(lastEventAt, now)?.replace(" ago", "")}. Check the tracking code is still on {siteHost || "your site"}.
                </p>
              ) : (
                <p className="font-medium text-blue-900">
                  Not receiving visits yet. Add the tracking code to {siteHost || "your website"}.
                </p>
              )}
              <p className="text-gray-600">
                Bookings through your website&apos;s booking box or booking links are linked to the visit automatically.
              </p>
            </div>
          </div>
          {!receiving ? (
            <Button onClick={() => setShowSetup(true)} className="bg-violet-600 hover:bg-violet-700">
              <Code className="mr-2 h-4 w-4" />
              Get tracking code
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {showSetup && (
        <>
          <div className="fixed inset-0 z-50 bg-black/50" onClick={() => setShowSetup(false)} />
          <div className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto">
            <Card className="border-0 shadow-xl">
              <CardContent className="p-6">
                <div className="mb-6 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
                      <Globe className="h-5 w-5 text-violet-600" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">Website tracking</h3>
                      <p className="text-sm text-gray-500">Add one line to your website</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setShowSetup(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                <div className="space-y-6">
                  <div>
                    <Label>Website address</Label>
                    <Input
                      value={websiteUrl}
                      onChange={(event) => setWebsiteUrl(event.target.value)}
                      placeholder="https://yourstudio.com"
                      className="mt-1.5"
                    />
                    <p className="mt-1.5 text-xs text-gray-500">
                      Test copies of your site on other preview addresses (for example another vercel.app address or a site builder&apos;s preview) are left out of the numbers.
                    </p>
                  </div>

                  <div>
                    <Label>Website builder</Label>
                    <Select value={platform} onValueChange={setPlatform}>
                      <SelectTrigger className="mt-1.5">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="wordpress">WordPress</SelectItem>
                        <SelectItem value="wix">Wix</SelectItem>
                        <SelectItem value="shopify">Shopify</SelectItem>
                        <SelectItem value="squarespace">Squarespace</SelectItem>
                        <SelectItem value="webflow">Webflow</SelectItem>
                        <SelectItem value="custom">Custom / other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label>Tracking code</Label>
                    <div className="relative mt-1.5">
                      <pre className="overflow-x-auto rounded-lg bg-gray-900 p-4 pr-14 text-sm text-gray-100">
                        <code>{trackingScript}</code>
                      </pre>
                      <Button size="sm" variant="secondary" className="absolute right-2 top-2" onClick={() => copyToClipboard(trackingScript)}>
                        {copied ? <CheckCircle className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      </Button>
                    </div>
                  </div>

                  <div className="rounded-lg bg-blue-50 p-4">
                    <h4 className="mb-3 font-medium text-blue-900">
                      How to add it to {PLATFORM_STEPS[platform]?.name || "your website"}
                    </h4>
                    <ol className="space-y-2">
                      {(PLATFORM_STEPS[platform] || PLATFORM_STEPS.custom).steps.map((step, index) => (
                        <li key={index} className="flex items-start gap-2 text-sm text-blue-800">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-200 text-xs font-medium text-blue-800">
                            {index + 1}
                          </span>
                          {step}
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">
                    <h4 className="mb-2 font-medium text-gray-900">What it counts</h4>
                    <ul className="list-disc space-y-1 pl-5">
                      <li>Visitors, visits and pages, with bots and test copies left out</li>
                      <li>Where each visit came from, including Instagram and Facebook&apos;s own browsers</li>
                      <li>Clicks on booking links, and bookings made within {WEBSITE_BOOKING_WINDOW_DAYS} days of a visit</li>
                      <li>No cookies and no IP addresses: one random id kept in the visitor&apos;s browser</li>
                    </ul>
                  </div>
                </div>

                {saveError ? <p className="mt-4 text-sm text-red-600">{saveError}</p> : null}
                <div className="mt-6 flex justify-end gap-3">
                  <Button variant="outline" onClick={() => setShowSetup(false)}>
                    Cancel
                  </Button>
                  <Button onClick={saveConfig} disabled={saving} className="bg-violet-600 hover:bg-violet-700">
                    {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Save
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {analytics && overview ? (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <Stat
              icon={Users}
              tone="bg-violet-100 text-violet-600"
              value={overview.uniqueVisitors.toLocaleString()}
              label="Visitors"
              hint={`${overview.newVisitors.toLocaleString()} new, ${overview.returningVisitors.toLocaleString()} returning`}
            />
            <Stat
              icon={Activity}
              tone="bg-pink-100 text-pink-600"
              value={overview.visits.toLocaleString()}
              label="Visits"
              hint={`${overview.avgPagesPerVisit} pages per visit`}
            />
            <Stat icon={Eye} tone="bg-blue-100 text-blue-600" value={overview.totalPageViews.toLocaleString()} label="Page views" />
            <Stat
              icon={LogOut}
              tone="bg-gray-100 text-gray-600"
              value={`${overview.bounceRate}%`}
              label="Left after one page"
            />
            <Stat
              icon={CalendarCheck}
              tone="bg-emerald-100 text-emerald-600"
              value={overview.bookedVisitors.toLocaleString()}
              label="Booked after visiting"
              hint={`${overview.conversionRate}% of visitors`}
            />
            <Stat
              icon={UserPlus}
              tone="bg-amber-100 text-amber-600"
              value={overview.newClients.toLocaleString()}
              label="New clients"
              hint="Signed up after visiting"
            />
          </div>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <h4 className="font-semibold text-gray-900">Visitors {hourly ? "by hour" : "by day"}</h4>
                <span className="text-xs text-gray-400">{overview.bookingClickVisits.toLocaleString()} visits clicked a booking link</span>
              </div>
              {analytics.visitorTrend.length > 0 ? (
                <div className="flex h-32 items-end gap-[2px]">
                  {analytics.visitorTrend.map((point) => (
                    <div key={point.period} className="group relative flex h-full flex-1 items-end">
                      <div
                        className="w-full rounded-t bg-violet-400 group-hover:bg-violet-600"
                        style={{ height: `${Math.max(point.visitors > 0 ? 4 : 1, (point.visitors / trendMax) * 100)}%` }}
                        title={`${trendLabel(point.period, hourly)}: ${point.visitors} visitors, ${point.pageviews} page views`}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-4 text-center text-sm text-gray-500">No visits yet</p>
              )}
              {analytics.visitorTrend.length > 0 ? (
                <div className="mt-2 flex justify-between text-xs text-gray-400">
                  <span>{trendLabel(analytics.visitorTrend[0].period, hourly)}</span>
                  <span>{trendLabel(analytics.visitorTrend[analytics.visitorTrend.length - 1].period, hourly)}</span>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="mb-4 font-semibold text-gray-900">Where visits came from</h4>
                {analytics.topSources.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex text-xs font-medium uppercase tracking-wide text-gray-400">
                      <span className="flex-1">Source</span>
                      <span className="w-16 text-right">Visits</span>
                      <span className="w-16 text-right">Booked</span>
                    </div>
                    {analytics.topSources.map((row) => {
                      const share = totalSourceVisits > 0 ? Math.round((row.visits / totalSourceVisits) * 100) : 0
                      return (
                        <div key={row.source}>
                          <div className="mb-1 flex items-center text-sm">
                            <span className="flex-1 truncate text-gray-700">{row.source}</span>
                            <span className="w-16 text-right font-medium text-gray-900">{row.visits.toLocaleString()}</span>
                            <span className="w-16 text-right text-emerald-700">{row.booked > 0 ? row.booked : "–"}</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
                            <div className="h-full rounded-full bg-violet-500" style={{ width: `${share}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-gray-500">No visits yet</p>
                )}
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="mb-4 font-semibold text-gray-900">Top pages</h4>
                {analytics.topPages.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex text-xs font-medium uppercase tracking-wide text-gray-400">
                      <span className="flex-1">Page</span>
                      <span className="w-16 text-right">Views</span>
                      <span className="w-20 text-right">Visitors</span>
                    </div>
                    {analytics.topPages.map((page) => (
                      <div key={page.path} className="flex items-center text-sm">
                        <span className="flex-1 truncate text-gray-700">{page.path}</span>
                        <span className="w-16 text-right font-medium text-gray-900">{page.views.toLocaleString()}</span>
                        <span className="w-20 text-right text-gray-500">{page.visitors.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-gray-500">No page views yet</p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h4 className="font-semibold text-gray-900">Booked after visiting</h4>
              <p className="mb-4 text-sm text-gray-500">
                Customers who came through your website&apos;s booking box or booking links and booked within {WEBSITE_BOOKING_WINDOW_DAYS} days of a visit.
              </p>
              {analytics.bookedVisitors.length > 0 ? (
                <div className="divide-y divide-gray-100">
                  {analytics.bookedVisitors.map((person) => (
                    <div key={person.clientId} className="flex flex-col gap-1 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-4">
                      <span className="font-medium text-gray-900 sm:w-40">
                        {person.name}
                        {person.isNewClient ? (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-700">New</span>
                        ) : null}
                      </span>
                      <span className="text-gray-600 sm:w-32">from {person.source}</span>
                      <span className="flex-1 truncate text-gray-600">{person.firstClass || "Class"}</span>
                      <span className="text-xs text-gray-400">booked {timeAgo(person.bookedAt, now)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-4 text-center text-sm text-gray-500">No bookings from website visitors in this period yet</p>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="mb-4 font-semibold text-gray-900">Devices</h4>
                {analytics.deviceBreakdown.length > 0 ? (
                  <div className="space-y-4">
                    {analytics.deviceBreakdown.map((row) => {
                      const share = totalDevices > 0 ? Math.round((row.count / totalDevices) * 100) : 0
                      const Icon = row.device === "mobile" ? Smartphone : row.device === "tablet" ? Tablet : Monitor
                      return (
                        <div key={row.device} className="flex items-center gap-3">
                          <Icon className="h-4 w-4 text-gray-500" />
                          <div className="flex-1">
                            <div className="mb-1 flex justify-between text-sm">
                              <span className="capitalize text-gray-700">{row.device}</span>
                              <span className="text-gray-500">{share}%</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
                              <div className="h-full rounded-full bg-blue-500" style={{ width: `${share}%` }} />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-gray-500">No visits yet</p>
                )}
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="mb-4 font-semibold text-gray-900">Countries</h4>
                {analytics.countries.length > 0 ? (
                  <div className="space-y-2.5">
                    {analytics.countries.map((row) => (
                      <div key={row.country || "unknown"} className="flex justify-between text-sm">
                        <span className="text-gray-700">{countryName(row.country)}</span>
                        <span className="text-gray-500">
                          {totalCountries > 0 ? Math.round((row.visitors / totalCountries) * 100) : 0}%
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-gray-500">No visits yet</p>
                )}
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="mb-4 font-semibold text-gray-900">Latest visits</h4>
                {analytics.recentEvents.length > 0 ? (
                  <div className="space-y-2.5">
                    {analytics.recentEvents.slice(0, 8).map((visit, index) => (
                      <div key={`${visit.at}-${index}`} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate text-gray-700">
                          {visit.source} → {visit.path}
                        </span>
                        <span className="shrink-0 text-xs text-gray-400">{timeAgo(visit.at, now)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-gray-500">No visits yet</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  )
}
