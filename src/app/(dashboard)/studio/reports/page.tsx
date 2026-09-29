"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatCurrency } from "@/lib/utils"
import { PromoCodeReport } from "@/components/reporting/promo-code-report"
import { convertReportCurrency, roundReportCurrency } from "@/lib/reporting/currency-conversion"
import {
  ReportMetricDrilldown,
  type ReportMetricDrilldownKey,
  type ReportMetricSeriesPoint,
} from "@/components/studio/report-metric-drilldown"
import { prefetchDashboardApi } from "@/components/dashboard-api-cache"
import {
  nextInstructorReportSort,
  sortInstructorReportRows,
  type InstructorReportSort,
  type InstructorReportSortField,
} from "@/lib/reporting/instructors"
import { 
  DollarSign, 
  Users, 
  TrendingUp, 
  TrendingDown,
  Calendar,
  ArrowUpRight,
  ArrowDownRight,
  AlertTriangle,
  CheckCircle,
  Percent,
  Mail,
  UserMinus,
  UserPlus,
  Star,
  BarChart3,
  PieChart,
  Activity,
  Zap,
  ChevronRight,
  GraduationCap,
  ExternalLink,
  Settings,
  Eye,
  X,
  Globe,
  Monitor,
  Smartphone,
  Tablet,
  Copy,
  Code,
  Loader2,
  Instagram,
  Target,
  Tag,
  MessageCircle,
  MapPin,
  Package,
  FileSpreadsheet
} from "lucide-react"

// Empty default data - real data will be fetched from API
const defaultData = {
  // Revenue & Business Health - starts at $0
  revenue: {
    basis: {
      kind: "SALE_PERIOD_AFTER_REFUNDS",
      label: "Sale-period revenue after refunds",
      description:
        "Refunds are assigned back to the original payment date, so past periods can change. This is not cash collected, processor fees, or payout settlement.",
    },
    total: 0,
    previousPeriod: 0,
    grossTotal: 0,
    grossPreviousTotal: 0,
    displayCurrency: "usd",
    byCurrency: [] as { currency: string; amount: number }[],
    conversion: { estimated: false, source: "" },
    trend: "neutral",
    percentChange: 0,
    bySource: [] as { name: string; amount: number; percent: number; trend: string; change: number }[],
    monthly: [] as { month: string; amount: number; target: number }[],
    insights: [] as { type: string; message: string }[]
  },
  
  // Class Utilisation - starts empty
  utilisation: {
    averageFill: 0,
    previousPeriod: null as number | null,
    totalClasses: 0,
    totalAttendance: 0,
    peakUtilisation: 0,
    lowestUtilisation: 0,
    byTimeSlot: [] as { time: string; fill: number; classes: number }[],
    byDay: [] as { day: string; fill: number; classes: number }[],
    topClasses: [] as { id: string; name: string; fill: number; waitlist: number }[],
    underperforming: [] as { id: string; name: string; fill: number; avgFill: number }[],
    insights: [] as { type: string; message: string }[]
  },

  bookings: {
    total: 0,
    uniqueClients: 0,
    newClientBookings: 0,
    averageBookingsPerClient: 0,
    lateCancellationCount: 0,
    lateCancellationRevenueKept: 0,
    cancellationFillRate: 0,
    byStatus: [] as { status: string; count: number }[]
  },
  
  // Instructor Performance - empty, will be populated from real teachers
  instructors: [] as {
    id: string;
    name: string;
    classes: number;
    students: number;
    attendance: number;
    avgFill: number;
    revenue: number;
    rating: number | null;
    retention: number;
    trend: string;
    specialties: string[];
  }[],
  series: [] as ReportMetricSeriesPoint[],
  
  // Customer Retention & Churn - starts empty
  retention: {
    totalClients: 0,
    activeClients: 0,
    newClients: 0,
    churnedClients: 0,
    churnRate: 0,
    churnDefinition: "inactive clients / total clients",
    previousChurnRate: null as number | null,
    avgLifetimeValue: 0,
    atRiskClients: 0,
    membershipBreakdown: [] as { type: string; count: number; percent: number }[],
    churnReasons: [] as { reason: string; count: number }[],
    atRiskList: [] as { id: string; name: string; email: string; lastVisit: string; visits: number; status: string }[],
    cohortRetention: [] as { cohort: string; retained: number }[],
    insights: [] as { type: string; message: string }[]
  },
  
  // Marketing Impact - starts empty
  marketing: {
    emailsSent: 0,
    emailOpenRate: 0,
    emailClickRate: 0,
    previousEmailOpenRate: 0,
    previousEmailClickRate: 0,
    bookingsFromEmail: 0,
    remindersSent: 0,
    noShowRate: 0,
    previousNoShowRate: 0,
    winbackSuccess: 0,
    campaigns: [] as { id: string; name: string; sent: number; opened: number; clicked: number; bookings: number | null }[],
    insights: [] as { type: string; message: string }[]
  },

  // Social impact (period-bound summary from reports API)
  social: {
    activeFlows: 0,
    totalTriggered: 0,
    totalResponded: 0,
    totalBooked: 0,
    conversionRate: 0
  }
}

type ReportDataState = typeof defaultData

type ProductReportState = {
  products: Array<{
    kind: "PACK" | "MEMBERSHIP"
    title: string
    holderCount: number
    activeEntitlementCount: number
    purchaseCount: number
    remainingCredits: number
    lastPurchasedAt: string | null
  }>
  recentPurchases: Array<{
    id: string
    kind: "PACK" | "MEMBERSHIP"
    title: string
    purchasedAt: string
    amountPaid: number | null
    currency: string | null
    client: { id: string; firstName: string; lastName: string; email: string }
    location: { id: string; name: string } | null
  }>
  generatedAt: string
}

const CUSTOM_PERIOD_SEPARATOR = " to "
const DEFAULT_REPORT_PERIOD_DAYS = 30
const REPORT_PAGE_CACHE_PREFIX = "current-studio-report-page-cache"
const REPORT_PAGE_LAST_CACHE_KEY = `${REPORT_PAGE_CACHE_PREFIX}:last`
const REPORT_PAGE_CACHE_MAX_AGE_MS = 6 * 60 * 60_000
const WEEKDAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

type CachedReportPageState = {
  data: ReportDataState
  reportLocations: Array<{ id: string; name: string }>
  currencyOptions: Array<{ value: string; label: string }>
  defaultCurrency: string
  displayCurrency: string
  lastUpdatedAt: string
  savedAt: number
}

function normalizeFillRateByDay(rows: ReportDataState["utilisation"]["byDay"]) {
  const byShortDay = new Map(rows.map((row) => [row.day.slice(0, 3), row]))

  return WEEKDAY_ORDER.map((day) => ({
    day,
    fill: byShortDay.get(day)?.fill ?? 0,
    classes: byShortDay.get(day)?.classes ?? 0,
  }))
}

function toLocalDateInputValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

function getCustomPeriodRange(period: string) {
  const [startDate, endDate] = period.split(CUSTOM_PERIOD_SEPARATOR)
  if (!startDate || !endDate) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null
  if (new Date(startDate) > new Date(endDate)) return null
  return { startDate, endDate }
}

function buildReportsQuery(
  period: string,
  locationId?: string,
  displayCurrency?: string
) {
  const params = new URLSearchParams()
  if (locationId && locationId !== "all") {
    params.set("locationId", locationId)
  }
  if (displayCurrency && displayCurrency !== "all") {
    params.set("displayCurrency", displayCurrency)
  }
  if (period === "today") {
    const today = toLocalDateInputValue(new Date())
    params.set("startDate", today)
    params.set("endDate", today)
    return params.toString()
  }

  const customRange = getCustomPeriodRange(period)
  if (customRange) {
    params.set("startDate", customRange.startDate)
    params.set("endDate", customRange.endDate)
    return params.toString()
  }

  const parsedDays = Number.parseInt(period, 10)
  const days = Number.isFinite(parsedDays) ? parsedDays : DEFAULT_REPORT_PERIOD_DAYS
  params.set("days", String(days))
  return params.toString()
}

function reportsApiUrl(period: string, locationId?: string, displayCurrency?: string) {
  const query = buildReportsQuery(period, locationId, displayCurrency)
  return `/api/studio/reports${query ? `?${query}` : ""}`
}

function reportPageCacheKey(period: string, locationId: string, displayCurrency?: string) {
  return `${REPORT_PAGE_CACHE_PREFIX}:${encodeURIComponent(reportsApiUrl(period, locationId, displayCurrency))}`
}

function readCachedReportPageState(period: string, locationId: string, displayCurrency?: string, allowLastFallback = false) {
  if (typeof window === "undefined") return null

  const keys = [
    reportPageCacheKey(period, locationId, displayCurrency),
    ...(allowLastFallback ? [REPORT_PAGE_LAST_CACHE_KEY] : []),
  ]

  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(key)
      if (!raw) continue
      const cached = JSON.parse(raw) as CachedReportPageState
      if (!cached?.data || Date.now() - cached.savedAt > REPORT_PAGE_CACHE_MAX_AGE_MS) {
        window.localStorage.removeItem(key)
        continue
      }
      return cached
    } catch {
      window.localStorage.removeItem(key)
    }
  }

  return null
}

function writeCachedReportPageState(
  period: string,
  locationId: string,
  displayCurrency: string | undefined,
  cached: CachedReportPageState
) {
  if (typeof window === "undefined") return
  try {
    const serialized = JSON.stringify(cached)
    window.localStorage.setItem(reportPageCacheKey(period, locationId, displayCurrency), serialized)
    window.localStorage.setItem(REPORT_PAGE_LAST_CACHE_KEY, serialized)
  } catch {
    // The page can still use the API cache if browser storage is full.
  }
}

