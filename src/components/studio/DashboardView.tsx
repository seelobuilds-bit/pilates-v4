"use client"

import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  DollarSign,
  Users,
  Calendar,
  AlertCircle,
  Clock,
  Sparkles,
  MapPin,
  TrendingUp,
  ArrowRight,
  Mail,
  Star,
  Activity,
  BarChart3,
  Target,
  Zap,
  UserPlus,
  CalendarPlus,
  GraduationCap,
  MessageSquare,
  ChevronRight,
  CheckCircle,
  XCircle,
  X,
  GripVertical,
  Eye,
  EyeOff,
  Settings2,
} from "lucide-react"
import { DashboardData } from "./types"
import { formatCurrency } from "@/lib/utils"
import { convertReportCurrency } from "@/lib/reporting/currency-conversion"
import {
  getBrowserLocalStorage,
  readStorageValue,
  removeStorageValue,
  writeStorageValue,
} from "@/lib/browser-storage"

interface DashboardViewProps {
  data: DashboardData
  linkPrefix?: string // "/studio" or "/demo"
}

type WidgetId =
  | "overview"
  | "stats"
  | "quickActions"
  | "todaySchedule"
  | "atRisk"
  | "comingUp"
  | "recentActivity"
  | "studioStats"

type BaseStatCardId = "monthlyRevenue" | "activeClients" | "weekBookings" | "atRiskClients"
type StatCardId = BaseStatCardId | string

const STORAGE_KEY_PREFIX = "studio-dashboard-layout-v1"

const DEFAULT_WIDGET_ORDER: WidgetId[] = [
  "overview",
  "stats",
  "quickActions",
  "todaySchedule",
  "atRisk",
  "comingUp",
  "recentActivity",
  "studioStats",
]

const DEFAULT_BASE_STAT_CARD_ORDER: BaseStatCardId[] = [
  "monthlyRevenue",
  "activeClients",
  "weekBookings",
  "atRiskClients",
]

const DEFAULT_VISIBLE_STAT_CARDS: BaseStatCardId[] = DEFAULT_BASE_STAT_CARD_ORDER
const DASHBOARD_RANGE_LABELS: Record<string, string> = {
  today: "Today",
  this_month: "This month",
  "7": "Last 7 days",
  "30": "Last 30 days",
  "90": "Last 90 days",
  "365": "Last 365 days",
}
const DASHBOARD_STATE_CACHE_PREFIX = "current-studio-dashboard-state-cache"
// Only an instant preview while the live figures load; never show one that
// could be hours out of date.
const DASHBOARD_STATE_CACHE_MAX_AGE_MS = 5 * 60_000

type CachedDashboardState = {
  data: DashboardData
  savedAt: number
}

function dashboardCacheKey(pathname: string, params: URLSearchParams, linkPrefix: string) {
  const comparable = new URLSearchParams(params.toString())
  comparable.delete("rid")
  comparable.sort()
  return `${DASHBOARD_STATE_CACHE_PREFIX}:${linkPrefix}:${pathname}?${comparable.toString()}`
}

function readCachedDashboardState(pathname: string, params: URLSearchParams, linkPrefix: string) {
  const storage = getBrowserLocalStorage()
  const key = dashboardCacheKey(pathname, params, linkPrefix)
  const raw = readStorageValue(storage, key)
  if (!raw) return null

  try {
    const cached = JSON.parse(raw) as CachedDashboardState
    if (!cached?.data || Date.now() - cached.savedAt > DASHBOARD_STATE_CACHE_MAX_AGE_MS) {
      removeStorageValue(storage, key)
      return null
    }
    return cached.data
  } catch {
    removeStorageValue(storage, key)
    return null
  }
}

function writeCachedDashboardState(pathname: string, params: URLSearchParams, linkPrefix: string, data: DashboardData) {
  writeStorageValue(
    getBrowserLocalStorage(),
    dashboardCacheKey(pathname, params, linkPrefix),
    JSON.stringify({ data, savedAt: Date.now() } satisfies CachedDashboardState)
  )
}

function formatDashboardTime(value: Date | string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value))
}

function formatDashboardDate(value: Date | string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone,
  }).format(new Date(value))
}

function reorderWidgets(order: WidgetId[], draggedId: WidgetId, targetId: WidgetId) {
  if (draggedId === targetId) return order
  const next = [...order]
  const draggedIndex = next.indexOf(draggedId)
  const targetIndex = next.indexOf(targetId)
  if (draggedIndex === -1 || targetIndex === -1) return order
  next.splice(draggedIndex, 1)
  next.splice(targetIndex, 0, draggedId)
  return next
}

