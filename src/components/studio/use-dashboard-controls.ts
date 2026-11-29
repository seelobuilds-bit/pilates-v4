"use client"

// Everything the studio home page keeps track of: the figures on screen, the period, location and
// currency pickers, and the owner's own layout (which sections and cards show, and in what order).
// Shared by the two looks of the home page: DashboardView (today's) and DashboardHome (the tidier
// one behind the "New menu and home page" switch).

import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { DashboardData } from "./types"
import { convertReportCurrency } from "@/lib/reporting/currency-conversion"
import {
  getBrowserLocalStorage,
  readStorageValue,
  removeStorageValue,
  writeStorageValue,
} from "@/lib/browser-storage"
import { dateLocaleFor } from "@/lib/date-locale"

export type WidgetId =
  | "overview"
  | "stats"
  | "quickActions"
  | "todaySchedule"
  | "atRisk"
  | "comingUp"
  | "recentActivity"
  | "studioStats"

export type BaseStatCardId = "monthlyRevenue" | "activeClients" | "weekBookings" | "atRiskClients"
export type StatCardId = BaseStatCardId | string

const STORAGE_KEY_PREFIX = "studio-dashboard-layout-v1"

export const DEFAULT_WIDGET_ORDER: WidgetId[] = [
  "overview",
  "stats",
  "quickActions",
  "todaySchedule",
  "atRisk",
  "comingUp",
  "recentActivity",
  "studioStats",
]

export const DEFAULT_BASE_STAT_CARD_ORDER: BaseStatCardId[] = [
  "monthlyRevenue",
  "activeClients",
  "weekBookings",
  "atRiskClients",
]

const DEFAULT_VISIBLE_STAT_CARDS: StatCardId[] = DEFAULT_BASE_STAT_CARD_ORDER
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

export function formatDashboardTime(value: Date | string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value))
}

export function formatDashboardDate(value: Date | string, timeZone: string) {
  return new Intl.DateTimeFormat(dateLocaleFor(timeZone), {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone,
  }).format(new Date(value))
}

export function reorderWidgets(order: WidgetId[], draggedId: WidgetId, targetId: WidgetId) {
  if (draggedId === targetId) return order
  const next = [...order]
  const draggedIndex = next.indexOf(draggedId)
  const targetIndex = next.indexOf(targetId)
  if (draggedIndex === -1 || targetIndex === -1) return order
  next.splice(draggedIndex, 1)
  next.splice(targetIndex, 0, draggedId)
  return next
}

export type DashboardControlsOptions = {
  data: DashboardData
  linkPrefix: string
  /** Where this look remembers the owner's layout, so the two looks never overwrite each other. */
  storageKeyPrefix?: string
  /** The sections this look has, in the order a studio sees them first. */
  defaultWidgetOrder?: WidgetId[]
  /** The figure cards shown until the owner picks their own. */
  defaultVisibleStatCards?: StatCardId[]
}

export function useDashboardControls({
  data: initialData,
  linkPrefix,
  storageKeyPrefix = STORAGE_KEY_PREFIX,
  defaultWidgetOrder = DEFAULT_WIDGET_ORDER,
  defaultVisibleStatCards = DEFAULT_VISIBLE_STAT_CARDS,
}: DashboardControlsOptions) {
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
  const storageKey = useMemo(() => `${storageKeyPrefix}:${linkPrefix}`, [linkPrefix, storageKeyPrefix])
  const visibleReportDatapoints = useMemo(
    () => (moduleAccess.reportsEnabled ? data.reportDatapoints : []),
    [data.reportDatapoints, moduleAccess.reportsEnabled]
  )
  const reportStatCardIds = useMemo(() => visibleReportDatapoints.map((datapoint) => datapoint.id), [visibleReportDatapoints])
  const availableStatCardIds = useMemo<StatCardId[]>(
    () => [...DEFAULT_BASE_STAT_CARD_ORDER, ...reportStatCardIds],
    [reportStatCardIds]
  )

  const [widgetOrder, setWidgetOrder] = useState<WidgetId[]>(defaultWidgetOrder)
  const [hiddenWidgets, setHiddenWidgets] = useState<WidgetId[]>([])
  const [statCardOrder, setStatCardOrder] = useState<StatCardId[]>(availableStatCardIds)
  const [hiddenStatCards, setHiddenStatCards] = useState<StatCardId[]>(
    availableStatCardIds.filter((id) => !defaultVisibleStatCards.includes(id))
  )
  const [layoutRestored, setLayoutRestored] = useState(false)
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
      (id) => !defaultVisibleStatCards.includes(id)
    )
    const stored = readStorageValue(getBrowserLocalStorage(), storageKey)
    setLayoutRestored(true)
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
      const validStoredOrder = storedOrder.filter((id): id is WidgetId => defaultWidgetOrder.includes(id))
      const missing = defaultWidgetOrder.filter((id) => !validStoredOrder.includes(id))
      const mergedOrder = [...validStoredOrder, ...missing]

      const storedHidden = (parsed.hidden ?? []).filter((id): id is WidgetId => defaultWidgetOrder.includes(id))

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
      setWidgetOrder(defaultWidgetOrder)
      setHiddenWidgets([])
      setStatCardOrder(availableStatCardIds)
      setHiddenStatCards(availableStatCardIds.filter((id) => !defaultVisibleStatCards.includes(id)))
    }
  }, [storageKey, availableStatCardIds, defaultWidgetOrder, defaultVisibleStatCards])

  useEffect(() => {
    // Never save before the owner's saved layout has been read back: saving the starting layout
    // first would wipe it (seen when the page's effects run twice, as they do in development).
    if (!layoutRestored) return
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
  }, [layoutRestored, storageKey, widgetOrder, hiddenWidgets, statCardOrder, hiddenStatCards])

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

  return {
    data,
    now,
    displayTimeZone,
    moduleAccess,
    supportsRangeFiltering,
    selectedRange,
    visibleReportDatapoints,
    widgetOrder,
    setWidgetOrder,
    hiddenWidgets,
    statCardOrder,
    hiddenStatCards,
    draggedWidget,
    setDraggedWidget,
    showLayoutControls,
    setShowLayoutControls,
    showCustomDate,
    setShowCustomDate,
    customStartDate,
    setCustomStartDate,
    customEndDate,
    setCustomEndDate,
    selectedRangeUiKey,
    pendingRangeLabel,
    isRangeUpdating,
    currencyOptions,
    locationOptions,
    displayCurrency,
    displayRevenue,
    selectedLocationUiId,
    isCustomRangeValid,
    handlePeriodChange,
    applyCustomDateRange,
    updateDashboardCurrency,
    updateDashboardLocation,
    quickRangeOptions,
    visibleWidgets,
    toggleWidgetVisibility,
    visibleStatCards,
    toggleStatCardVisibility,
    statCardMeta,
    reportDatapointsById,
  }
}