function waitFor(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function convertReportAmount(amount: number, fromCurrency: string, toCurrency: string) {
  return roundReportCurrency(convertReportCurrency(amount, fromCurrency, toCurrency))
}

function convertReportDataCurrency(data: ReportDataState, fromCurrency: string, toCurrency: string): ReportDataState {
  if (!fromCurrency || fromCurrency === toCurrency) return { ...data, revenue: { ...data.revenue, displayCurrency: toCurrency } }

  const convert = (amount: number) => convertReportAmount(amount, fromCurrency, toCurrency)
  return {
    ...data,
    revenue: {
      ...data.revenue,
      total: convert(data.revenue.total),
      previousPeriod: convert(data.revenue.previousPeriod),
      grossTotal: convert(data.revenue.grossTotal),
      grossPreviousTotal: convert(data.revenue.grossPreviousTotal),
      displayCurrency: toCurrency,
      bySource: data.revenue.bySource.map((source) => ({ ...source, amount: convert(source.amount) })),
      monthly: data.revenue.monthly.map((month) => ({
        ...month,
        amount: convert(month.amount),
        target: convert(month.target),
      })),
      insights: data.revenue.insights.map((insight) =>
        insight.message.startsWith("Revenue is tracking at ")
          ? { ...insight, message: `Revenue is tracking at ${formatCurrency(convert(data.revenue.total), toCurrency)} this period` }
          : insight
      ),
    },
    bookings: {
      ...data.bookings,
      lateCancellationRevenueKept: convert(data.bookings.lateCancellationRevenueKept),
    },
    instructors: data.instructors.map((instructor) => ({ ...instructor, revenue: convert(instructor.revenue) })),
    series: data.series.map((point) => ({ ...point, revenue: convert(point.revenue) })),
    retention: {
      ...data.retention,
      avgLifetimeValue: convert(data.retention.avgLifetimeValue),
    },
  }
}

export default function ReportsPage() {
  const router = useRouter()
  const [period, setPeriod] = useState("30")
  const [locationId, setLocationId] = useState("all")
  const [reportLocations, setReportLocations] = useState<Array<{ id: string; name: string }>>([])
  const [showCustomDate, setShowCustomDate] = useState(false)
  const [customStartDate, setCustomStartDate] = useState("")
  const [customEndDate, setCustomEndDate] = useState("")
  const [displayCurrency, setDisplayCurrency] = useState("")
  const [defaultCurrency, setDefaultCurrency] = useState("")
  const [currencyOptions, setCurrencyOptions] = useState<Array<{ value: string; label: string }>>([])
  const [reportData, setReportData] = useState<ReportDataState>(defaultData)
  const [selectedMetric, setSelectedMetric] = useState<ReportMetricDrilldownKey | null>(null)
  const [instructorSort, setInstructorSort] = useState<InstructorReportSort>({
    field: "classes",
    direction: "desc",
  })
  const [loadingReports, setLoadingReports] = useState(true)
  const [reportsError, setReportsError] = useState<string | null>(null)
  const [productReport, setProductReport] = useState<ProductReportState | null>(null)
  const [productsLoading, setProductsLoading] = useState(true)
  const [productsError, setProductsError] = useState<string | null>(null)
  const [activeReportTab, setActiveReportTab] = useState("overview")
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)
  const activeFetchRef = useRef(0)
  const lastSuccessfulFetchRef = useRef(0)
  const displayCurrencyRef = useRef("")
  const currencyOptionsRef = useRef<Array<{ value: string; label: string }>>([])
  const defaultCurrencyRef = useRef("")
  const selectedCustomRange = getCustomPeriodRange(period)
  const isCustomRangeValid = Boolean(
    customStartDate &&
      customEndDate &&
      /^\d{4}-\d{2}-\d{2}$/.test(customStartDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(customEndDate) &&
      new Date(customStartDate) <= new Date(customEndDate)
  )
  const fillRateByDayRows = useMemo(
    () => normalizeFillRateByDay(reportData.utilisation.byDay),
    [reportData.utilisation.byDay]
  )
  const hasFillRateByDayData = fillRateByDayRows.some((day) => day.classes > 0)
  
  const fetchReportData = useCallback(
    async (
      requestedPeriod: string,
      requestedLocationId: string,
      options?: { signal?: AbortSignal; manual?: boolean; background?: boolean }
    ) => {
      const fetchId = activeFetchRef.current + 1
      activeFetchRef.current = fetchId
      const isBackground = Boolean(options?.background)
      if (!isBackground) {
        setLoadingReports(true)
      }
      if (!isBackground || !lastSuccessfulFetchRef.current) {
        setReportsError(null)
      }

      try {
        const requestedDisplayCurrency = displayCurrencyRef.current || undefined
        // Currency is a presentation choice. Keep the expensive report query
        // keyed only by period/location, then convert the returned report in
        // the browser so switching GBP/EUR does not trigger another full load.
        const query = buildReportsQuery(
          requestedPeriod,
          requestedLocationId
        )
        const fetchOnce = async (attempt: number): Promise<Response> => {
          const response = await fetch(`/api/studio/reports?${query}${query ? "&" : ""}attempt=${attempt}`, {
            signal: options?.signal,
          })

          if (response.status >= 500 && response.status < 600 && attempt < 1 && !options?.signal?.aborted) {
            await waitFor(200)
            return fetchOnce(attempt + 1)
          }

          return response
        }

        const response = await fetchOnce(0)

        if (!response.ok) {
          throw new Error(`Failed to load reports (${response.status})`)
        }

        const data = await response.json()
        if (activeFetchRef.current !== fetchId) return
        lastSuccessfulFetchRef.current = Date.now()
        const fetchedAt = new Date()
        setLastUpdatedAt(fetchedAt)
        const nextReportLocations = Array.isArray(data?.locations)
          ? data.locations
              .filter((location: { id?: string; name?: string }) => Boolean(location?.id && location?.name))
              .map((location: { id: string; name: string }) => ({ id: location.id, name: location.name }))
          : []
        setReportLocations(nextReportLocations)
        let nextCurrencyOptions = currencyOptionsRef.current
        if (Array.isArray(data?.paymentCurrencies) && data.paymentCurrencies.length > 0) {
          setCurrencyOptions((current) => {
            const values = new Set<string>([
              ...current.map((option) => option.value),
              ...data.paymentCurrencies.map((value: string) => String(value).toLowerCase()).filter(Boolean),
            ])
            const sortedValues = Array.from(values).filter((value) => value !== "all").sort()
            setDisplayCurrency((currentCurrency) => sortedValues.includes(currentCurrency) ? currentCurrency : "")
            nextCurrencyOptions = sortedValues.map((value) => ({ value, label: value.toUpperCase() }))
            currencyOptionsRef.current = nextCurrencyOptions
            return nextCurrencyOptions
          })
        }
        const isPartialResponse = Boolean(data?.partial)

        // Calculate percentages and trends from real data
        const totalRevenue = data.revenue?.total || 0
        const previousRevenue = data.revenue?.previousTotal || 0
        const reportDisplayCurrency = String(data.revenue?.displayCurrency || defaultCurrencyRef.current || "usd").toLowerCase()
        const revenuePercentChange =
          previousRevenue > 0
            ? Math.round((((totalRevenue - previousRevenue) / previousRevenue) * 100) * 10) / 10
            : 0
        const revenueTrend = totalRevenue > previousRevenue ? "up" : totalRevenue < previousRevenue ? "down" : "neutral"
        const revenueBySource = data.revenue?.byClassType?.map((item: { name: string; amount: number }) => ({
          name: item.name,
          amount: item.amount,
          percent: totalRevenue > 0 ? Math.round((item.amount / totalRevenue) * 100) : 0,
          trend: "stable",
          change: 0,
        })) || []

        // Calculate utilisation from classes data
        const totalClasses = data.classes?.total || 0
        const classCapacity = data.classes?.totalCapacity || 0

        // Map booking status
        const bookingsByStatus = data.bookings?.byStatus || []
        const confirmedBookings = bookingsByStatus.find((b: { status: string; count: number }) => b.status === "CONFIRMED")?.count || 0
        const cancelledBookings = bookingsByStatus.find((b: { status: string; count: number }) => b.status === "CANCELLED")?.count || 0
        const serverAttendance = data.classes?.totalAttendance ?? 0
        const fallbackAttendance =
          confirmedBookings +
          (bookingsByStatus.find((b: { status: string; count: number }) => b.status === "COMPLETED")?.count || 0)
        const totalAttendance = serverAttendance > 0 ? serverAttendance : fallbackAttendance
        const avgFill =
          typeof data.classes?.averageFill === "number"
            ? data.classes.averageFill
            : classCapacity > 0
              ? Math.round((totalAttendance / classCapacity) * 100)
              : 0
        const timeSlotRows = Array.isArray(data.classes?.byTimeSlot) ? data.classes.byTimeSlot : []
        const peakSlot = timeSlotRows[0] || null
        const lowestSlot = timeSlotRows.length > 0 ? timeSlotRows[timeSlotRows.length - 1] : null

        // Calculate churn rate
        const totalClients = data.clients?.total || 0
        const activeClients = data.clients?.active || 0
        const churnedClients = data.clients?.churned || 0
        const marketing = data.marketing || {}
        const social = data.social || {}
        const retentionData = data.retention || {}
        const churnRate =
          typeof retentionData.churnRate === "number"
            ? retentionData.churnRate
            : totalClients > 0
              ? Math.round((churnedClients / totalClients) * 100 * 10) / 10
              : 0
        const churnDefinition =
          typeof retentionData.churnDefinition === "string" && retentionData.churnDefinition.trim().length > 0
            ? retentionData.churnDefinition
            : "inactive clients / total clients"

        // Build real data object
        const nextReportData = {
          revenue: {
            basis: data.revenue?.basis || defaultData.revenue.basis,
            total: totalRevenue,
            previousPeriod: previousRevenue,
            grossTotal: data.revenue?.grossTotal || totalRevenue,
            grossPreviousTotal: data.revenue?.grossPreviousTotal || previousRevenue,
            displayCurrency: reportDisplayCurrency,
            byCurrency: Array.isArray(data.revenue?.byCurrency) ? data.revenue.byCurrency : [],
            conversion: data.revenue?.conversion || { estimated: false, source: "" },
            trend: revenueTrend,
            percentChange: revenuePercentChange,
            bySource: revenueBySource,
            monthly: data.revenue?.monthly || [],
            insights: totalRevenue > 0 ? [
              { type: "positive", message: `Revenue is tracking at ${formatCurrency(totalRevenue, reportDisplayCurrency)} this period` },
              { type: "info", message: `${confirmedBookings} bookings confirmed, ${cancelledBookings} cancelled` },
            ] : [
              { type: "warning", message: "No revenue recorded yet. Complete some bookings to see revenue data." },
            ],
          },
          utilisation: {
            averageFill: avgFill,
            previousPeriod: null,
            totalClasses,
            totalAttendance,
            peakUtilisation: peakSlot?.fill ?? avgFill,
            lowestUtilisation: lowestSlot?.fill ?? avgFill,
            byTimeSlot: timeSlotRows,
            byDay: data.classes?.byDay || [],
            topClasses: data.classes?.topClasses || [],
            underperforming: data.classes?.underperforming || [],
            insights: totalClasses > 0 ? [
              { type: "positive", message: `${totalClasses} classes scheduled with ${totalAttendance} attended bookings` },
            ] : [
              { type: "warning", message: "No classes scheduled yet. Add classes to see utilisation data." },
            ],
          },
          bookings: {
            total: data.bookings?.total || 0,
            uniqueClients: data.bookings?.uniqueClients || 0,
            newClientBookings: data.bookings?.newClientBookings || 0,
            averageBookingsPerClient: data.bookings?.averageBookingsPerClient || 0,
            lateCancellationCount: data.bookings?.lateCancellationCount || 0,
            lateCancellationRevenueKept: data.bookings?.lateCancellationRevenueKept || 0,
            cancellationFillRate: data.bookings?.cancellationFillRate || 0,
            byStatus: data.bookings?.byStatus || [],
          },
          instructors:
            Array.isArray(data.instructors)
              ? data.instructors.map((instructor: {
                  id: string
                  name: string
                  classes?: number
                  students?: number
                  attendance?: number
                  avgFill?: number
                  revenue?: number
                  rating?: number | null
                  retention?: number
                  trend?: string
                  specialties?: string[]
                }) => ({
                  id: instructor.id,
                  name: instructor.name,
                  classes: instructor.classes || 0,
                  students: instructor.students || 0,
                  attendance: instructor.attendance || 0,
                  avgFill: instructor.avgFill || 0,
                  revenue: instructor.revenue || 0,
                  rating: typeof instructor.rating === "number" ? instructor.rating : null,
                  retention: instructor.retention || 0,
                  trend: instructor.trend || "stable",
                  specialties: Array.isArray(instructor.specialties) ? instructor.specialties : [],
                }))
              : [],
          series: Array.isArray(data.series) ? data.series : [],
          retention: {
            totalClients,
            activeClients,
            newClients: data.clients?.new || 0,
            churnedClients,
            churnRate,
            churnDefinition,
            previousChurnRate: null,
            avgLifetimeValue: activeClients > 0 ? Math.round(totalRevenue / activeClients) : 0,
            atRiskClients: retentionData.atRiskClients ?? Math.max(0, totalClients - activeClients),
            membershipBreakdown: retentionData.membershipBreakdown || [],
            churnReasons: retentionData.churnReasons || [],
            atRiskList: retentionData.atRiskList || [],
            cohortRetention: retentionData.cohortRetention || [],
            insights: totalClients > 0 ? [
              { type: "positive", message: `${activeClients} active clients out of ${totalClients} total` },
              { type: churnRate > 5 ? "warning" : "info", message: `Current churn rate: ${churnRate}% (${churnDefinition})` },
            ] : [
              { type: "info", message: "No clients yet. Add clients to see retention metrics." },
            ],
          },
          marketing: {
            emailsSent: marketing.emailsSent || 0,
            emailOpenRate: marketing.emailOpenRate || 0,
            emailClickRate: marketing.emailClickRate || 0,
            previousEmailOpenRate: marketing.previousEmailOpenRate || 0,
            previousEmailClickRate: marketing.previousEmailClickRate || 0,
            bookingsFromEmail: marketing.bookingsFromEmail || 0,
            remindersSent: marketing.remindersSent || 0,
            noShowRate: marketing.noShowRate || 0,
            previousNoShowRate: marketing.previousNoShowRate || 0,
            winbackSuccess: marketing.winbackSuccess || 0,
            campaigns: marketing.campaigns || [],
            insights:
              marketing.insights && marketing.insights.length > 0
                ? marketing.insights
                : [{ type: "info", message: "Set up campaigns and automations to track marketing performance." }],
          },
          social: {
            activeFlows: social.activeFlows || 0,
            totalTriggered: social.totalTriggered || 0,
            totalResponded: social.totalResponded || 0,
            totalBooked: social.totalBooked || 0,
            conversionRate: social.conversionRate || 0,
          },
        }
        const finalDisplayCurrency = requestedDisplayCurrency || reportDisplayCurrency
        const finalReportData =
          requestedDisplayCurrency && requestedDisplayCurrency !== reportDisplayCurrency
            ? convertReportDataCurrency(nextReportData, reportDisplayCurrency, requestedDisplayCurrency)
            : nextReportData
        displayCurrencyRef.current = finalDisplayCurrency
        setDisplayCurrency((current) => current || finalDisplayCurrency)
        setReportData(finalReportData)
        writeCachedReportPageState(requestedPeriod, requestedLocationId, undefined, {
          data: finalReportData,
          reportLocations: nextReportLocations,
          currencyOptions: nextCurrencyOptions,
          defaultCurrency: defaultCurrencyRef.current,
          displayCurrency: finalDisplayCurrency,
          lastUpdatedAt: fetchedAt.toISOString(),
          savedAt: fetchedAt.getTime(),
        })
        if (isPartialResponse) {
          setReportsError("Reports are temporarily degraded. Showing fallback data.")
        }
      } catch (error) {
        if (options?.signal?.aborted) return
        if (activeFetchRef.current !== fetchId) return
        console.error("Failed to fetch report data:", error)
        if (!isBackground) {
          setReportsError(error instanceof Error ? error.message : "Failed to load reports")
        }
      } finally {
        if (activeFetchRef.current === fetchId && !isBackground) {
          setLoadingReports(false)
        }
      }
    },
    []
  )

  useEffect(() => {
    const cached = readCachedReportPageState(
      period,
      locationId,
      undefined,
      !lastSuccessfulFetchRef.current
    )
    if (!cached) return

    lastSuccessfulFetchRef.current = cached.savedAt
    displayCurrencyRef.current = cached.displayCurrency || displayCurrencyRef.current
    currencyOptionsRef.current = cached.currencyOptions
    defaultCurrencyRef.current = cached.defaultCurrency
    setReportData(cached.data)
    setReportLocations(cached.reportLocations)
    setCurrencyOptions(cached.currencyOptions)
    setDefaultCurrency(cached.defaultCurrency)
    setDisplayCurrency(cached.displayCurrency)
    setLastUpdatedAt(new Date(cached.lastUpdatedAt))
    setLoadingReports(true)
  }, [period, locationId])

  // Fetch real reports data from API
  useEffect(() => {
    const controller = new AbortController()
    void fetchReportData(period, locationId, { signal: controller.signal })
    return () => controller.abort()
  }, [period, locationId, fetchReportData])

  useEffect(() => {
    const controller = new AbortController()
    async function fetchProductReport() {
      setProductsLoading(true)
      setProductsError(null)
      try {
        const params = new URLSearchParams()
        if (locationId !== "all") params.set("locationId", locationId)
        const response = await fetch(`/api/studio/reports/products${params.size ? `?${params}` : ""}`, {
          cache: "no-store",
          signal: controller.signal,
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) throw new Error(payload?.error || "Failed to load product report")
        setProductReport(payload)
      } catch (error) {
        if (controller.signal.aborted) return
        setProductsError(error instanceof Error ? error.message : "Failed to load product report")
      } finally {
        if (!controller.signal.aborted) setProductsLoading(false)
      }
    }
    void fetchProductReport()
    return () => controller.abort()
  }, [locationId])

  useEffect(() => {
    if (reportLocations.length === 0) return
    const urls = new Set<string>()
    const warmLocationIds = ["all", ...reportLocations.slice(0, 6).map((location) => location.id)]
    warmLocationIds.forEach((warmLocationId) => {
      urls.add(reportsApiUrl(period, warmLocationId))
    })
    ;["7", "30", "90", "365"].forEach((warmPeriod) => {
      urls.add(reportsApiUrl(warmPeriod, locationId))
    })
    prefetchDashboardApi(Array.from(urls))
  }, [locationId, period, reportLocations])

  useEffect(() => {
    const refreshOnReturn = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return
      }

      if (loadingReports) {
        return
      }

      const lastFetchAge = Date.now() - lastSuccessfulFetchRef.current
      if (!lastSuccessfulFetchRef.current || lastFetchAge < 60_000) {
        return
      }

      void fetchReportData(period, locationId, { background: true })
    }

    window.addEventListener("focus", refreshOnReturn)
    document.addEventListener("visibilitychange", refreshOnReturn)

    return () => {
      window.removeEventListener("focus", refreshOnReturn)
      document.removeEventListener("visibilitychange", refreshOnReturn)
    }
  }, [fetchReportData, loadingReports, locationId, period])

  useEffect(() => {
    const fetchFilterMetadata = async () => {
      try {
        const filtersRes = await fetch('/api/studio/reports/filters')
        const filtersData = filtersRes.ok ? await filtersRes.json() : null
        const defaultCurrency = String(filtersData?.defaultCurrency || 'usd').toLowerCase()
        setDefaultCurrency(defaultCurrency)
        const locationsData = filtersData?.locations
        if (Array.isArray(locationsData)) {
          setReportLocations(
            locationsData
              .filter((location: { id?: string; name?: string; isActive?: boolean }) => location.id && location.name && location.isActive !== false)
              .map((location: { id: string; name: string }) => ({ id: location.id, name: location.name }))
          )
        }
        const reportCurrencies = Array.isArray(filtersData?.paymentCurrencies)
          ? filtersData.paymentCurrencies.map((value: string) => String(value).toLowerCase()).filter(Boolean)
          : []
        const uniqueCurrencies = Array.from(
          new Set([...currencyOptionsRef.current.map((option) => option.value), defaultCurrency, ...reportCurrencies])
        ).filter(Boolean).sort()
        defaultCurrencyRef.current = defaultCurrency
        const nextCurrencyOptions = uniqueCurrencies.map((value) => ({ value, label: value.toUpperCase() }))
        currencyOptionsRef.current = nextCurrencyOptions
        setCurrencyOptions(nextCurrencyOptions)
      } catch (error) {
        console.error('Failed to fetch report filters:', error)
      }
    }

    fetchFilterMetadata()
  }, [])

  const handleDisplayCurrencyChange = (nextCurrency: string) => {
    const normalizedCurrency = nextCurrency.toLowerCase()
    const currentCurrency = displayCurrencyRef.current || reportData.revenue.displayCurrency || defaultCurrency || normalizedCurrency
    displayCurrencyRef.current = normalizedCurrency
    setDisplayCurrency(normalizedCurrency)
    setReportData((current) => convertReportDataCurrency(current, currentCurrency, normalizedCurrency))
  }
  
  const handlePeriodChange = (value: string) => {
    if (value === "custom") {
      if (selectedCustomRange) {
        setCustomStartDate(selectedCustomRange.startDate)
        setCustomEndDate(selectedCustomRange.endDate)
      }
      setShowCustomDate(true)
    } else {
      if (!selectedCustomRange && value === period) {
        setShowCustomDate(false)
        return
      }
      setPeriod(value)
      setShowCustomDate(false)
    }
  }

  const applyCustomDateRange = () => {
    if (isCustomRangeValid) {
      const nextPeriod = `${customStartDate}${CUSTOM_PERIOD_SEPARATOR}${customEndDate}`
      if (nextPeriod !== period) {
        setPeriod(nextPeriod)
      }
      setShowCustomDate(false)
    }
  }

  const applyQuickCustomRange = (preset: "today" | "7" | "30" | "month") => {
    const end = new Date()
    const start = new Date(end)

    if (preset === "today") {
      const today = toLocalDateInputValue(end)
      setCustomStartDate(today)
      setCustomEndDate(today)
      return
    }

    if (preset === "month") {
      start.setDate(1)
    } else {
      const days = preset === "7" ? 7 : 30
      start.setDate(end.getDate() - (days - 1))
    }

    setCustomStartDate(toLocalDateInputValue(start))
    setCustomEndDate(toLocalDateInputValue(end))
  }

  const handleReachOut = (client: { id: string; name: string; email: string; phone?: string }) => {
    // Navigate to inbox with client details pre-populated
    const params = new URLSearchParams({
      clientId: client.id,
      clientName: client.name,
      clientEmail: client.email
    })
    if (client.phone) {
      params.set('clientPhone', client.phone)
    }
    router.push(`/studio/inbox?${params.toString()}`)
  }
  
  const getTrendIcon = (trend: string) => {
    if (trend === "up") return <ArrowUpRight className="h-4 w-4 text-emerald-500" />
    if (trend === "down") return <ArrowDownRight className="h-4 w-4 text-red-500" />
    return <Activity className="h-4 w-4 text-gray-400" />
  }
  
  const getInsightIcon = (type: string) => {
    if (type === "positive") return <CheckCircle className="h-4 w-4 text-emerald-500" />
    if (type === "warning") return <AlertTriangle className="h-4 w-4 text-amber-500" />
    return <Zap className="h-4 w-4 text-blue-500" />
  }

  const toggleInstructorSort = useCallback((field: InstructorReportSortField) => {
    setInstructorSort((current) => nextInstructorReportSort(current, field))
  }, [])

  const openMetricDrilldown = useCallback((metric: ReportMetricDrilldownKey) => {
    setSelectedMetric(metric)
  }, [])

  // Get display text for the selected period
  const getPeriodDisplay = () => {
    if (selectedCustomRange) {
      return `${selectedCustomRange.startDate} - ${selectedCustomRange.endDate}`
    }
    switch (period) {
      case 'today': return 'Today'
      case '7': return 'Last 7 days'
      case '30': return 'Last 30 days'
      case '90': return 'Last 90 days'
      case '365': return 'Last year'
      default: return 'Last 30 days'
    }
  }

  const revenueChangeLabel = `${reportData.revenue.percentChange > 0 ? "+" : ""}${reportData.revenue.percentChange}%`
  const selectedLocationName =
    locationId === "all"
      ? "All locations"
      : reportLocations.find((location) => location.id === locationId)?.name || "Selected location"
  const utilisationChange =
    typeof reportData.utilisation.previousPeriod === "number"
      ? reportData.utilisation.averageFill - reportData.utilisation.previousPeriod
      : null
  const utilisationChangeLabel =
    utilisationChange === null ? null : `${utilisationChange > 0 ? "+" : ""}${utilisationChange}%`
  const churnChange =
    typeof reportData.retention.previousChurnRate === "number"
      ? reportData.retention.churnRate - reportData.retention.previousChurnRate
      : null
  const churnChangeLabel =
    churnChange === null ? null : `${churnChange > 0 ? "+" : ""}${Math.abs(churnChange).toFixed(1)}%`
  const peakTimeLabel = reportData.utilisation.byTimeSlot[0]?.time || "No data"
  const lowestTimeLabel =
    reportData.utilisation.byTimeSlot.length > 0
      ? reportData.utilisation.byTimeSlot[reportData.utilisation.byTimeSlot.length - 1]?.time || "No data"
      : "No data"
  const averageRevenuePerClient =
    reportData.retention.activeClients > 0
      ? Math.round(reportData.revenue.total / reportData.retention.activeClients)
      : 0
  const instructorCount = reportData.instructors.length
  const ratedInstructors = reportData.instructors.filter(
    (instructor) => typeof instructor.rating === "number" && instructor.rating > 0
  )
  const instructorAverageFill =
    instructorCount > 0
      ? Math.round(reportData.instructors.reduce((sum, instructor) => sum + instructor.avgFill, 0) / instructorCount)
      : 0
  const instructorTotalClasses = reportData.instructors.reduce((sum, instructor) => sum + instructor.classes, 0)
  const instructorAverageRating =
    ratedInstructors.length > 0
      ? (
          ratedInstructors.reduce((sum, instructor) => sum + (instructor.rating || 0), 0) /
          ratedInstructors.length
        ).toFixed(1)
      : "N/A"
  const sortedInstructors = useMemo(
    () => sortInstructorReportRows(reportData.instructors, instructorSort),
    [instructorSort, reportData.instructors]
  )
  const moneyCurrency = reportData.revenue.displayCurrency || displayCurrency || defaultCurrency || "usd"
  const reportRangeStart = selectedCustomRange?.startDate || null
  const reportRangeEnd = selectedCustomRange?.endDate || null
  const hasOverviewData =
    reportData.revenue.total > 0 ||
    reportData.utilisation.totalClasses > 0 ||
    reportData.utilisation.totalAttendance > 0 ||
    reportData.bookings.total > 0 ||
    reportData.revenue.monthly.some((month) => month.amount > 0)

  const hasReportsData =
    reportData.revenue.total > 0 ||
    reportData.revenue.monthly.length > 0 ||
    reportData.revenue.bySource.length > 0 ||
    reportData.utilisation.totalClasses > 0 ||
    reportData.utilisation.byTimeSlot.length > 0 ||
    reportData.bookings.total > 0 ||
    reportData.instructors.length > 0 ||
    reportData.retention.totalClients > 0 ||
    reportData.marketing.emailsSent > 0 ||
    reportData.marketing.campaigns.length > 0 ||
    reportData.social.totalTriggered > 0 ||
    reportData.social.totalBooked > 0 ||
    reportData.social.activeFlows > 0

  const noShowDelta = reportData.marketing.noShowRate - reportData.marketing.previousNoShowRate
  const noShowTrendLabel = noShowDelta < 0 ? "Down from" : noShowDelta > 0 ? "Up from" : "Flat vs"
  const noShowTrendClass =
    noShowDelta < 0
      ? "bg-emerald-50 text-emerald-700"
      : noShowDelta > 0
        ? "bg-amber-50 text-amber-700"
        : "bg-gray-100 text-gray-700"
  const lastUpdatedLabel = lastUpdatedAt
    ? lastUpdatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : null

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="sticky top-2 z-20 mb-6 flex flex-col gap-4 rounded-2xl bg-gray-50/95 p-4 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-gray-50/80 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold text-gray-900">Reports & Analytics</h1>
          <p className="text-gray-500">
            Showing data for <span className="font-medium text-gray-700">{getPeriodDisplay()}</span>
            <span className="mx-2 text-gray-300">•</span>
            <span className="font-medium text-gray-700">{selectedLocationName}</span>
          </p>
          <Link
            href="/studio/reports/accountant"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-violet-700 hover:text-violet-800"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Monthly export for your accountant
          </Link>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-end lg:w-auto">
          {lastUpdatedLabel ? (
            <div className="inline-flex items-center rounded-full border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 shadow-sm">
              Last updated {lastUpdatedLabel}
            </div>
          ) : null}
          {loadingReports ? (
            <div className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-medium text-violet-700 shadow-sm">
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              Refreshing
            </div>
          ) : null}
          <div className="relative w-full sm:w-auto">
            <Select value={locationId} onValueChange={setLocationId}>
              <SelectTrigger className="w-full bg-white sm:w-[220px]">
                <MapPin className="mr-2 h-4 w-4 text-gray-400" />
                <SelectValue placeholder="All locations" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All locations</SelectItem>
                {reportLocations.map((location) => (
                  <SelectItem key={location.id} value={location.id}>
                    {location.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {currencyOptions.length > 1 ? (
            <div className="relative w-full sm:w-auto">
              <Select value={displayCurrency || moneyCurrency} onValueChange={handleDisplayCurrencyChange}>
                <SelectTrigger className="w-full bg-white sm:w-[150px]">
                  <DollarSign className="mr-2 h-4 w-4 text-gray-400" />
                  <SelectValue placeholder="Currency" />
                </SelectTrigger>
                <SelectContent>
                  {currencyOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="relative w-full sm:w-auto">
            <Select
              value={selectedCustomRange ? 'custom' : period}
              onValueChange={handlePeriodChange}
            >
              <SelectTrigger className="w-full bg-white sm:w-[180px]">
                <Calendar className="h-4 w-4 mr-2 text-gray-400" />
                <SelectValue placeholder="Select period" />
          </SelectTrigger>
              <SelectContent>
            <SelectItem value="today">Today</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
            <SelectItem value="365">Last year</SelectItem>
                <SelectItem value="custom">Custom Range...</SelectItem>
          </SelectContent>
        </Select>
            
            {/* Custom Date Range Picker - positioned under selector, right-aligned */}
            {showCustomDate && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowCustomDate(false)} />
                <Card 
                  className="fixed inset-x-3 top-24 z-50 max-h-[calc(100dvh-7rem)] overflow-y-auto border shadow-xl bg-white sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-[340px]"
                >
                  <CardContent className="p-0">
                    <div className="flex items-center justify-between p-4 border-b bg-gray-50 rounded-t-lg">
                      <h3 className="font-semibold text-gray-900">Select Date Range</h3>
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setShowCustomDate(false)}>
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                    <div className="p-4 space-y-4">
                      <div className="space-y-2">
                        <Label className="text-xs font-medium text-gray-500 uppercase">Quick picks</Label>
                        <div className="grid grid-cols-2 gap-2">
                          <Button type="button" variant="outline" size="sm" onClick={() => applyQuickCustomRange("today")}>
                            Today
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => applyQuickCustomRange("7")}>
                            Last 7 days
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => applyQuickCustomRange("30")}>
                            Last 30 days
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => applyQuickCustomRange("month")}>
                            This month
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Label htmlFor="start-date" className="text-xs font-medium text-gray-500 uppercase">From</Label>
                          <Input 
                            id="start-date"
                            type="date" 
                            value={customStartDate}
                            onChange={(e) => setCustomStartDate(e.target.value)}
                            className="mt-1.5 h-11"
                          />
                        </div>
                        <div>
                          <Label htmlFor="end-date" className="text-xs font-medium text-gray-500 uppercase">To</Label>
                          <Input 
                            id="end-date"
                            type="date" 
                            value={customEndDate}
                            onChange={(e) => setCustomEndDate(e.target.value)}
                            className="mt-1.5 h-11"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-3 pt-2 sm:flex-row">
                        <Button 
                          variant="outline" 
                          className="flex-1"
                          onClick={() => setShowCustomDate(false)}
                        >
                          Cancel
                        </Button>
                        <Button 
                          className="flex-1 bg-violet-600 hover:bg-violet-700"
                          onClick={applyCustomDateRange}
                          disabled={!isCustomRangeValid}
                        >
                          Apply Range
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        </div>
      </div>

      {reportsError && (
        <Card className="mb-4 border border-red-200 bg-red-50">
          <CardContent className="p-3 text-sm text-red-700">
            {reportsError}. Try a shorter date range if this persists.
          </CardContent>
        </Card>
      )}

      {/* Quick Insights Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
                <TrendingUp className="h-6 w-6 text-emerald-600" />
              </div>
              <div>
                <p className="text-gray-500 text-sm font-medium">Revenue Growth</p>
                <p className="text-gray-900 font-bold text-xl sm:text-2xl">{hasOverviewData ? revenueChangeLabel : "No data"}</p>
                <p className="text-gray-400 text-xs">
                  {hasOverviewData ? "vs last period" : "Add classes/bookings to start tracking"}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Link href="/studio/clients?filter=at-risk">
          <Card className="border-0 shadow-sm hover:shadow-md transition-all cursor-pointer h-full">
            <CardContent className="p-6">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
                  <Users className="h-6 w-6 text-amber-600" />
                </div>
                <div>
                  <p className="text-gray-500 text-sm font-medium">At Risk Clients</p>
                  <p className="text-gray-900 font-bold text-xl sm:text-2xl">{reportData.retention.atRiskClients}</p>
                  <p className="text-gray-400 text-xs">Need attention</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>
        
        <Link href="/studio/schedule">
          <Card className="border-0 shadow-sm hover:shadow-md transition-all cursor-pointer h-full">
            <CardContent className="p-6">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-violet-100 flex items-center justify-center flex-shrink-0">
                  <Calendar className="h-6 w-6 text-violet-600" />
                </div>
                <div>
                  <p className="text-gray-500 text-sm font-medium">Peak Time</p>
                  <p className="text-gray-900 font-bold text-xl sm:text-2xl">{peakTimeLabel}</p>
                  <p className="text-gray-400 text-xs">{peakTimeLabel === "No data" ? "No classes tracked yet" : "Most popular slot"}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Tabs */}
      <Tabs value={activeReportTab} onValueChange={setActiveReportTab} className="space-y-6">
        <TabsList className="app-scrollbar w-fit max-w-full justify-start overflow-x-auto bg-white shadow-sm border-0 p-1">
          <TabsTrigger value="overview" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <BarChart3 className="h-4 w-4 mr-2" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="revenue" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <DollarSign className="h-4 w-4 mr-2" />
            Revenue
          </TabsTrigger>
          <TabsTrigger value="utilisation" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <PieChart className="h-4 w-4 mr-2" />
            Utilisation
          </TabsTrigger>
          <TabsTrigger value="instructors" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <GraduationCap className="h-4 w-4 mr-2" />
            Instructors
          </TabsTrigger>
          <TabsTrigger value="retention" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Users className="h-4 w-4 mr-2" />
            Retention
          </TabsTrigger>
          <TabsTrigger value="products" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Package className="h-4 w-4 mr-2" />
            Products
          </TabsTrigger>
          <TabsTrigger value="marketing" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Mail className="h-4 w-4 mr-2" />
            Marketing
          </TabsTrigger>
          <TabsTrigger value="promotions" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Tag className="h-4 w-4 mr-2" />
            Promo codes
          </TabsTrigger>
          <TabsTrigger value="website" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Globe className="h-4 w-4 mr-2" />
            Website
          </TabsTrigger>
          <TabsTrigger value="social" className="shrink-0 whitespace-nowrap px-3 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Instagram className="h-4 w-4 mr-2" />
            Social Media
          </TabsTrigger>
        </TabsList>

        {!loadingReports && !hasReportsData && activeReportTab !== "products" && activeReportTab !== "promotions" ? (
          <Card className="border-0 shadow-sm">
            <CardContent className="p-10 text-center">
              <div className="w-14 h-14 rounded-full bg-violet-100 flex items-center justify-center mx-auto mb-4">
                <BarChart3 className="h-7 w-7 text-violet-600" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">No data for this period</h3>
              <p className="text-gray-500 mb-6 max-w-md mx-auto">
                We don&apos;t have enough reporting data yet. Try another date range or check back after more classes, bookings, and campaigns are tracked.
              </p>
              <Button onClick={() => setPeriod("30")} className="bg-violet-600 hover:bg-violet-700">
                View last 30 days
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
        {/* Overview Tab */}
        <TabsContent value="overview" className="space-y-6">
          {!loadingReports && !hasOverviewData && (
            <Card className="border-0 shadow-sm border-dashed border-gray-300 bg-white">
              <CardContent className="p-8 text-center">
                <BarChart3 className="mx-auto mb-3 h-10 w-10 text-gray-300" />
                <h3 className="text-lg font-semibold text-gray-900">No report data yet</h3>
                <p className="mt-1 text-sm text-gray-500">
                  Reports will populate after classes run and bookings/payments are recorded.
                </p>
              </CardContent>
            </Card>
          )}
      {/* Summary Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("revenue")}>
              <CardContent className="flex h-full flex-col p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <DollarSign className="h-5 w-5 text-emerald-600" />
                  </div>
                  <Badge variant="secondary" className="bg-emerald-50 text-emerald-700">
                    {reportData.revenue.percentChange >= 0 ? (
                      <ArrowUpRight className="h-3 w-3 mr-1" />
                    ) : (
                      <ArrowDownRight className="h-3 w-3 mr-1" />
                    )}
                    {revenueChangeLabel}
                  </Badge>
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{formatCurrency(reportData.revenue.total, moneyCurrency)}</p>
                <p className="text-sm text-gray-500">Revenue</p>
          </CardContent>
        </Card>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("fillRate")}>
              <CardContent className="flex h-full flex-col p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Percent className="h-5 w-5 text-violet-600" />
                  </div>
                  {utilisationChangeLabel ? (
                    <Badge variant="secondary" className="bg-violet-50 text-violet-700">
                      {utilisationChangeLabel}
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="bg-gray-100 text-gray-700">
                      Selected period
                    </Badge>
                  )}
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.utilisation.averageFill}%</p>
                <p className="text-sm text-gray-500">Avg. Class Fill</p>
          </CardContent>
        </Card>

            <Link href="/studio/clients">
              <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md">
                <CardContent className="flex h-full flex-col p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                      <UserPlus className="h-5 w-5 text-blue-600" />
            </div>
                    <Badge variant="secondary" className="bg-blue-50 text-blue-700">
                      +{reportData.retention.newClients}
                    </Badge>
                  </div>
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.retention.activeClients}</p>
                  <p className="text-sm text-gray-500">Active Clients</p>
                  <p className="mt-auto pt-1 text-xs text-gray-400">
                    {reportData.retention.newClients} new in the selected period
                  </p>
          </CardContent>
        </Card>
            </Link>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => router.push('/studio/reports?tab=retention')}>
              <CardContent className="flex h-full flex-col p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                    <UserMinus className="h-5 w-5 text-amber-600" />
                  </div>
                  {churnChangeLabel ? (
                    <Badge variant="secondary" className="bg-emerald-50 text-emerald-700">
                      {churnChange !== null && churnChange <= 0 ? (
                        <ArrowDownRight className="h-3 w-3 mr-1" />
                      ) : (
                        <ArrowUpRight className="h-3 w-3 mr-1" />
                      )}
                      {churnChangeLabel}
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="bg-gray-100 text-gray-700">
                      Selected period
                    </Badge>
                  )}
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.retention.churnRate}%</p>
                <p className="text-sm text-gray-500">Churn Rate</p>
                <p className="mt-auto pt-1 text-xs text-gray-400">{reportData.retention.churnDefinition}</p>
          </CardContent>
        </Card>
      </div>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-4 flex items-center gap-2">
                <Activity className="h-5 w-5 text-violet-600" />
                <h3 className="font-semibold text-gray-900">Booking Intelligence</h3>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <button type="button" className="rounded-lg border border-gray-100 bg-gray-50 p-4 text-left transition-colors hover:bg-white" onClick={() => openMetricDrilldown("bookings")}>
                  <p className="text-sm text-gray-500">Total Bookings</p>
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.bookings.total.toLocaleString()}</p>
                  <p className="text-xs text-gray-500 mt-1">Non-cancelled bookings in selected period</p>
                </button>
                <button type="button" className="rounded-lg border border-gray-100 bg-gray-50 p-4 text-left transition-colors hover:bg-white" onClick={() => openMetricDrilldown("uniqueClients")}>
                  <p className="text-sm text-gray-500">Booked Clients (Unique)</p>
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.bookings.uniqueClients.toLocaleString()}</p>
                  <p className="text-xs text-gray-500 mt-1">Each client counts once, even with multiple bookings</p>
                </button>
                <button type="button" className="rounded-lg border border-gray-100 bg-gray-50 p-4 text-left transition-colors hover:bg-white" onClick={() => openMetricDrilldown("newClients")}>
                  <p className="text-sm text-gray-500">Bookings from New Clients</p>
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.bookings.newClientBookings.toLocaleString()}</p>
                  <p className="text-xs text-gray-500 mt-1">
                    Avg {reportData.bookings.averageBookingsPerClient.toFixed(2)} bookings per booked client
                  </p>
                </button>
              </div>
            </CardContent>
          </Card>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Revenue Trend */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-gray-900">Revenue Trend</h3>
                  <span className="text-sm text-gray-500">Last 6 months</span>
                </div>
                <div className="flex items-end justify-between h-40 gap-2">
                  {reportData.revenue.monthly.map((month, i) => {
                    const maxAmount = Math.max(...reportData.revenue.monthly.map((m) => m.amount), 0)
                    const height = maxAmount > 0 ? (month.amount / maxAmount) * 100 : 0
                    return (
                      <div key={i} className="flex-1 flex flex-col items-center gap-1">
                        <span className="text-xs font-medium text-gray-900">{formatCurrency(month.amount, moneyCurrency)}</span>
                        <div className="w-full relative">
                          <div 
                            className={`w-full rounded-t ${month.amount > 0 ? 'bg-violet-500' : 'bg-gray-200'}`}
                            style={{ height: `${height}px` }}
                          />
                        </div>
                        <span className="text-xs text-gray-500">{month.month}</span>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>

            {/* Utilisation by Day */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-gray-900">Class Fill Rate by Day</h3>
                  <Link href="/studio/schedule">
                    <Button variant="ghost" size="sm" className="text-violet-600">
                      View Schedule
                      <ExternalLink className="h-3 w-3 ml-1" />
                    </Button>
                  </Link>
                </div>
                <div className="h-48">
                  {hasFillRateByDayData ? (
                    <div className="grid h-full grid-cols-7 items-end gap-2">
                      {fillRateByDayRows.map((day) => {
                        const fill = Math.max(0, Math.min(100, day.fill))
                        const isAboveAvg = fill >= reportData.utilisation.averageFill
                        return (
                          <div key={day.day} className="flex h-full min-w-0 flex-col items-center justify-end gap-2">
                            <span className="text-xs font-semibold text-gray-900">{fill}%</span>
                            <div className="flex h-28 w-full items-end rounded-md bg-gray-100">
                              <div
                                className={`w-full rounded-md transition-all ${
                                  isAboveAvg ? "bg-emerald-500" : "bg-amber-500"
                                }`}
                                style={{ height: `${Math.max(fill, 3)}%` }}
                                aria-label={`${day.day} fill rate ${fill}% across ${day.classes} classes`}
                                title={`${day.day}: ${fill}% fill across ${day.classes} classes`}
                              />
                            </div>
                            <div className="text-center leading-tight">
                              <p className="text-xs font-medium text-gray-700">{day.day}</p>
                              <p className="text-[11px] text-gray-400">{day.classes} cls</p>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-center">
                      <BarChart3 className="mb-2 h-5 w-5 text-gray-400" />
                      <p className="text-sm font-medium text-gray-700">No class fill data yet</p>
                      <p className="mt-1 text-xs text-gray-500">Classes with attendance will appear here.</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Alerts & At-Risk */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* At-Risk Clients */}
            <Card className="border-0 shadow-sm border-l-4 border-l-amber-500">
              <CardContent className="p-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-500" />
                    <h3 className="font-semibold text-gray-900">Clients at Risk</h3>
                  </div>
                  <Badge variant="secondary" className="bg-amber-50 text-amber-700">
                    {reportData.retention.atRiskClients} clients
                  </Badge>
                </div>
                <div className="space-y-3">
                  {reportData.retention.atRiskList.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4 text-sm text-gray-500">
                      No at-risk clients in this period.
                    </div>
                  ) : (
                    reportData.retention.atRiskList.map((client) => (
                      <div key={client.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <Link href={`/studio/clients/${client.id}`} className="flex items-center gap-3 flex-1 hover:opacity-70 transition-opacity">
                          <div className={`w-2 h-2 rounded-full ${
                            client.status === 'high-risk' ? 'bg-red-500' : 'bg-amber-500'
                          }`} />
                          <div>
                            <p className="font-medium text-gray-900">{client.name}</p>
                            <p className="text-sm text-gray-500">Last visit: {client.lastVisit}</p>
                          </div>
                        </Link>
                        <Button 
                          variant="outline" 
                          size="sm"
                          onClick={() => handleReachOut({ id: client.id, name: client.name, email: client.email })}
                        >
                          <Mail className="h-4 w-4 mr-1" />
                          Reach Out
                        </Button>
                      </div>
                    ))
                  )}
                </div>
                <Link href="/studio/clients?filter=at-risk">
                  <Button variant="ghost" className="w-full mt-4 text-amber-600">
                    View All At-Risk Clients
                    <ChevronRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
              </CardContent>
            </Card>

            {/* Quick Actions */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Suggested Actions</h3>
                  <div className="space-y-3">
                  {[
                    ...reportData.revenue.insights,
                    ...reportData.utilisation.insights.slice(0, 1),
                    ...reportData.retention.insights.slice(0, 1)
                  ].map((insight, i) => (
                    <div key={i} className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg">
                      {getInsightIcon(insight.type)}
                      <p className="text-sm text-gray-700">{insight.message}</p>
                      </div>
                    ))}
                  </div>
                <div className="grid grid-cols-2 gap-3 mt-4">
                  <Link href="/studio/marketing">
                    <Button variant="outline" className="w-full">
                      <Mail className="h-4 w-4 mr-2" />
                      Marketing
                    </Button>
                  </Link>
                  <Link href="/studio/schedule">
                    <Button variant="outline" className="w-full">
                      <Calendar className="h-4 w-4 mr-2" />
                      Schedule
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Revenue Tab */}
        <TabsContent value="revenue" className="space-y-6">
          {/* Revenue Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <p className="text-sm text-gray-500 mb-1">Revenue after refunds</p>
                <p className="text-3xl font-bold text-gray-900">{formatCurrency(reportData.revenue.total, moneyCurrency)}</p>
                <p className="mt-1 text-xs text-gray-500">
                  {reportData.revenue.basis.description} Legacy payments without a settlement time use their creation time.
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <Badge variant="secondary" className="bg-emerald-50 text-emerald-700">
                    {reportData.revenue.percentChange >= 0 ? (
                      <ArrowUpRight className="h-3 w-3 mr-1" />
                    ) : (
                      <ArrowDownRight className="h-3 w-3 mr-1" />
                    )}
                    {revenueChangeLabel}
                  </Badge>
                  <span className="text-sm text-gray-500">vs last period</span>
                </div>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <p className="text-sm text-gray-500 mb-1">Gross Sales</p>
                <p className="text-3xl font-bold text-gray-900">{formatCurrency(reportData.revenue.grossTotal, moneyCurrency)}</p>
                <p className="text-sm text-gray-500 mt-2">Before refunds and failed payments</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <p className="text-sm text-gray-500 mb-1">Previous Period</p>
                <p className="text-3xl font-bold text-gray-900">{formatCurrency(reportData.revenue.previousPeriod, moneyCurrency)}</p>
                <p className="text-sm text-gray-500 mt-2">Comparison baseline</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <p className="text-sm text-gray-500 mb-1">Avg. Per Client</p>
                <p className="text-3xl font-bold text-gray-900">{formatCurrency(averageRevenuePerClient, moneyCurrency)}</p>
                <p className="text-sm text-gray-500 mt-2">Revenue per active client</p>
              </CardContent>
            </Card>
                </div>

          {/* Revenue by Source */}
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Revenue by Source</h3>
              <p className="text-sm text-gray-500 mb-6">Where is your revenue coming from?</p>
              
              <div className="space-y-4">
                {reportData.revenue.bySource.map((source, i) => (
                  <div key={i}>
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-3">
                        <span className="font-medium text-gray-900">{source.name}</span>
                        <Badge variant="secondary" className="bg-gray-100 text-gray-700">
                          {source.percent}% share
                        </Badge>
                </div>
                      <span className="font-bold text-gray-900">{formatCurrency(source.amount, moneyCurrency)}</span>
                </div>
                    <div className="w-full bg-gray-100 rounded-full h-3">
                      <div 
                        className={`h-3 rounded-full ${
                          i === 0 ? 'bg-violet-500' : i === 1 ? 'bg-blue-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${source.percent}%` }}
                      />
                    </div>
                    <p className="text-sm text-gray-500 mt-1">{source.percent}% of total revenue</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {reportData.revenue.byCurrency.length > 1 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="font-semibold text-gray-900">Currency Split</h3>
                    <p className="text-sm text-gray-500">Original imported payment totals by currency.</p>
                  </div>
                  {reportData.revenue.conversion.estimated ? (
                    <Badge variant="secondary" className="w-fit bg-amber-50 text-amber-700">
                      Converted estimate shown in {moneyCurrency.toUpperCase()}
                    </Badge>
                  ) : null}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {reportData.revenue.byCurrency.map((item) => (
                    <div key={item.currency} className="rounded-lg border border-gray-100 bg-gray-50 p-4">
                      <p className="text-sm font-medium text-gray-500">{item.currency.toUpperCase()}</p>
                      <p className="mt-1 text-2xl font-bold text-gray-900">
                        {formatCurrency(item.amount, item.currency)}
                      </p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* Revenue Insights */}
          <Card className="border-0 shadow-sm bg-violet-50">
            <CardContent className="p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Revenue Insights</h3>
              <div className="space-y-3">
                {reportData.revenue.insights.map((insight, i) => (
                  <div key={i} className="flex items-start gap-3">
                    {getInsightIcon(insight.type)}
                    <p className="text-sm text-gray-700">{insight.message}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Utilisation Tab */}
        <TabsContent value="utilisation" className="space-y-6">
          {/* Utilisation Summary */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("fillRate")}>
              <CardContent className="flex h-full flex-col p-4">
                <p className="text-sm text-gray-500 mb-1">Average Fill Rate</p>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.utilisation.averageFill}%</p>
                {utilisationChangeLabel ? (
                  <Badge variant="secondary" className="mt-2 bg-emerald-50 text-emerald-700">
                    {utilisationChangeLabel} vs last period
                  </Badge>
                ) : (
                  <p className="mt-2 text-sm text-gray-500">Selected period</p>
                )}
              </CardContent>
            </Card>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("classes")}>
              <CardContent className="flex h-full flex-col p-4">
                <p className="text-sm text-gray-500 mb-1">Total Classes</p>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.utilisation.totalClasses}</p>
                <p className="mt-auto pt-2 text-sm text-gray-500">This period</p>
              </CardContent>
            </Card>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("fillRate")}>
              <CardContent className="flex h-full flex-col p-4">
                <p className="text-sm text-gray-500 mb-1">Peak Utilisation</p>
                <p className="text-2xl font-bold text-emerald-600">{reportData.utilisation.peakUtilisation}%</p>
                <p className="mt-auto pt-2 text-sm text-gray-500">
                  {peakTimeLabel === "No data" ? "No classes tracked yet" : peakTimeLabel}
                </p>
              </CardContent>
            </Card>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("fillRate")}>
              <CardContent className="flex h-full flex-col p-4">
                <p className="text-sm text-gray-500 mb-1">Lowest Utilisation</p>
                <p className="text-2xl font-bold text-amber-600">{reportData.utilisation.lowestUtilisation}%</p>
                <p className="mt-auto pt-2 text-sm text-gray-500">
                  {lowestTimeLabel === "No data" ? "No classes tracked yet" : lowestTimeLabel}
                </p>
              </CardContent>
            </Card>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("lateCancellationRevenueKept")}>
              <CardContent className="flex h-full flex-col p-4">
                <p className="text-sm text-gray-500 mb-1">Non-refundable Revenue Kept</p>
                <p className="text-2xl font-bold text-gray-900">
                  {formatCurrency(reportData.bookings.lateCancellationRevenueKept, moneyCurrency)}
                </p>
                <p className="mt-auto pt-2 text-sm text-gray-500">Revenue retained from classes in the selected period</p>
              </CardContent>
            </Card>

            <Card className="h-full cursor-pointer border-0 shadow-sm transition-shadow hover:shadow-md" onClick={() => openMetricDrilldown("lateCancellationCount")}>
              <CardContent className="flex h-full flex-col p-4">
                <p className="text-sm text-gray-500 mb-1">Non-refundable Capacity Share</p>
                <p className="text-2xl font-bold text-gray-900">{reportData.bookings.cancellationFillRate}%</p>
                <p className="mt-auto pt-2 text-sm text-gray-500">
                  {reportData.bookings.lateCancellationCount.toLocaleString()} non-refundable cancellations vs class capacity
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Time Slot Analysis */}
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-semibold text-gray-900">Fill Rate by Time Slot</h3>
                  <p className="text-sm text-gray-500">Which times are performing best?</p>
                </div>
                <Link href="/studio/schedule">
                  <Button variant="outline" size="sm">
                    <Calendar className="h-4 w-4 mr-2" />
                    View Schedule
                  </Button>
                </Link>
              </div>
              
                  <div className="space-y-3">
                {reportData.utilisation.byTimeSlot.map((slot, i) => {
                  const isGood = slot.fill >= 80
                  const isBad = slot.fill < 60
                  return (
                    <div key={i} className="flex items-center gap-4">
                      <span className="text-sm font-medium text-gray-700 w-16 sm:w-20">{slot.time}</span>
                      <div className="flex-1 bg-gray-100 rounded-full h-4">
                        <div 
                          className={`h-4 rounded-full ${
                            isGood ? 'bg-emerald-500' : isBad ? 'bg-amber-500' : 'bg-violet-500'
                          }`}
                          style={{ width: `${slot.fill}%` }}
                        />
                      </div>
                      <span className={`text-sm font-bold w-10 sm:w-12 text-right ${
                        isGood ? 'text-emerald-600' : isBad ? 'text-amber-600' : 'text-gray-900'
                      }`}>{slot.fill}%</span>
                      <span className="text-sm text-gray-500 text-right sm:text-left w-auto sm:w-20">{slot.classes} classes</span>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          {/* Top & Underperforming */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-0 shadow-sm border-l-4 border-l-emerald-500">
              <CardContent className="p-6">
                <div className="flex items-center gap-2 mb-4">
                  <TrendingUp className="h-5 w-5 text-emerald-500" />
                  <h3 className="font-semibold text-gray-900">Top Performing Classes</h3>
                </div>
                <div className="space-y-3">
                  {reportData.utilisation.topClasses.map((cls) => (
                    <Link key={cls.id} href="/studio/schedule">
                      <div className="flex items-center justify-between p-3 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer">
                        <div>
                          <p className="font-medium text-gray-900">{cls.name}</p>
                          {cls.waitlist > 0 && (
                            <p className="text-sm text-emerald-600">+{cls.waitlist} on waitlist</p>
                          )}
                        </div>
                        <Badge className="bg-emerald-500">{cls.fill}% full</Badge>
                      </div>
                    </Link>
                    ))}
                  </div>
                <p className="text-sm text-emerald-600 mt-4">
                  💡 Consider adding more capacity to these time slots
                </p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm border-l-4 border-l-amber-500">
              <CardContent className="p-6">
                <div className="flex items-center gap-2 mb-4">
                  <TrendingDown className="h-5 w-5 text-amber-500" />
                  <h3 className="font-semibold text-gray-900">Underperforming Classes</h3>
                </div>
                <div className="space-y-3">
                  {reportData.utilisation.underperforming.map((cls) => (
                    <Link key={cls.id} href="/studio/schedule">
                      <div className="flex items-center justify-between p-3 bg-amber-50 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer">
                        <div>
                          <p className="font-medium text-gray-900">{cls.name}</p>
                          <p className="text-sm text-gray-500">Avg: {cls.avgFill}%</p>
                        </div>
                        <Badge variant="secondary" className="bg-amber-100 text-amber-700">{cls.fill}% fill</Badge>
                      </div>
                    </Link>
                  ))}
                </div>
                <p className="text-sm text-amber-600 mt-4">
                  💡 Consider adjusting times or promoting these slots
                </p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Instructors Tab */}
        <TabsContent value="instructors" className="space-y-6">
          {/* Summary Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">Total Instructors</p>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{instructorCount}</p>
                <p className="text-sm text-gray-500 mt-2">Active teachers</p>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">Avg. Fill Rate</p>
                <p className="text-2xl font-bold text-emerald-600">{instructorAverageFill}%</p>
                <p className="text-sm text-gray-500 mt-2">Across all instructors</p>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">Total Classes</p>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{instructorTotalClasses}</p>
                <p className="text-sm text-gray-500 mt-2">This period</p>
              </CardContent>
            </Card>
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">Avg. Rating</p>
                <div className="flex items-center gap-1">
                  <Star className="h-5 w-5 text-amber-400 fill-amber-400" />
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{instructorAverageRating}</p>
                </div>
                <p className="text-sm text-gray-500 mt-2">
                  {ratedInstructors.length > 0 ? "Client ratings" : "Ratings unavailable"}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="font-semibold text-gray-900">Instructor Performance</h3>
                  <p className="text-sm text-gray-500">Fair visibility into teaching activity and contribution</p>
                </div>
                <Link href="/studio/teachers">
                  <Button variant="outline" size="sm">
                    <Users className="h-4 w-4 mr-2" />
                    View All Teachers
                  </Button>
                </Link>
              </div>
              
              {loadingReports && reportData.instructors.length === 0 && !lastSuccessfulFetchRef.current ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
                  <span className="ml-2 text-gray-500">Loading instructors...</span>
                </div>
              ) : reportData.instructors.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-8 text-center">
                  <GraduationCap className="mx-auto mb-3 h-8 w-8 text-gray-300" />
                  <p className="text-sm font-medium text-gray-700">No instructor data yet for this period.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-gray-200">
                        <th className="py-3 px-2 text-left text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("name")}>
                            Instructor
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("classes")}>
                            Classes
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("students")}>
                            Students
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("attendance")}>
                            Attendance
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("avgFill")}>
                            Fill Rate
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("retention")}>
                            Retention
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("revenue")}>
                            Revenue
                          </button>
                        </th>
                        <th className="py-3 px-2 text-right text-sm font-medium text-gray-500">
                          <button type="button" className="inline-flex items-center gap-1" onClick={() => toggleInstructorSort("rating")}>
                            Rating
                          </button>
                        </th>
                        <th className="text-right py-3 px-2 text-sm font-medium text-gray-500"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedInstructors.map((instructor) => (
                        <tr 
                          key={instructor.id} 
                          className="border-b border-gray-100 hover:bg-violet-50 cursor-pointer transition-colors"
                          onClick={() => router.push(`/studio/teachers/${instructor.id}`)}
                        >
                          <td className="py-4 px-2">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center text-violet-700 font-medium flex-shrink-0">
                                {instructor.name.split(' ').map(n => n[0]).join('')}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <p className="font-medium text-gray-900">{instructor.name}</p>
                                  {getTrendIcon(instructor.trend)}
                                </div>
                                <div className="flex flex-wrap gap-1 mt-0.5">
                                  {instructor.specialties.slice(0, 2).map((s, j) => (
                                    <Badge key={j} variant="secondary" className="text-xs">{s}</Badge>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-4 px-2 text-right font-semibold text-gray-900">{instructor.classes}</td>
                          <td className="py-4 px-2 text-right text-gray-700">{instructor.students}</td>
                          <td className="py-4 px-2 text-right text-gray-700">{instructor.attendance}</td>
                          <td className="py-4 px-2 text-right">
                            <Badge className={`${instructor.avgFill >= 80 ? 'bg-emerald-100 text-emerald-700' : instructor.avgFill >= 60 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                              {instructor.avgFill}%
                            </Badge>
                          </td>
                          <td className="py-4 px-2 text-right">
                            <Badge className={`${instructor.retention >= 70 ? 'bg-emerald-100 text-emerald-700' : instructor.retention >= 45 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                              {instructor.retention}%
                            </Badge>
                          </td>
                          <td className="py-4 px-2 text-right font-semibold text-gray-900">{formatCurrency(instructor.revenue, moneyCurrency)}</td>
                          <td className="py-4 px-2 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Star className="h-4 w-4 text-amber-400 fill-amber-400" />
                              <span className="font-semibold text-gray-900">
                                {typeof instructor.rating === "number" && instructor.rating > 0
                                  ? instructor.rating.toFixed(1)
                                  : "N/A"}
                              </span>
                            </div>
                          </td>
                          <td className="py-4 px-2 text-right">
                            <ChevronRight className="h-5 w-5 text-gray-400" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Instructor Insights */}
              <div className="mt-6 p-4 bg-violet-50 rounded-lg">
                <h4 className="font-medium text-gray-900 mb-3">Instructor Insights</h4>
                <div className="space-y-2">
                  <div className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-gray-700">Top performers consistently fill 85%+ of their classes</p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Zap className="h-4 w-4 text-blue-500 mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-gray-700">Morning slots tend to have higher instructor ratings</p>
                  </div>
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-gray-700">Consider cross-training for better schedule flexibility</p>
                  </div>
                </div>
              </div>
              </CardContent>
            </Card>
        </TabsContent>

        {/* Retention Tab */}
        <TabsContent value="retention" className="space-y-6">
          {/* Retention Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link href="/studio/clients">
              <Card className="border-0 shadow-sm hover:shadow-md transition-shadow cursor-pointer">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Users className="h-5 w-5 text-blue-500" />
                  </div>
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.retention.activeClients}</p>
                  <p className="text-sm text-gray-500">Active Clients</p>
                </CardContent>
              </Card>
            </Link>

            <Link href="/studio/clients?filter=new">
              <Card className="border-0 shadow-sm hover:shadow-md transition-shadow cursor-pointer">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <UserPlus className="h-5 w-5 text-emerald-500" />
                  </div>
                  <p className="text-2xl font-bold text-emerald-600">+{reportData.retention.newClients}</p>
                  <p className="text-sm text-gray-500">New This Period</p>
                </CardContent>
              </Card>
            </Link>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-2">
                  <UserMinus className="h-5 w-5 text-red-500" />
                </div>
                <p className="text-2xl font-bold text-red-600">{reportData.retention.churnedClients}</p>
                <p className="text-sm text-gray-500">Churned</p>
              </CardContent>
            </Card>

            <Link href="/studio/clients?filter=at-risk">
              <Card className="border-0 shadow-sm hover:shadow-md transition-shadow cursor-pointer">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle className="h-5 w-5 text-amber-500" />
                  </div>
                  <p className="text-2xl font-bold text-amber-600">{reportData.retention.atRiskClients}</p>
                  <p className="text-sm text-gray-500">At Risk</p>
                </CardContent>
              </Card>
            </Link>
          </div>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-5">
              <h3 className="font-semibold text-gray-900">How We Calculate Churn</h3>
              <p className="mt-1 text-sm text-gray-600">
                Churn Rate = Churned Clients ÷ Total Clients in your studio for the selected period.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 text-sm text-gray-700 sm:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-xs uppercase tracking-wide text-gray-500">Formula</p>
                  <p className="font-medium">
                    {reportData.retention.churnedClients} / {reportData.retention.totalClients} = {reportData.retention.churnRate}%
                  </p>
                  <p className="mt-1 text-xs text-gray-500">{reportData.retention.churnDefinition}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-xs uppercase tracking-wide text-gray-500">At Risk Rule</p>
                  <p className="font-medium">
                    Active clients with no attended booking in the last 14 days.
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    High risk is 30+ days without an attended booking.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Churn & Retention Details */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Cohort Retention */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Retention by Tenure</h3>
                <p className="text-sm text-gray-500 mb-4">How long do clients stay?</p>
                <div className="space-y-3">
                  {reportData.retention.cohortRetention.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4 text-sm text-gray-500">
                      No cohort retention data yet.
                    </div>
                  ) : (
                    reportData.retention.cohortRetention.map((cohort, i) => (
                      <div key={i}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-sm font-medium text-gray-700">{cohort.cohort}</span>
                          <span className={`text-sm font-bold ${
                            cohort.retained >= 80 ? 'text-emerald-600' : 
                            cohort.retained >= 60 ? 'text-amber-600' : 'text-red-600'
                          }`}>{cohort.retained}% retained</span>
                        </div>
                        <div className="w-full bg-gray-100 rounded-full h-2">
                          <div 
                            className={`h-2 rounded-full ${
                              cohort.retained >= 80 ? 'bg-emerald-500' : 
                              cohort.retained >= 60 ? 'bg-amber-500' : 'bg-red-500'
                            }`}
                            style={{ width: `${cohort.retained}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <p className="text-sm text-violet-600 mt-4">
                  💡 Focus on first-month retention to improve overall numbers
                </p>
              </CardContent>
            </Card>

            {/* Churn Reasons */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Why Clients Leave</h3>
                <p className="text-sm text-gray-500 mb-4">Understanding churn reasons</p>
                <div className="space-y-3">
                  {reportData.retention.churnReasons.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4 text-sm text-gray-500">
                      No churn reasons recorded for this period.
                    </div>
                  ) : (
                    reportData.retention.churnReasons.map((reason, i) => (
                      <div key={i} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <span className="text-gray-700">{reason.reason}</span>
                        <Badge variant="secondary">{reason.count} clients</Badge>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* At-Risk Clients */}
          <Card className="border-0 shadow-sm border-l-4 border-l-amber-500">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-500" />
                  <h3 className="font-semibold text-gray-900">At-Risk Clients</h3>
                </div>
                <span className="text-sm text-gray-500">No booking in 14+ days</span>
              </div>
              <div className="space-y-3">
                {reportData.retention.atRiskList.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-amber-200 bg-amber-50/50 p-4 text-sm text-amber-700">
                    No at-risk clients found in this period.
                  </div>
                ) : (
                  reportData.retention.atRiskList.map((client) => (
                    <div key={client.id} className="flex items-center justify-between p-4 bg-amber-50 rounded-lg">
                      <Link href={`/studio/clients/${client.id}`} className="flex items-center gap-3 flex-1">
                        <div className={`w-3 h-3 rounded-full ${
                          client.status === 'high-risk' ? 'bg-red-500' : 'bg-amber-500'
                        }`} />
                        <div>
                          <p className="font-medium text-gray-900">{client.name}</p>
                          <p className="text-sm text-gray-500">Last: {client.lastVisit} • {client.visits} total visits</p>
                        </div>
                      </Link>
                      <div className="flex items-center gap-2">
                        <Link href={`/studio/clients/${client.id}`}>
                          <Button variant="ghost" size="sm">
                            <Eye className="h-4 w-4" />
                          </Button>
                        </Link>
                        <Button 
                          variant="outline" 
                          size="sm"
                          onClick={() => handleReachOut({ id: client.id, name: client.name, email: client.email })}
                        >
                          <Mail className="h-4 w-4 mr-2" />
                          Reach Out
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <Link href="/studio/clients?filter=at-risk">
                <Button variant="ghost" className="w-full mt-4 text-amber-600">
                  View All At-Risk Clients ({reportData.retention.atRiskClients})
                  <ChevronRight className="h-4 w-4 ml-2" />
                </Button>
              </Link>
            </CardContent>
          </Card>

          {/* Retention Insights */}
          <Card className="border-0 shadow-sm bg-blue-50">
            <CardContent className="p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Retention Insights</h3>
              <div className="space-y-3">
                {reportData.retention.insights.map((insight, i) => (
                  <div key={i} className="flex items-start gap-3">
                    {getInsightIcon(insight.type)}
                    <p className="text-sm text-gray-700">{insight.message}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Marketing Tab */}
        <TabsContent value="marketing" className="space-y-6">
          {/* Marketing Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link href="/studio/marketing">
              <Card className="border-0 shadow-sm hover:shadow-md transition-shadow cursor-pointer">
                <CardContent className="p-4">
                  <p className="text-sm text-gray-500 mb-1">Emails Sent</p>
                  <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.marketing.emailsSent.toLocaleString()}</p>
                  <p className="text-sm text-gray-500 mt-2">{reportData.marketing.emailOpenRate}% open rate</p>
                </CardContent>
              </Card>
            </Link>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">Booked Email Recipients</p>
                <p className="text-2xl font-bold text-emerald-600">{reportData.marketing.bookingsFromEmail}</p>
                <p className="text-sm text-gray-500 mt-2">Booked after getting an email</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">No-Show Rate</p>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportData.marketing.noShowRate}%</p>
                <Badge variant="secondary" className={`mt-2 ${noShowTrendClass}`}>
                  {noShowTrendLabel} {reportData.marketing.previousNoShowRate}%
                </Badge>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <p className="text-sm text-gray-500 mb-1">Win-backs Recovered</p>
                <p className="text-2xl font-bold text-violet-600">{reportData.marketing.winbackSuccess}</p>
                <p className="text-sm text-gray-500 mt-2">Booked again after the win-back email</p>
              </CardContent>
            </Card>
          </div>

          {/* Campaign Performance */}
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-semibold text-gray-900">Campaign Performance</h3>
                  <p className="text-sm text-gray-500">Email campaigns in selected period</p>
                </div>
                <Link href="/studio/marketing">
                  <Button variant="outline" size="sm">
                    <Settings className="h-4 w-4 mr-2" />
                    Manage Campaigns
                  </Button>
                </Link>
              </div>
              
              {reportData.marketing.campaigns.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-4 py-10 text-center text-sm text-gray-500">
                  No campaign performance data in this period yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-gray-200">
                        <th className="text-left py-3 text-sm font-medium text-gray-500">Campaign</th>
                        <th className="text-right py-3 text-sm font-medium text-gray-500">Sent</th>
                        <th className="text-right py-3 text-sm font-medium text-gray-500">Opened</th>
                        <th className="text-right py-3 text-sm font-medium text-gray-500">Open Rate</th>
                        <th className="text-right py-3 text-sm font-medium text-gray-500">Bookings</th>
                        <th className="text-right py-3 text-sm font-medium text-gray-500"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {reportData.marketing.campaigns.map((campaign) => {
                        const openRate = campaign.sent > 0 ? Math.round((campaign.opened / campaign.sent) * 100) : 0
                        return (
                          <tr key={campaign.id} className="border-b border-gray-100 hover:bg-gray-50">
                            <td className="py-3 font-medium text-gray-900">{campaign.name}</td>
                            <td className="py-3 text-right text-gray-700">{campaign.sent}</td>
                            <td className="py-3 text-right text-gray-700">{campaign.opened}</td>
                            <td className="py-3 text-right">
                              <Badge variant="secondary" className={`${
                                openRate >= 80 ? 'bg-emerald-50 text-emerald-700' :
                                openRate >= 40 ? 'bg-blue-50 text-blue-700' :
                                'bg-gray-50 text-gray-700'
                              }`}>{openRate}%</Badge>
                            </td>
                            <td className="py-3 text-right">
                              {campaign.bookings === null ? (
                                <span className="text-gray-400" title="No offer or discount code in this email">—</span>
                              ) : campaign.bookings > 0 ? (
                                <span className="font-bold text-emerald-600">{campaign.bookings}</span>
                              ) : (
                                <span className="text-gray-400">0</span>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <Link href={`/studio/marketing/campaigns/${campaign.id}`}>
                                <Button variant="ghost" size="sm">
                                  <Settings className="h-4 w-4" />
                                </Button>
                              </Link>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  <p className="mt-3 text-xs text-gray-500">
                    Bookings are classes booked with the email&apos;s offer or discount code by people who got it.
                    Emails without an offer or code show —.
                  </p>
                </div>
              )}
              </CardContent>
            </Card>

          {/* Marketing Insights */}
          <Card className="border-0 shadow-sm bg-violet-50">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-gray-900">Marketing Insights</h3>
                <Link href="/studio/marketing">
                  <Button variant="outline" size="sm">
                    Go to Marketing
                    <ChevronRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
          </div>
              <div className="space-y-3">
                {reportData.marketing.insights.map((insight, i) => (
                  <div key={i} className="flex items-start gap-3">
                    {getInsightIcon(insight.type)}
                    <p className="text-sm text-gray-700">{insight.message}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="promotions" className="space-y-6">
          <PromoCodeReport
            endpoint="/api/studio/reports/promotions"
            query={buildReportsQuery(period, locationId, displayCurrency)}
            locationLabel={locationId === "all" ? "across all locations" : `at ${selectedLocationName}`}
          />
        </TabsContent>

        <TabsContent value="products" className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-5">
                <h3 className="font-semibold text-gray-900">Active packages and memberships</h3>
                <p className="mt-1 text-sm text-gray-500">
                  Unique current holders and purchase popularity{locationId === "all" ? " across all locations" : ` at ${selectedLocationName}`}.
                </p>
              </div>
              {productsLoading ? (
                <div className="flex items-center justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-violet-600" /></div>
              ) : productsError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{productsError}</div>
              ) : productReport && productReport.products.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                        <th className="px-2 py-3">Product</th>
                        <th className="px-2 py-3">Type</th>
                        <th className="px-2 py-3 text-right">Current holders</th>
                        <th className="px-2 py-3 text-right">Active grants</th>
                        <th className="px-2 py-3 text-right">Purchases</th>
                        <th className="px-2 py-3 text-right">Credits left</th>
                      </tr>
                    </thead>
                    <tbody>
                      {productReport.products.map((product) => (
                        <tr key={`${product.kind}-${product.title}`} className="border-b last:border-0">
                          <td className="px-2 py-4 font-medium text-gray-900">{product.title}</td>
                          <td className="px-2 py-4"><Badge variant="outline">{product.kind === "PACK" ? "Package" : "Membership"}</Badge></td>
                          <td className="px-2 py-4 text-right font-semibold text-violet-700">{product.holderCount}</td>
                          <td className="px-2 py-4 text-right text-gray-700">{product.activeEntitlementCount}</td>
                          <td className="px-2 py-4 text-right text-gray-700">{product.purchaseCount}</td>
                          <td className="px-2 py-4 text-right text-gray-700">{product.remainingCredits}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-8 text-center text-sm text-gray-500">No package or membership purchases found.</div>
              )}
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-5">
                <h3 className="font-semibold text-gray-900">Recent purchasers</h3>
                <p className="mt-1 text-sm text-gray-500">The client name and exact purchase date for packages and memberships.</p>
              </div>
              {productReport && productReport.recentPurchases.length > 0 ? (
                <div className="space-y-2">
                  {productReport.recentPurchases.map((purchase) => (
                    <div key={purchase.id} className="flex flex-col gap-2 rounded-lg border border-gray-100 bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <Link href={`/studio/clients/${purchase.client.id}`} className="font-medium text-violet-700 hover:underline">
                          {purchase.client.firstName} {purchase.client.lastName}
                        </Link>
                        <p className="text-sm text-gray-600">{purchase.title} · {purchase.kind === "PACK" ? "Package" : "Membership"}</p>
                        <p className="text-xs text-gray-500">{purchase.location?.name || "All locations"}</p>
                      </div>
                      <div className="sm:text-right">
                        <p className="text-sm font-medium text-gray-900">
                          {new Intl.DateTimeFormat("en-IE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(purchase.purchasedAt))}
                        </p>
                        {purchase.amountPaid !== null ? <p className="text-xs text-gray-500">{formatCurrency(purchase.amountPaid, purchase.currency || moneyCurrency, "en-IE")}</p> : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : !productsLoading && !productsError ? (
                <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">No recent purchases found.</p>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Website Analytics Tab */}
        <TabsContent value="website" className="space-y-6">
          <WebsiteAnalyticsSection />
        </TabsContent>

        {/* ==================== SOCIAL MEDIA TAB ==================== */}
        <TabsContent value="social" className="space-y-6">
          <SocialMediaReportSection currency={moneyCurrency} summary={reportData.social} />
        </TabsContent>
          </>
        )}

        <ReportMetricDrilldown
          open={selectedMetric !== null}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedMetric(null)
            }
          }}
          metric={selectedMetric}
          series={reportData.series}
          currency={moneyCurrency}
          defaultStartDate={reportRangeStart}
          defaultEndDate={reportRangeEnd}
          reportQuery={buildReportsQuery(period, locationId, moneyCurrency)}
        />
      </Tabs>
    </div>
  )
}

// Social Media Report Section Component
function SocialMediaReportSection({
  currency,
  summary
}: {
  currency: string
  summary: {
    activeFlows: number
    totalTriggered: number
    totalResponded: number
    totalBooked: number
    conversionRate: number
  }
}) {
  const [loading, setLoading] = useState(true)
  const [flows, setFlows] = useState<Array<{
    id: string
    name: string
    triggerType: string
    totalTriggered: number
    totalResponded: number
    totalBooked: number
    isActive: boolean
    account: { platform: string; username: string }
  }>>([])
  const [trackingLinks, setTrackingLinks] = useState<Array<{
    id: string
    code: string
    campaign: string | null
    source: string
    medium: string
    clicks: number
    conversions: number
    revenue: number
  }>>([])

  useEffect(() => {
    fetchSocialData()
  }, [])

  async function fetchSocialData() {
    try {
      const [flowsRes, linksRes] = await Promise.all([
        fetch("/api/social-media/flows"),
        fetch("/api/social-media/tracking")
      ])
      
      if (flowsRes.ok) {
        const data = await flowsRes.json()
        setFlows(data.flows || [])
      }
      if (linksRes.ok) {
        setTrackingLinks(await linksRes.json())
      }
    } catch (err) {
      console.error("Failed to fetch social data:", err)
    }
    setLoading(false)
  }

  const totalTriggered = summary.totalTriggered
  const totalBooked = summary.totalBooked
  const totalResponded = summary.totalResponded
  const activeFlows = summary.activeFlows
  const conversionRate = summary.conversionRate
  const totalClicks = trackingLinks.reduce((sum, l) => sum + l.clicks, 0)
  const totalConversions = trackingLinks.reduce((sum, l) => sum + l.conversions, 0)
  const linkConversionRate = totalClicks > 0 ? Math.round((totalConversions / totalClicks) * 100) : 0

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Overview Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="border-0 shadow-sm bg-gradient-to-br from-pink-500 to-rose-500 text-white">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <Instagram className="h-8 w-8 opacity-80" />
              <div>
                <p className="text-2xl font-bold">{totalTriggered}</p>
                <p className="text-sm opacity-80">Total Triggers</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                <MessageCircle className="h-5 w-5 text-violet-600" />
              </div>
              <div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{activeFlows}</p>
                <p className="text-sm text-gray-500">Active Flows</p>
                <p className="text-xs text-gray-400">{totalResponded} responses sent</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{totalBooked}</p>
                <p className="text-sm text-gray-500">Bookings from Social</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                <Target className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{conversionRate}%</p>
                <p className="text-sm text-gray-500">Flow Conversion Rate</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="text-xs text-gray-500">
        This summary is for the selected reports period. Tracking-link rows below are all-time totals.
      </div>

      {/* Automation Flows Performance */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-amber-500" />
              <h3 className="font-semibold text-gray-900">Automation Flow Performance</h3>
            </div>
            <Link href="/studio/marketing/social">
              <Button variant="outline" size="sm">
                Manage Flows
                <ExternalLink className="h-4 w-4 ml-2" />
              </Button>
            </Link>
          </div>

          {flows.length === 0 ? (
            <div className="text-center py-8 bg-gray-50 rounded-lg">
              <Instagram className="h-12 w-12 text-gray-300 mx-auto mb-3" />
              <p className="text-gray-500 mb-2">No automation flows set up</p>
              <p className="text-sm text-gray-400">Create flows in Social Media to start tracking</p>
              <Link href="/studio/marketing/social">
                <Button className="mt-4 bg-violet-600 hover:bg-violet-700">
                  Set Up Flows
                </Button>
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {flows.map(flow => {
                const bookingRate = flow.totalTriggered > 0 
                  ? Math.round((flow.totalBooked / flow.totalTriggered) * 100) 
                  : 0

                return (
                  <div key={flow.id} className="p-4 border rounded-lg">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                          flow.account.platform === "INSTAGRAM" ? "bg-pink-100" : "bg-gray-100"
                        }`}>
                          <Instagram className={`h-5 w-5 ${
                            flow.account.platform === "INSTAGRAM" ? "text-pink-600" : "text-gray-600"
                          }`} />
                        </div>
                        <div>
                          <p className="font-medium text-gray-900">{flow.name}</p>
                          <p className="text-sm text-gray-500">@{flow.account.username}</p>
                        </div>
                      </div>
                      <Badge variant={flow.isActive ? "default" : "secondary"}>
                        {flow.isActive ? "Active" : "Paused"}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-4 gap-4">
                      <div className="text-center p-2 bg-gray-50 rounded">
                        <p className="text-lg font-bold text-gray-900">{flow.totalTriggered}</p>
                        <p className="text-xs text-gray-500">Triggered</p>
                      </div>
                      <div className="text-center p-2 bg-gray-50 rounded">
                        <p className="text-lg font-bold text-gray-900">{flow.totalResponded}</p>
                        <p className="text-xs text-gray-500">Responded</p>
                      </div>
                      <div className="text-center p-2 bg-emerald-50 rounded">
                        <p className="text-lg font-bold text-emerald-600">{flow.totalBooked}</p>
                        <p className="text-xs text-gray-500">Booked</p>
                      </div>
                      <div className="text-center p-2 bg-violet-50 rounded">
                        <p className="text-lg font-bold text-violet-600">{bookingRate}%</p>
                        <p className="text-xs text-gray-500">Conversion</p>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Tracking Links Performance */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6">
          <div className="flex items-center gap-2 mb-6">
            <Target className="h-5 w-5 text-gray-400" />
            <h3 className="font-semibold text-gray-900">Tracking Links Performance</h3>
          </div>

          {trackingLinks.length === 0 ? (
            <div className="text-center py-8 bg-gray-50 rounded-lg">
              <Target className="h-12 w-12 text-gray-300 mx-auto mb-3" />
              <p className="text-gray-500">No tracking links yet</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="text-left text-sm text-gray-500 border-b">
                    <th className="pb-3 font-medium">Campaign</th>
                    <th className="pb-3 font-medium">Source</th>
                    <th className="pb-3 font-medium text-right">Clicks</th>
                    <th className="pb-3 font-medium text-right">Conversions</th>
                    <th className="pb-3 font-medium text-right">Conv. Rate</th>
                    <th className="pb-3 font-medium text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {trackingLinks.map(link => {
                    const rate = link.clicks > 0 ? Math.round((link.conversions / link.clicks) * 100) : 0
                    return (
                      <tr key={link.id} className="text-sm">
                        <td className="py-3 font-medium text-gray-900">{link.campaign || "Direct"}</td>
                        <td className="py-3">
                          <div className="flex items-center gap-2">
                            <Badge variant="secondary" className="text-xs">{link.source}</Badge>
                            <span className="text-gray-500">{link.medium}</span>
                          </div>
                        </td>
                        <td className="py-3 text-right text-gray-900">{link.clicks}</td>
                        <td className="py-3 text-right text-emerald-600 font-medium">{link.conversions}</td>
                        <td className="py-3 text-right">
                          <span className={`font-medium ${rate >= 10 ? "text-emerald-600" : rate >= 5 ? "text-amber-600" : "text-gray-600"}`}>
                            {rate}%
                          </span>
                        </td>
                        <td className="py-3 text-right font-medium text-gray-900">
                          {formatCurrency(link.revenue, currency)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {totalClicks > 0 && (
        <div className="text-xs text-gray-500">
          Tracking-link conversion rate: {linkConversionRate}% ({totalConversions} conversions from {totalClicks} clicks).
        </div>
      )}

    </div>
  )
}

// Website Analytics Component
function WebsiteAnalyticsSection() {
  const [loading, setLoading] = useState(true)
  const [period, setPeriod] = useState("7d")
  const [config, setConfig] = useState<{
    trackingId: string
    websiteUrl: string | null
    platform: string | null
    isEnabled: boolean
  } | null>(null)
  const [analytics, setAnalytics] = useState<{
    overview: {
      totalPageViews: number
      uniqueVisitors: number
      totalConversions: number
      conversionRate: string
      avgPagesPerVisit: string
    }
    topPages: { path: string; views: number }[]
    topSources: { source: string; visitors: number }[]
    deviceBreakdown: { device: string; count: number }[]
  } | null>(null)
  const [showSetup, setShowSetup] = useState(false)
  const [platform, setPlatform] = useState("custom")
  const [websiteUrl, setWebsiteUrl] = useState("")
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    fetchAnalytics()
  }, [period])

  async function fetchAnalytics() {
    setLoading(true)
    try {
      const res = await fetch(`/api/studio/website-analytics?period=${period}`)
      if (res.ok) {
        const data = await res.json()
        setConfig(data.config)
        setAnalytics(data.analytics)
        setWebsiteUrl(data.config?.websiteUrl || "")
        setPlatform(data.config?.platform || "custom")
      }
    } catch (error) {
      console.error("Failed to fetch website analytics:", error)
    } finally {
      setLoading(false)
    }
  }

  async function saveConfig() {
    try {
      await fetch("/api/studio/website-analytics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ websiteUrl, platform })
      })
      setShowSetup(false)
      fetchAnalytics()
    } catch (error) {
      console.error("Failed to save config:", error)
    }
  }

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : ''
  const trackingScript = config ? `<script src="${baseUrl}/api/analytics/script/${config.trackingId}" async></script>` : ''

  const platformInstructions: Record<string, { name: string; steps: string[] }> = {
    wordpress: {
      name: "WordPress",
      steps: [
        "Go to Appearance → Theme Editor (or use a plugin like 'Insert Headers and Footers')",
        "Find your theme's header.php file or use the plugin settings",
        "Paste the tracking code just before the closing </head> tag",
        "Save changes"
      ]
    },
    wix: {
      name: "Wix",
      steps: [
        "Go to Settings → Custom Code",
        "Click '+ Add Custom Code'",
        "Paste the tracking code",
        "Set placement to 'Head' and apply to 'All Pages'",
        "Click 'Apply'"
      ]
    },
    shopify: {
      name: "Shopify",
      steps: [
        "Go to Online Store → Themes → Edit Code",
        "Find theme.liquid in the Layout folder",
        "Paste the tracking code just before </head>",
        "Save"
      ]
    },
    squarespace: {
      name: "Squarespace",
      steps: [
        "Go to Settings → Advanced → Code Injection",
        "Paste the tracking code in the Header section",
        "Save"
      ]
    },
    webflow: {
      name: "Webflow",
      steps: [
        "Go to Project Settings → Custom Code",
        "Paste the tracking code in the Head Code section",
        "Save and Publish"
      ]
    },
    custom: {
      name: "Custom/Other",
      steps: [
        "Add the tracking script to your website's <head> section",
        "The script will automatically track page views, clicks, and conversions",
        "Make sure the script loads on all pages you want to track"
      ]
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header with Setup */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-gray-900">Website Analytics</h3>
          <p className="text-sm text-gray-500">Track visitors, conversions, and customer journeys on your website</p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="24h">Last 24h</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="90d">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => setShowSetup(true)}>
            <Settings className="h-4 w-4 mr-2" />
            Setup
          </Button>
        </div>
      </div>

      {/* Setup Modal */}
      {showSetup && (
        <>
          <div className="fixed inset-0 bg-black/50 z-50" onClick={() => setShowSetup(false)} />
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <Card className="border-0 shadow-xl">
              <CardContent className="p-6">
                <div className="flex items-center justify-between mb-6">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                      <Globe className="h-5 w-5 text-violet-600" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">Website Tracking Setup</h3>
                      <p className="text-sm text-gray-500">Add the tracking code to your website</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setShowSetup(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                <div className="space-y-6">
                  {/* Website URL */}
                  <div>
                    <Label>Website URL</Label>
                    <Input
                      value={websiteUrl}
                      onChange={(e) => setWebsiteUrl(e.target.value)}
                      placeholder="https://yourstudio.com"
                      className="mt-1.5"
                    />
                  </div>

                  {/* Platform Selection */}
                  <div>
                    <Label>Platform</Label>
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
                        <SelectItem value="custom">Custom / Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Tracking Code */}
                  <div>
                    <Label>Tracking Code</Label>
                    <div className="mt-1.5 relative">
                      <pre className="p-4 bg-gray-900 text-gray-100 rounded-lg text-sm overflow-x-auto">
                        <code>{trackingScript}</code>
                      </pre>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="absolute top-2 right-2"
                        onClick={() => copyToClipboard(trackingScript)}
                      >
                        {copied ? <CheckCircle className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      </Button>
                    </div>
                  </div>

                  {/* Platform-specific Instructions */}
                  <div className="p-4 bg-blue-50 rounded-lg">
                    <h4 className="font-medium text-blue-900 mb-3">
                      How to add to {platformInstructions[platform]?.name || "your website"}
                    </h4>
                    <ol className="space-y-2">
                      {platformInstructions[platform]?.steps.map((step, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm text-blue-800">
                          <span className="flex-shrink-0 w-5 h-5 rounded-full bg-blue-200 text-blue-800 flex items-center justify-center text-xs font-medium">
                            {i + 1}
                          </span>
                          {step}
                        </li>
                      ))}
                    </ol>
                  </div>

                  {/* What gets tracked */}
                  <div className="p-4 bg-gray-50 rounded-lg">
                    <h4 className="font-medium text-gray-900 mb-2">What gets tracked</h4>
                    <div className="grid grid-cols-2 gap-2 text-sm text-gray-600">
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                        Page views
                      </div>
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                        Button clicks
                      </div>
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                        Form submissions
                      </div>
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                        Outbound links
                      </div>
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                        Traffic sources
                      </div>
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-emerald-500" />
                        Device types
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-3 mt-6">
                  <Button variant="outline" onClick={() => setShowSetup(false)}>
                    Cancel
                  </Button>
                  <Button onClick={saveConfig} className="bg-violet-600 hover:bg-violet-700">
                    Save Configuration
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* Analytics Overview */}
      {analytics && (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                    <Eye className="h-5 w-5 text-blue-600" />
                  </div>
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{analytics.overview.totalPageViews.toLocaleString()}</p>
                <p className="text-sm text-gray-500">Page Views</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Users className="h-5 w-5 text-violet-600" />
                  </div>
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{analytics.overview.uniqueVisitors.toLocaleString()}</p>
                <p className="text-sm text-gray-500">Unique Visitors</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <Zap className="h-5 w-5 text-emerald-600" />
                  </div>
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{analytics.overview.totalConversions}</p>
                <p className="text-sm text-gray-500">Conversions</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                    <Percent className="h-5 w-5 text-amber-600" />
                  </div>
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{analytics.overview.conversionRate}%</p>
                <p className="text-sm text-gray-500">Conv. Rate</p>
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-pink-100 flex items-center justify-center">
                    <Activity className="h-5 w-5 text-pink-600" />
                  </div>
                </div>
                <p className="text-xl font-bold text-gray-900 sm:text-2xl">{analytics.overview.avgPagesPerVisit}</p>
                <p className="text-sm text-gray-500">Pages/Visit</p>
              </CardContent>
            </Card>
          </div>

          {/* Detailed Analytics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* Top Pages */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="font-semibold text-gray-900 mb-4">Top Pages</h4>
                {analytics.topPages.length > 0 ? (
                  <div className="space-y-3">
                    {analytics.topPages.map((page, i) => (
                      <div key={i} className="flex items-center justify-between">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs text-gray-400 w-4">{i + 1}</span>
                          <span className="text-sm text-gray-700 truncate">{page.path}</span>
                        </div>
                        <span className="text-sm font-medium text-gray-900">{page.views}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">No page data yet</p>
                )}
              </CardContent>
            </Card>

            {/* Traffic Sources */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="font-semibold text-gray-900 mb-4">Traffic Sources</h4>
                {analytics.topSources.length > 0 ? (
                  <div className="space-y-3">
                    {analytics.topSources.map((source, i) => {
                      const total = analytics.topSources.reduce((sum, s) => sum + s.visitors, 0)
                      const percent = total > 0 ? Math.round((source.visitors / total) * 100) : 0
                      return (
                        <div key={i}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-sm text-gray-700">{source.source}</span>
                            <span className="text-sm font-medium text-gray-900">{percent}%</span>
                          </div>
                          <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                            <div 
                              className="h-full bg-violet-500 rounded-full"
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">No source data yet</p>
                )}
              </CardContent>
            </Card>

            {/* Device Breakdown */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h4 className="font-semibold text-gray-900 mb-4">Devices</h4>
                {analytics.deviceBreakdown.length > 0 ? (
                  <div className="space-y-4">
                    {analytics.deviceBreakdown.map((device, i) => {
                      const total = analytics.deviceBreakdown.reduce((sum, d) => sum + d.count, 0)
                      const percent = total > 0 ? Math.round((device.count / total) * 100) : 0
                      const Icon = device.device === "mobile" ? Smartphone : device.device === "tablet" ? Tablet : Monitor
                      return (
                        <div key={i} className="flex items-center gap-4">
                          <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center">
                            <Icon className="h-5 w-5 text-gray-600" />
                          </div>
                          <div className="flex-1">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-sm font-medium text-gray-900 capitalize">{device.device}</span>
                              <span className="text-sm text-gray-500">{percent}%</span>
                            </div>
                            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                              <div 
                                className="h-full bg-blue-500 rounded-full"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">No device data yet</p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* No Data State */}
          {analytics.overview.totalPageViews === 0 && (
            <Card className="border-0 shadow-sm bg-blue-50">
              <CardContent className="p-8 text-center">
                <div className="w-16 h-16 rounded-full bg-blue-100 flex items-center justify-center mx-auto mb-4">
                  <Globe className="h-8 w-8 text-blue-600" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 mb-2">No website data yet</h3>
                <p className="text-gray-600 mb-4 max-w-md mx-auto">
                  Add the tracking code to your website to start collecting visitor data, page views, and conversion analytics.
                </p>
                <Button onClick={() => setShowSetup(true)} className="bg-violet-600 hover:bg-violet-700">
                  <Code className="h-4 w-4 mr-2" />
                  Get Tracking Code
                </Button>
              </CardContent>
            </Card>
          )}
        </>
      )}

    </div>
  )
}