export function DashboardView({ data: initialData, linkPrefix = "/studio" }: DashboardViewProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [viewData, setViewData] = useState(initialData)
  const data = viewData
  const now = new Date()
  const displayTimeZone = data.timezone || "UTC"
  const moduleAccess = data.moduleAccess ?? {
    reportsEnabled: true,
    inboxEnabled: true,
    marketingEnabled: true,
  }
  const supportsRangeFiltering = Boolean(data.selectedRange)
  const selectedRange =
    data.selectedRange ??
    {
      key: "this_month" as const,
      label: "This month",
      compareLabel: "same period last month",
      startDate: "",
      endDate: "",
    }
  const isCustomRange = selectedRange.key === "custom"
  const storageKey = useMemo(() => `${STORAGE_KEY_PREFIX}:${linkPrefix}`, [linkPrefix])
  const visibleReportDatapoints = useMemo(
    () => (moduleAccess.reportsEnabled ? data.reportDatapoints : []),
    [data.reportDatapoints, moduleAccess.reportsEnabled]
  )
  const reportStatCardIds = useMemo(() => visibleReportDatapoints.map((datapoint) => datapoint.id), [visibleReportDatapoints])
  const availableStatCardIds = useMemo<StatCardId[]>(
    () => [...DEFAULT_BASE_STAT_CARD_ORDER, ...reportStatCardIds],
    [reportStatCardIds]
  )

  const [widgetOrder, setWidgetOrder] = useState<WidgetId[]>(DEFAULT_WIDGET_ORDER)
  const [hiddenWidgets, setHiddenWidgets] = useState<WidgetId[]>([])
  const [statCardOrder, setStatCardOrder] = useState<StatCardId[]>(availableStatCardIds)
  const [hiddenStatCards, setHiddenStatCards] = useState<StatCardId[]>(
    availableStatCardIds.filter((id) => !DEFAULT_VISIBLE_STAT_CARDS.includes(id as BaseStatCardId))
  )
  const [draggedWidget, setDraggedWidget] = useState<WidgetId | null>(null)
  const [showLayoutControls, setShowLayoutControls] = useState(false)
  const [showCustomDate, setShowCustomDate] = useState(false)
  const [customStartDate, setCustomStartDate] = useState(selectedRange.startDate)
  const [customEndDate, setCustomEndDate] = useState(selectedRange.endDate)
  const [selectedRangeUiKey, setSelectedRangeUiKey] = useState<string>(selectedRange.key)
  const [pendingRangeLabel, setPendingRangeLabel] = useState<string | null>(null)
  const refreshNonceRef = useRef(0)
  const [isRangeUpdating, startRangeTransition] = useTransition()
  const serverSelectedCurrency = data.selectedCurrency || data.currency || "all"
  const currencyOptions = data.currencyOptions || []
  const serverSelectedLocationId = data.selectedLocationId || "all"
  const locationOptions = data.locationOptions || []
  const [displayCurrency, setDisplayCurrency] = useState(serverSelectedCurrency)
  const [displayRevenue, setDisplayRevenue] = useState(data.stats.monthlyRevenue)
  const [selectedLocationUiId, setSelectedLocationUiId] = useState(serverSelectedLocationId)
  const displayCurrencyRef = useRef(serverSelectedCurrency)

  const isCustomRangeValid = Boolean(
    customStartDate &&
      customEndDate &&
      /^\d{4}-\d{2}-\d{2}$/.test(customStartDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(customEndDate) &&
      new Date(customStartDate) <= new Date(customEndDate)
  )

  useEffect(() => {
    setViewData(initialData)
  }, [initialData])

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString())
    writeCachedDashboardState(pathname, params, linkPrefix, initialData)
  }, [initialData, linkPrefix, pathname, searchParams])

  useEffect(() => {
    const defaultHiddenStats = availableStatCardIds.filter(
      (id) => !DEFAULT_VISIBLE_STAT_CARDS.includes(id as BaseStatCardId)
    )
    const stored = readStorageValue(getBrowserLocalStorage(), storageKey)
    if (!stored) {
      setStatCardOrder(availableStatCardIds)
      setHiddenStatCards(defaultHiddenStats)
      return
    }

    try {
      const parsed = JSON.parse(stored) as {
        order?: WidgetId[]
        hidden?: WidgetId[]
        statOrder?: StatCardId[]
        hiddenStats?: StatCardId[]
      }
      const storedOrder = parsed.order ?? []
      const validStoredOrder = storedOrder.filter((id): id is WidgetId => DEFAULT_WIDGET_ORDER.includes(id))
      const missing = DEFAULT_WIDGET_ORDER.filter((id) => !validStoredOrder.includes(id))
      const mergedOrder = [...validStoredOrder, ...missing]

      const storedHidden = (parsed.hidden ?? []).filter((id): id is WidgetId => DEFAULT_WIDGET_ORDER.includes(id))

      const storedStatOrder = parsed.statOrder ?? []
      const validStoredStatOrder = storedStatOrder.filter((id): id is StatCardId => availableStatCardIds.includes(id))
      const missingStatCards = availableStatCardIds.filter((id) => !validStoredStatOrder.includes(id))
      const mergedStatOrder = [...validStoredStatOrder, ...missingStatCards]

      const storedHiddenStats = (parsed.hiddenStats ?? defaultHiddenStats).filter((id): id is StatCardId =>
        availableStatCardIds.includes(id)
      )

      setWidgetOrder(mergedOrder)
      setHiddenWidgets(storedHidden)
      setStatCardOrder(mergedStatOrder)
      setHiddenStatCards(storedHiddenStats)
    } catch {
      setWidgetOrder(DEFAULT_WIDGET_ORDER)
      setHiddenWidgets([])
      setStatCardOrder(availableStatCardIds)
      setHiddenStatCards(availableStatCardIds.filter((id) => !DEFAULT_VISIBLE_STAT_CARDS.includes(id as BaseStatCardId)))
    }
  }, [storageKey, availableStatCardIds])

  useEffect(() => {
    writeStorageValue(
      getBrowserLocalStorage(),
      storageKey,
      JSON.stringify({
        order: widgetOrder,
        hidden: hiddenWidgets,
        statOrder: statCardOrder,
        hiddenStats: hiddenStatCards,
      })
    )
  }, [storageKey, widgetOrder, hiddenWidgets, statCardOrder, hiddenStatCards])

  useEffect(() => {
    if (!supportsRangeFiltering) return
    if (isCustomRange) {
      setCustomStartDate(selectedRange.startDate)
      setCustomEndDate(selectedRange.endDate)
    }
    setSelectedRangeUiKey(selectedRange.key)
    setPendingRangeLabel(null)
  }, [supportsRangeFiltering, isCustomRange, selectedRange.key, selectedRange.startDate, selectedRange.endDate])

  useEffect(() => {
    displayCurrencyRef.current = serverSelectedCurrency
    setDisplayCurrency(serverSelectedCurrency)
    setDisplayRevenue(data.stats.monthlyRevenue)
  }, [serverSelectedCurrency, data.stats.monthlyRevenue])

  useEffect(() => {
    setSelectedLocationUiId(serverSelectedLocationId)
  }, [serverSelectedLocationId])

  useEffect(() => {
    if (!supportsRangeFiltering || locationOptions.length <= 1) return
    const baseParams = new URLSearchParams(searchParams.toString())
    baseParams.delete("rid")
    const candidates = [
      "all",
      ...locationOptions.slice(0, 8).map((location) => location.id),
    ]
    for (const locationId of candidates) {
      const params = new URLSearchParams(baseParams.toString())
      if (locationId === "all") params.delete("locationId")
      else params.set("locationId", locationId)
      router.prefetch(`${pathname}?${params.toString()}`)
    }
  }, [locationOptions, pathname, router, searchParams, supportsRangeFiltering])

  function applyCachedDashboardRoute(params: URLSearchParams) {
    const cached = readCachedDashboardState(pathname, params, linkPrefix)
    if (cached) setViewData(cached)
  }

  const updateDashboardRange = (period: "today" | "this_month" | "7" | "30" | "90" | "365" | "custom", startDate?: string, endDate?: string) => {
    if (!supportsRangeFiltering) return
    const currentComparable = new URLSearchParams(searchParams.toString())
    currentComparable.delete("rid")
    const params = new URLSearchParams(searchParams.toString())
    params.set("period", period)
    if (period === "custom" && startDate && endDate) {
      params.set("startDate", startDate)
      params.set("endDate", endDate)
    } else {
      params.delete("startDate")
      params.delete("endDate")
    }
    const nextComparable = new URLSearchParams(params.toString())
    nextComparable.delete("rid")
    if (nextComparable.toString() === currentComparable.toString()) {
      refreshNonceRef.current += 1
      params.set("rid", String(refreshNonceRef.current))
    } else {
      params.delete("rid")
    }
    startRangeTransition(() => {
      applyCachedDashboardRoute(params)
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    })
  }

  const handlePeriodChange = (value: string) => {
    if (!supportsRangeFiltering) return
    if (value === "custom") {
      if (selectedRange.key === "custom") {
        setCustomStartDate(selectedRange.startDate)
        setCustomEndDate(selectedRange.endDate)
      }
      setShowCustomDate(true)
      return
    }
    setShowCustomDate(false)
    setSelectedRangeUiKey(value)
    setPendingRangeLabel(DASHBOARD_RANGE_LABELS[value] ?? selectedRange.label)
    updateDashboardRange(value as "today" | "this_month" | "7" | "30" | "90" | "365")
  }

  const applyCustomDateRange = () => {
    if (!supportsRangeFiltering || !isCustomRangeValid) return
    setShowCustomDate(false)
    setSelectedRangeUiKey("custom")
    setPendingRangeLabel(`${customStartDate} - ${customEndDate}`)
    updateDashboardRange("custom", customStartDate, customEndDate)
  }

  const updateDashboardCurrency = (value: string) => {
    if (!supportsRangeFiltering) return
    const nextCurrency = value || serverSelectedCurrency
    const currentCurrency = displayCurrencyRef.current
    displayCurrencyRef.current = nextCurrency
    setDisplayCurrency(nextCurrency)
    setDisplayRevenue((currentRevenue) => convertReportCurrency(currentRevenue, currentCurrency, nextCurrency))
    const params = new URLSearchParams(searchParams.toString())
    params.set("currency", nextCurrency)
    params.delete("rid")
    startRangeTransition(() => {
      applyCachedDashboardRoute(params)
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    })
  }

  const updateDashboardLocation = (value: string) => {
    if (!supportsRangeFiltering) return
    setSelectedLocationUiId(value)
    const params = new URLSearchParams(searchParams.toString())
    if (value === "all") params.delete("locationId")
    else params.set("locationId", value)
    params.delete("rid")
    startRangeTransition(() => {
      applyCachedDashboardRoute(params)
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    })
  }

  const quickRangeOptions: Array<{ key: "today" | "this_month" | "7" | "30" | "90" | "365"; label: string }> = [
    { key: "today", label: "Today" },
    { key: "this_month", label: "This month" },
    { key: "7", label: "7d" },
    { key: "30", label: "30d" },
    { key: "90", label: "90d" },
    { key: "365", label: "1y" },
  ]

  const visibleWidgets = useMemo(
    () => widgetOrder.filter((widget) => !hiddenWidgets.includes(widget)),
    [widgetOrder, hiddenWidgets]
  )

  const toggleWidgetVisibility = (widget: WidgetId) => {
    setHiddenWidgets((prev) =>
      prev.includes(widget) ? prev.filter((id) => id !== widget) : [...prev, widget]
    )
  }

  const visibleStatCards = useMemo(
    () => statCardOrder.filter((card) => !hiddenStatCards.includes(card)),
    [statCardOrder, hiddenStatCards]
  )

  const toggleStatCardVisibility = (card: StatCardId) => {
    setHiddenStatCards((prev) =>
      prev.includes(card) ? prev.filter((id) => id !== card) : [...prev, card]
    )
  }

  const statCardMeta = useMemo<Record<StatCardId, { title: string; source: "dashboard" | "reports" }>>(() => {
    const isToday = selectedRange.key === "today"
    const isThisMonth = selectedRange.key === "this_month"
    const periodBookingTitle =
      isToday ? "Bookings Today" : isThisMonth ? "Bookings This Month" : "Bookings in Period"
    const periodRevenueTitle =
      isToday ? "Revenue Today" : isThisMonth ? "Revenue This Month" : "Revenue in Period"
    const baseMeta: Record<BaseStatCardId, { title: string; source: "dashboard" }> = {
      monthlyRevenue: { title: periodRevenueTitle, source: "dashboard" },
      activeClients: { title: "Active Clients", source: "dashboard" },
      weekBookings: { title: periodBookingTitle, source: "dashboard" },
      atRiskClients: { title: "At Risk Clients", source: "dashboard" },
    }

    const reportMeta = visibleReportDatapoints.reduce<Record<string, { title: string; source: "reports" }>>((acc, datapoint) => {
      acc[datapoint.id] = { title: datapoint.title, source: "reports" }
      return acc
    }, {})

    return {
      ...baseMeta,
      ...reportMeta,
    }
  }, [selectedRange.key, visibleReportDatapoints])

  const reportDatapointsById = useMemo(
    () => new Map(visibleReportDatapoints.map((datapoint) => [datapoint.id, datapoint])),
    [visibleReportDatapoints]
  )

  const widgetMeta: Record<WidgetId, { title: string; className?: string }> = {
    overview: { title: "Today's Overview", className: "lg:col-span-3" },
    stats: { title: "Stats", className: "lg:col-span-3" },
    quickActions: { title: "Quick Actions", className: "lg:col-span-3" },
    todaySchedule: { title: "Today's Schedule", className: "lg:col-span-2" },
    atRisk: { title: "Needs Attention", className: "lg:col-span-1" },
    comingUp: { title: "Coming Up", className: "lg:col-span-1" },
    recentActivity: { title: "Recent Activity", className: "lg:col-span-1" },
    studioStats: { title: "Studio Stats", className: "lg:col-span-1" },
  }

  const renderWidget = (widgetId: WidgetId) => {
    switch (widgetId) {
      case "overview":
        return (
          <Card className="border-0 shadow-sm bg-gradient-to-r from-violet-600 to-purple-600">
            <CardContent className="p-6">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="text-white">
                  <h2 className="text-lg font-semibold mb-1 tracking-[0.01em]">Today&apos;s Overview</h2>
                  <p className="text-violet-200 text-sm">
                    {data.todayOverview.classCount} classes scheduled • {data.todayOverview.bookingsCount} bookings • {data.todayOverview.fillRate}% fill rate
                  </p>
                </div>
                <div className="grid w-full grid-cols-3 gap-2 lg:w-auto lg:flex lg:items-center lg:gap-4">
                  <div className="text-center px-2 py-2 lg:px-4 border-r border-white/20">
                    <p className="text-2xl font-bold text-white sm:text-3xl">{data.todayOverview.classCount}</p>
                    <p className="text-xs text-violet-200">Classes</p>
                  </div>
                  <div className="text-center px-2 py-2 lg:px-4 border-r border-white/20">
                    <p className="text-2xl font-bold text-white sm:text-3xl">{data.todayOverview.bookingsCount}</p>
                    <p className="text-xs text-violet-200">Bookings</p>
                  </div>
                  <div className="text-center px-2 py-2 lg:px-4">
                    <p className="text-2xl font-bold text-white sm:text-3xl">{data.todayOverview.fillRate}%</p>
                    <p className="text-xs text-violet-200">Fill Rate</p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        )

      case "stats":
        return (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {visibleStatCards.map((cardId) => {
              switch (cardId) {
                case "monthlyRevenue":
                  return (
                    <Card key={cardId} className="border border-[#d7d2ca] shadow-sm bg-white">
                      <CardContent className="p-5">
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="text-sm text-gray-500 mb-1">{statCardMeta[cardId]?.title ?? "Revenue in Period"}</p>
                            <p className="text-xl font-bold text-gray-900 sm:text-2xl">{formatCurrency(displayRevenue, displayCurrency)}</p>
                            <p className="text-sm mt-1.5 flex items-center gap-1">
                              <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                              <span className="text-emerald-500 font-medium">
                                {data.stats.revenueChange > 0 ? "+" : ""}
                                {data.stats.revenueChange}%
                              </span>
                              <span className="text-gray-400">vs {selectedRange.compareLabel}</span>
                            </p>
                          </div>
                          <div className="w-11 h-11 rounded-xl bg-emerald-50 flex items-center justify-center">
                            <DollarSign className="h-5 w-5 text-emerald-500" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )

                case "activeClients":
                  return (
                    <Card key={cardId} className="border border-[#d7d2ca] shadow-sm bg-white">
                      <CardContent className="p-5">
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="text-sm text-gray-500 mb-1">Active Clients</p>
                            <p className="text-xl font-bold text-gray-900 sm:text-2xl">{data.stats.activeClients}</p>
                            <p className="text-sm mt-1.5 flex items-center gap-1">
                              <UserPlus className="h-3.5 w-3.5 text-blue-500" />
                              <span className="text-blue-500 font-medium">+{data.stats.newClientsThisWeek}</span>
                              <span className="text-gray-400">
                                {selectedRange.key === "today" ? "today" : selectedRange.key === "this_month" ? "this month" : "in period"}
                              </span>
                            </p>
                          </div>
                          <div className="w-11 h-11 rounded-xl bg-blue-50 flex items-center justify-center">
                            <Users className="h-5 w-5 text-blue-500" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )

                case "weekBookings":
                  return (
                    <Card key={cardId} className="border border-[#d7d2ca] shadow-sm bg-white">
                      <CardContent className="p-5">
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="text-sm text-gray-500 mb-1">{statCardMeta[cardId]?.title ?? "Bookings in Period"}</p>
                            <p className="text-xl font-bold text-gray-900 sm:text-2xl">{data.stats.weekBookings} bookings</p>
                            <p className="text-sm mt-1.5 flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5 text-violet-500" />
                              <span className="text-violet-500 font-medium">{data.stats.todayBookings}</span>
                              <span className="text-gray-400">today</span>
                            </p>
                          </div>
                          <div className="w-11 h-11 rounded-xl bg-violet-50 flex items-center justify-center">
                            <Calendar className="h-5 w-5 text-violet-500" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )

                case "atRiskClients":
                  return (
                    <Card key={cardId} className="border border-[#d7d2ca] shadow-sm bg-white">
                      <CardContent className="p-5">
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="text-sm text-gray-500 mb-1">At Risk</p>
                            <p className="text-xl font-bold text-gray-900 sm:text-2xl">{data.stats.atRiskClientsCount} clients</p>
                            <p className="text-sm mt-1.5 flex items-center gap-1">
                              <AlertCircle className="h-3.5 w-3.5 text-amber-500" />
                              <span className="text-amber-500 font-medium">{data.stats.churnRate}%</span>
                              <span className="text-gray-400">churn rate</span>
                            </p>
                          </div>
                          <div className="w-11 h-11 rounded-xl bg-amber-50 flex items-center justify-center">
                            <AlertCircle className="h-5 w-5 text-amber-500" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )

                default: {
                  const reportDatapoint = reportDatapointsById.get(cardId)
                  if (!reportDatapoint) return null

                  return (
                    <Card key={cardId} className="border border-[#d7d2ca] shadow-sm bg-white">
                      <CardContent className="p-5">
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="text-sm text-gray-500 mb-1">{reportDatapoint.title}</p>
                            <p className="text-xl font-bold text-gray-900 sm:text-2xl">{reportDatapoint.value}</p>
                            <p className="text-sm mt-1.5 text-gray-400">{reportDatapoint.description ?? "Report datapoint"}</p>
                          </div>
                          <div className="w-11 h-11 rounded-xl bg-violet-50 flex items-center justify-center">
                            <BarChart3 className="h-5 w-5 text-violet-500" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )
                }
              }
            })}
          </div>
        )

      case "quickActions":
        return (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {moduleAccess.inboxEnabled && (
              <Link href={`${linkPrefix}/inbox`} className="block min-w-0">
                <Card className="border border-[#d7d2ca] shadow-sm hover:shadow-md transition-shadow cursor-pointer bg-white">
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                      <MessageSquare className="h-5 w-5 text-blue-600" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">Messages</p>
                      <p className="truncate text-xs text-gray-500">View inbox</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
            <Link href={`${linkPrefix}/teachers/invite`} className="block min-w-0">
              <Card className="border border-[#d7d2ca] shadow-sm hover:shadow-md transition-shadow cursor-pointer bg-white">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <GraduationCap className="h-5 w-5 text-violet-600" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-900">Teacher</p>
                    <p className="truncate text-xs text-gray-500">Invite staff</p>
                  </div>
                </CardContent>
              </Card>
            </Link>
            {moduleAccess.marketingEnabled && (
              <Link href={`${linkPrefix}/marketing`} className="block min-w-0">
                <Card className="border border-[#d7d2ca] shadow-sm hover:shadow-md transition-shadow cursor-pointer bg-white">
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                      <Mail className="h-5 w-5 text-purple-600" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">Marketing</p>
                      <p className="truncate text-xs text-gray-500">Campaigns</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
            {moduleAccess.reportsEnabled && (
              <Link href={`${linkPrefix}/reports`} className="block min-w-0">
                <Card className="border border-[#d7d2ca] shadow-sm hover:shadow-md transition-shadow cursor-pointer bg-white">
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                      <BarChart3 className="h-5 w-5 text-emerald-600" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">Reports</p>
                      <p className="truncate text-xs text-gray-500">Analytics</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
            <Link href={`${linkPrefix}/settings`} className="block min-w-0">
              <Card className="border border-[#d7d2ca] shadow-sm hover:shadow-md transition-shadow cursor-pointer bg-white">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center">
                    <Target className="h-5 w-5 text-gray-600" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-900">Settings</p>
                    <p className="truncate text-xs text-gray-500">Configure</p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          </div>
        )

      case "todaySchedule":
        return (
          <Card className="border border-[#d7d2ca] shadow-sm bg-white">
            <CardContent className="p-6">
              <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                    <Clock className="h-5 w-5 text-violet-600" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold tracking-[0.01em] text-gray-900">Today&apos;s Schedule</h3>
                    <p className="text-sm text-gray-500">{data.todayClasses.length} classes today</p>
                  </div>
                </div>
                <Link href={`${linkPrefix}/schedule`} className="inline-flex items-center gap-1 text-sm font-medium text-violet-600 hover:text-violet-700">
                  View full schedule
                  <ChevronRight className="h-4 w-4" />
                </Link>
              </div>

              {data.todayClasses.length > 0 ? (
                <div className="space-y-3">
                  {data.todayClasses.map((cls) => {
                    const startTime = new Date(cls.startTime)
                    const isPast = startTime < now
                    const fillPercent = Math.round((cls._count.bookings / cls.capacity) * 100)

                    return (
                      <Link key={cls.id} href={`${linkPrefix}/schedule/${cls.id}`}>
                        <div className={`cursor-pointer rounded-xl p-4 transition-colors ${
                          isPast ? "bg-gray-50 opacity-60" : "bg-gray-50 hover:bg-violet-50"
                        }`}>
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                              <div className={`rounded-lg p-2 text-center ${isPast ? "bg-gray-200" : "bg-violet-100"}`}>
                              <p className={`text-lg font-bold ${isPast ? "text-gray-500" : "text-violet-600"}`}>
                                {formatDashboardTime(startTime, displayTimeZone)}
                              </p>
                            </div>
                              <div className="min-w-0">
                                <p className="truncate font-medium text-gray-900">{cls.classType.name}</p>
                                <p className="text-sm text-gray-500">
                                {cls.teacher.user.firstName} {cls.teacher.user.lastName}
                              </p>
                                <div className="mt-1 flex items-center gap-2">
                                  <Badge variant="secondary" className="max-w-full text-xs">
                                  <MapPin className="h-3 w-3 mr-1" />
                                    <span className="truncate">{cls.location.name}</span>
                                </Badge>
                                </div>
                              </div>
                            </div>
                            <div className="sm:text-right">
                              <div className={`text-lg font-bold ${
                              fillPercent >= 100 ? "text-red-500" : fillPercent >= 80 ? "text-amber-500" : "text-emerald-500"
                            }`}>
                              {cls._count.bookings}/{cls.capacity}
                            </div>
                            <p className="text-xs text-gray-500">{fillPercent}% full</p>
                            {isPast && <Badge variant="secondary" className="mt-1 text-xs">Completed</Badge>}
                            </div>
                          </div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              ) : (
                <div className="text-center py-12 bg-gray-50 rounded-xl">
                  <Calendar className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500 font-medium">No classes scheduled today</p>
                  <p className="text-sm text-gray-400 mt-1">Add a class to get started</p>
                  <Link href={`${linkPrefix}/schedule/new`}>
                    <Button className="mt-4 bg-violet-600 hover:bg-violet-700" size="sm">
                      <CalendarPlus className="h-4 w-4 mr-2" />
                      Add Class
                    </Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>
        )

      case "atRisk":
        return (
          <Card className="border border-[#d7d2ca] shadow-sm bg-white">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                    <AlertCircle className="h-5 w-5 text-amber-600" />
                  </div>
                  <div>
                    <h3 className="font-semibold tracking-[0.01em] text-gray-900">Needs Attention</h3>
                    <p className="text-sm text-gray-500">Inactive 21+ days</p>
                  </div>
                </div>
              </div>

              {data.atRiskClients.length > 0 ? (
                <div className="space-y-3">
                  {data.atRiskClients.map((client) => (
                    <Link key={client.id} href={`${linkPrefix}/clients/${client.id}`}>
                      <div className="flex items-center justify-between p-3 bg-amber-50 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-amber-200 flex items-center justify-center text-amber-700 font-medium text-sm">
                            {client.firstName[0]}
                            {client.lastName[0]}
                          </div>
                          <div>
                            <p className="font-medium text-gray-900 text-sm">
                              {client.firstName} {client.lastName}
                            </p>
                            <p className="text-xs text-amber-600">Last active 21+ days ago</p>
                          </div>
                        </div>
                        <Button variant="ghost" size="sm" className="h-8 text-amber-700 hover:text-amber-800 hover:bg-amber-200">
                          <Mail className="h-4 w-4" />
                        </Button>
                      </div>
                    </Link>
                  ))}
                  <Link href={`${linkPrefix}/clients?filter=at-risk`} className="block">
                    <Button variant="outline" className="w-full mt-2 text-amber-700 border-amber-200 hover:bg-amber-50">
                      View all at-risk clients
                      <ArrowRight className="h-4 w-4 ml-2" />
                    </Button>
                  </Link>
                </div>
              ) : (
                <div className="text-center py-8 bg-emerald-50 rounded-xl">
                  <CheckCircle className="h-12 w-12 text-emerald-400 mx-auto mb-3" />
                  <p className="text-emerald-700 font-medium">All clients active!</p>
                  <p className="text-sm text-emerald-600 mt-1">No clients need attention</p>
                </div>
              )}
            </CardContent>
          </Card>
        )

      case "comingUp":
        return (
          <Card className="border border-[#d7d2ca] shadow-sm bg-white">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-teal-100 flex items-center justify-center">
                    <Sparkles className="h-5 w-5 text-teal-600" />
                  </div>
                  <div>
                    <h3 className="font-semibold tracking-[0.01em] text-gray-900">Coming Up</h3>
                    <p className="text-sm text-gray-500">Next {data.upcomingClasses.length} classes</p>
                  </div>
                </div>
              </div>

              {data.upcomingClasses.length > 0 ? (
                <div className="space-y-3">
                  {data.upcomingClasses.slice(0, 4).map((cls) => (
                    <Link key={cls.id} href={`${linkPrefix}/schedule/${cls.id}`}>
                      <div className="p-3 bg-gray-50 rounded-lg hover:bg-teal-50 transition-colors cursor-pointer">
                        <div className="flex items-center justify-between mb-1">
                          <p className="font-medium text-gray-900 text-sm">{cls.classType.name}</p>
                          <span className={`text-xs font-medium ${cls._count.bookings >= cls.capacity ? "text-red-500" : "text-teal-500"}`}>
                            {cls._count.bookings}/{cls.capacity}
                          </span>
                        </div>
                        <p className="text-xs text-gray-500">
                          {formatDashboardDate(cls.startTime, displayTimeZone)} at{" "}
                          {formatDashboardTime(cls.startTime, displayTimeZone)}
                        </p>
                        <p className="text-xs text-gray-400 mt-1">
                          {cls.teacher.user.firstName} {cls.teacher.user.lastName[0]}. • {cls.location.name}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 bg-gray-50 rounded-xl">
                  <Calendar className="h-10 w-10 text-gray-300 mx-auto mb-2" />
                  <p className="text-gray-500 text-sm">No upcoming classes</p>
                </div>
              )}
            </CardContent>
          </Card>
        )

      case "recentActivity":
        return (
          <Card className="border border-[#d7d2ca] shadow-sm bg-white">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                    <Activity className="h-5 w-5 text-blue-600" />
                  </div>
                  <div>
                    <h3 className="font-semibold tracking-[0.01em] text-gray-900">Recent Activity</h3>
                    <p className="text-sm text-gray-500">Latest bookings</p>
                  </div>
                </div>
                <Link href={`${linkPrefix}/activity`} className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                  View all
                </Link>
              </div>

              {data.recentBookings.length > 0 ? (
                <div className="space-y-3">
                  {data.recentBookings.slice(0, 5).map((booking) => (
                    <Link
                      key={booking.id}
                      href={booking.client.id ? `${linkPrefix}/clients/${booking.client.id}` : `${linkPrefix}/activity`}
                      className="flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-blue-50"
                    >
                      <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-medium text-xs">
                        {booking.client.firstName[0]}
                        {booking.client.lastName[0]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate">
                          {booking.client.firstName} {booking.client.lastName}
                        </p>
                        <p className="text-xs text-gray-500 truncate">{booking.classSession.classType.name}</p>
                      </div>
                      <div className="text-right">
                        {booking.status === "CONFIRMED" ? (
                          <CheckCircle className="h-4 w-4 text-emerald-500" />
                        ) : booking.status === "CANCELLED" ? (
                          <XCircle className="h-4 w-4 text-red-500" />
                        ) : (
                          <Clock className="h-4 w-4 text-gray-400" />
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 bg-gray-50 rounded-xl">
                  <Users className="h-10 w-10 text-gray-300 mx-auto mb-2" />
                  <p className="text-gray-500 text-sm">No recent activity</p>
                </div>
              )}
            </CardContent>
          </Card>
        )

      case "studioStats":
        return (
          <Card className="border border-[#d7d2ca] shadow-sm bg-white">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                    <BarChart3 className="h-5 w-5 text-purple-600" />
                  </div>
                  <div>
                    <h3 className="font-semibold tracking-[0.01em] text-gray-900">Studio Stats</h3>
                    <p className="text-sm text-gray-500">Quick overview</p>
                  </div>
                </div>
                <Link href={`${linkPrefix}/reports`} className="text-sm text-purple-600 hover:text-purple-700 font-medium">
                  Reports
                </Link>
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <MapPin className="h-4 w-4 text-gray-400" />
                    <span className="text-sm text-gray-600">Locations</span>
                  </div>
                  <span className="font-semibold text-gray-900">{data.studioStats.locations}</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <Users className="h-4 w-4 text-gray-400" />
                    <span className="text-sm text-gray-600">Instructors</span>
                  </div>
                  <span className="font-semibold text-gray-900">{data.studioStats.teachers}</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <Calendar className="h-4 w-4 text-gray-400" />
                    <span className="text-sm text-gray-600">Class Types</span>
                  </div>
                  <span className="font-semibold text-gray-900">{data.studioStats.classTypes}</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <Star className="h-4 w-4 text-gray-400" />
                    <span className="text-sm text-gray-600">Total Clients</span>
                  </div>
                  <span className="font-semibold text-gray-900">{data.studioStats.totalClients}</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <Zap className="h-4 w-4 text-gray-400" />
                    <span className="text-sm text-gray-600">All-time Bookings</span>
                  </div>
                  <span className="font-semibold text-gray-900">{data.studioStats.totalBookings}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        )

      default:
        return null
    }
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{data.greeting}!</h1>
          <p className="text-gray-500 mt-1">{data.currentDate}</p>
          {supportsRangeFiltering && (
            <p className="text-sm text-gray-500 mt-1">
              Showing metric cards for{" "}
              <span className="font-medium text-gray-700">{pendingRangeLabel ?? selectedRange.label}</span>
            </p>
          )}
          {supportsRangeFiltering && isRangeUpdating && (
            <p className="text-xs text-violet-600 mt-1">Updating dashboard range...</p>
          )}
        </div>

        <div className="flex w-full flex-col gap-3 lg:w-auto lg:items-end">
          <div className="grid min-w-0 grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:justify-end">
            <Link href={`${linkPrefix}/clients/new`} className="min-w-0">
              <Button variant="outline" size="sm" className="w-full border-[#cfc8be] bg-white hover:bg-gray-50 sm:w-auto">
                <UserPlus className="h-4 w-4 mr-2" />
                Add Client
              </Button>
            </Link>
            <Link href={`${linkPrefix}/schedule/new`} className="min-w-0">
              <Button variant="outline" size="sm" className="w-full border-[#cfc8be] bg-white hover:bg-gray-50 sm:w-auto">
                <CalendarPlus className="h-4 w-4 mr-2" />
                Add Class
              </Button>
            </Link>
            <Link href={`${linkPrefix}/teachers/invite`} className="min-w-0">
              <Button variant="outline" size="sm" className="w-full border-[#cfc8be] bg-white hover:bg-gray-50 sm:w-auto">
                <GraduationCap className="h-4 w-4 mr-2" />
                Add Teacher
              </Button>
            </Link>
            <Link href={`${linkPrefix}/schedule`} className="min-w-0">
              <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto" size="sm">
                <Calendar className="h-4 w-4 mr-2" />
                View Schedule
              </Button>
            </Link>
          </div>

          {supportsRangeFiltering && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-start sm:justify-end">
              <p className="mb-2 text-xs text-gray-500 sm:hidden">
                Dashboard totals update for <span className="font-medium text-gray-700">{pendingRangeLabel ?? selectedRange.label}</span>.
              </p>
              <div className="app-scrollbar flex w-full gap-2 overflow-x-auto pb-1 sm:hidden">
                {quickRangeOptions.map((option) => (
                  <Button
                    key={option.key}
                    size="sm"
                    variant={selectedRangeUiKey === option.key ? "default" : "outline"}
                    className={
                      selectedRangeUiKey === option.key
                        ? "border-violet-600 bg-violet-600 hover:bg-violet-700"
                        : "border-[#cfc8be] bg-white text-gray-700 hover:bg-gray-50"
                    }
                    disabled={isRangeUpdating}
                    onClick={() => handlePeriodChange(option.key)}
                  >
                    {option.label}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant={selectedRangeUiKey === "custom" || showCustomDate ? "default" : "outline"}
                  className={
                    selectedRangeUiKey === "custom" || showCustomDate
                      ? "border-violet-600 bg-violet-600 hover:bg-violet-700"
                      : "border-[#cfc8be] bg-white text-gray-700 hover:bg-gray-50"
                  }
                  disabled={isRangeUpdating}
                  onClick={() => handlePeriodChange("custom")}
                >
                  Custom
                </Button>
              </div>

              {locationOptions.length > 1 ? (
                <Select value={selectedLocationUiId} onValueChange={updateDashboardLocation}>
                  <SelectTrigger className="w-full border-[#cfc8be] bg-white sm:w-[220px]">
                    <MapPin className="h-4 w-4 mr-2 text-gray-400" />
                    <SelectValue placeholder="Location" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All locations</SelectItem>
                    {locationOptions.map((location) => (
                      <SelectItem key={location.id} value={location.id}>
                        {location.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}

              {currencyOptions.length > 1 ? (
                <Select value={displayCurrency} onValueChange={updateDashboardCurrency}>
                  <SelectTrigger className="w-full border-[#cfc8be] bg-white sm:w-[160px]">
                    <DollarSign className="h-4 w-4 mr-2 text-gray-400" />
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
              ) : null}

              <div className="relative hidden sm:block">
                <Select value={selectedRangeUiKey === "custom" ? "custom" : selectedRangeUiKey} onValueChange={handlePeriodChange}>
                  <SelectTrigger className="w-full border-[#cfc8be] bg-white sm:w-[220px]">
                    <Calendar className="h-4 w-4 mr-2 text-gray-400" />
                    <SelectValue placeholder="Select period" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="this_month">This month</SelectItem>
                    <SelectItem value="7">Last 7 days</SelectItem>
                    <SelectItem value="30">Last 30 days</SelectItem>
                    <SelectItem value="90">Last 90 days</SelectItem>
                    <SelectItem value="365">Last 365 days</SelectItem>
                    <SelectItem value="custom">Custom Range...</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {showCustomDate && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowCustomDate(false)} />
                  <Card className="fixed inset-x-3 top-24 z-50 max-h-[calc(100dvh-7rem)] overflow-y-auto border shadow-xl bg-white sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-[340px]">
                    <CardContent className="p-0">
                      <div className="flex items-center justify-between p-4 border-b bg-gray-50 rounded-t-lg">
                        <h3 className="font-semibold text-gray-900">Select Date Range</h3>
                        <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setShowCustomDate(false)}>
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="p-4 space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <Label htmlFor="dashboard-custom-start-date">Start Date</Label>
                            <Input
                              id="dashboard-custom-start-date"
                              type="date"
                              value={customStartDate}
                              max={customEndDate || undefined}
                              onChange={(event) => setCustomStartDate(event.target.value)}
                              className="mt-1"
                            />
                          </div>
                          <div>
                            <Label htmlFor="dashboard-custom-end-date">End Date</Label>
                            <Input
                              id="dashboard-custom-end-date"
                              type="date"
                              value={customEndDate}
                              min={customStartDate || undefined}
                              onChange={(event) => setCustomEndDate(event.target.value)}
                              className="mt-1"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button variant="outline" onClick={() => setShowCustomDate(false)}>
                            Cancel
                          </Button>
                          <Button
                            className="bg-violet-600 hover:bg-violet-700"
                            disabled={!isCustomRangeValid}
                            onClick={applyCustomDateRange}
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
          )}

          <Button
            variant="outline"
            size="sm"
            className="w-full border-[#cfc8be] bg-white hover:bg-gray-50 sm:w-auto"
            onClick={() => setShowLayoutControls((prev) => !prev)}
          >
            <Settings2 className="h-4 w-4 mr-2" />
            Customize
          </Button>
        </div>
      </div>

      {showLayoutControls && (
          <Card className="border-0 shadow-sm mb-6">
          <CardContent className="p-4 space-y-5">
            <div>
              <p className="text-sm font-medium text-gray-900 mb-3">Show / Hide Widgets</p>
              <p className="text-xs text-gray-500 mb-3">Drag to reorder is enabled while this panel is open.</p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-4">
                {DEFAULT_WIDGET_ORDER.map((widget) => {
                  const isVisible = !hiddenWidgets.includes(widget)
                  return (
                    <button
                      key={widget}
                      type="button"
                      onClick={() => toggleWidgetVisibility(widget)}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                        isVisible
                          ? "bg-white border-gray-200 text-gray-800"
                          : "bg-gray-50 border-gray-200 text-gray-500"
                      }`}
                    >
                      <span className="min-w-0 truncate">{widgetMeta[widget].title}</span>
                      {isVisible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium text-gray-900 mb-3">Stats cards</p>
              <p className="text-xs text-gray-500 mb-3">Show or hide individual cards. Includes report datapoints from Reports.</p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-4">
                {statCardOrder.map((card) => {
                  const isVisible = !hiddenStatCards.includes(card)
                  return (
                    <button
                      key={card}
                      type="button"
                      onClick={() => toggleStatCardVisibility(card)}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                        isVisible
                          ? "bg-white border-gray-200 text-gray-800"
                          : "bg-gray-50 border-gray-200 text-gray-500"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate">{statCardMeta[card].title}</span>
                        {statCardMeta[card].source === "reports" && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">Report</Badge>
                        )}
                      </span>
                      {isVisible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    </button>
                  )
                })}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3">
        {visibleWidgets.map((widgetId) => (
          <div
            key={widgetId}
            draggable={showLayoutControls}
            onDragStart={() => {
              if (!showLayoutControls) return
              setDraggedWidget(widgetId)
            }}
            onDragOver={(e) => {
              if (showLayoutControls) {
                e.preventDefault()
              }
            }}
            onDrop={() => {
              if (!showLayoutControls || !draggedWidget) return
              setWidgetOrder((prev) => reorderWidgets(prev, draggedWidget, widgetId))
              setDraggedWidget(null)
            }}
            onDragEnd={() => setDraggedWidget(null)}
            className={`min-w-0 ${widgetMeta[widgetId].className ?? ""} ${draggedWidget === widgetId ? "opacity-70" : ""} ${showLayoutControls ? "cursor-move" : ""}`}
          >
            <div className="mb-2 flex items-center justify-between text-xs text-gray-400">
              <span>{widgetMeta[widgetId].title}</span>
              {showLayoutControls && (
                <div className="flex items-center gap-1">
                  <GripVertical className="h-3.5 w-3.5" />
                  <span>Drag to reorder</span>
                </div>
              )}
              </div>
            {renderWidget(widgetId)}
          </div>
        ))}
      </div>
    </div>
  )
}
