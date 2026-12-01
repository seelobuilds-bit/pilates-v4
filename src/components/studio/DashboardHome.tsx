"use client"

// The tidier studio home page, shown to studios with the "New menu and home page" switch on.
// Same figures, pickers and personal layout as DashboardView (they share use-dashboard-controls);
// what changes is the order (today first), one colour for every icon, and no shortcut cards that
// only repeat the menu.

import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { dashEnterStyle } from "@/components/ui/dash-card"
import { groupHomeCards, type HomeCardWidth } from "@/lib/home-layout"
import type { CSSProperties } from "react"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader, PageShell } from "@/components/ui/page-header"
import { SECTION_LINK_CLASS, SectionCard } from "@/components/ui/section-card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { StatCard } from "@/components/ui/stat-card"
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calendar,
  CalendarPlus,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  GripVertical,
  History,
  MapPin,
  Percent,
  Settings2,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react"
import { cn, formatCurrency } from "@/lib/utils"
import type { DashboardData } from "./types"
import {
  formatDashboardDate,
  formatDashboardTime,
  reorderWidgets,
  useDashboardControls,
  type StatCardId,
  type WidgetId,
} from "./use-dashboard-controls"

interface DashboardHomeProps {
  data: DashboardData
  linkPrefix?: string
}

// Today first, then straight under it how the studio is doing (Charlie, 29 Nov: the figures were
// too far down the page), then the lists. The old shortcut cards are gone: each one was a copy of
// a menu link.
const HOME_WIDGET_ORDER: WidgetId[] = [
  "overview",
  "stats",
  "todaySchedule",
  "atRisk",
  "comingUp",
  "recentActivity",
  "studioStats",
]

const HOME_DEFAULT_STAT_CARDS: StatCardId[] = ["monthlyRevenue", "weekBookings", "avgFillRate", "activeClients"]

// Report figures that only repeat a card or a panel already on the page.
const REPEATED_STAT_CARDS = new Set<StatCardId>(["revenueGrowth", "totalClients", "bookingsThisMonth", "activeTeachers"])

const WIDGET_TITLES: Record<WidgetId, string> = {
  overview: "Today at a glance",
  stats: "How the studio is doing",
  quickActions: "Shortcuts",
  todaySchedule: "Today's classes",
  atRisk: "Needs attention",
  comingUp: "Coming up",
  recentActivity: "Latest bookings",
  studioStats: "Your studio",
}

// How wide each card is. Wide and narrow cards sit in two columns that each pack their own cards
// close together (lib/home-layout.ts), so a long list on the left never leaves a gap on the right.
const WIDGET_WIDTHS: Record<WidgetId, HomeCardWidth> = {
  overview: "full",
  stats: "full",
  quickActions: "full",
  todaySchedule: "wide",
  atRisk: "narrow",
  comingUp: "narrow",
  recentActivity: "wide",
  studioStats: "narrow",
}

const STAT_CARD_LABELS: Record<string, string> = {
  monthlyRevenue: "Revenue",
  activeClients: "Active clients",
  weekBookings: "Bookings",
  atRiskClients: "Clients at risk",
  avgFillRate: "Average fill rate",
  classesThisMonth: "Classes",
}

const BOOKING_STATUS_WORDS: Record<string, string> = {
  CONFIRMED: "Booked",
  PENDING: "Pending",
  COMPLETED: "Attended",
  CANCELLED: "Cancelled",
  NO_SHOW: "No-show",
  WAITLISTED: "Waiting list",
}

function bookingStatusWords(status: string) {
  return BOOKING_STATUS_WORDS[status] ?? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, " ")
}

function initials(firstName?: string | null, lastName?: string | null) {
  return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase() || "?"
}

const ROW_CLASS =
  "flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export function DashboardHome({ data: initialData, linkPrefix = "/studio" }: DashboardHomeProps) {
  const {
    data,
    now,
    displayTimeZone,
    moduleAccess,
    supportsRangeFiltering,
    selectedRange,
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
    visibleWidgets,
    toggleWidgetVisibility,
    visibleStatCards,
    toggleStatCardVisibility,
    reportDatapointsById,
  } = useDashboardControls({
    data: initialData,
    linkPrefix,
    // v2: the figures moved up; a remembered v1 order would hide that.
    storageKeyPrefix: "studio-home-layout-v2",
    defaultWidgetOrder: HOME_WIDGET_ORDER,
    defaultVisibleStatCards: HOME_DEFAULT_STAT_CARDS,
  })

  // The next class still to start today, for the line under the date.
  const nextClass = data.todayClasses.find((cls) => new Date(cls.startTime) >= now) ?? null
  const rangeLabel = pendingRangeLabel ?? selectedRange.label
  const periodWords =
    selectedRange.key === "today" ? "today" : selectedRange.key === "this_month" ? "this month" : "in this period"
  const offeredStatCards = statCardOrder.filter((card) => !REPEATED_STAT_CARDS.has(card))
  const shownStatCards = visibleStatCards.filter((card) => !REPEATED_STAT_CARDS.has(card))

  const renderStatCard = (cardId: StatCardId, index: number) => {
    const reportsHref = moduleAccess.reportsEnabled ? `${linkPrefix}/reports` : undefined
    switch (cardId) {
      case "monthlyRevenue":
        return (
          <StatCard
            key={cardId}
            label={STAT_CARD_LABELS[cardId]}
            value={formatCurrency(displayRevenue, displayCurrency)}
            hint={
              <>
                <span className="font-medium text-gray-700">
                  {data.stats.revenueChange > 0 ? "+" : ""}
                  {data.stats.revenueChange}%
                </span>{" "}
                vs {selectedRange.compareLabel}
              </>
            }
            icon={<Wallet />}
            href={reportsHref}
            index={index}
          />
        )
      case "weekBookings":
        return (
          <StatCard
            key={cardId}
            label={STAT_CARD_LABELS[cardId]}
            value={data.stats.weekBookings}
            hint={
              <>
                <span className="font-medium text-gray-700">{data.stats.todayBookings}</span> made today
              </>
            }
            icon={<Calendar />}
            href={`${linkPrefix}/activity`}
            index={index}
          />
        )
      case "activeClients":
        return (
          <StatCard
            key={cardId}
            label={STAT_CARD_LABELS[cardId]}
            value={data.stats.activeClients}
            hint={
              <>
                <span className="font-medium text-gray-700">+{data.stats.newClientsThisWeek}</span> new {periodWords}
              </>
            }
            icon={<Users />}
            href={`${linkPrefix}/clients`}
            index={index}
          />
        )
      case "atRiskClients":
        return (
          <StatCard
            key={cardId}
            label={STAT_CARD_LABELS[cardId]}
            value={data.stats.atRiskClientsCount}
            hint={
              <>
                <span className="font-medium text-gray-700">{data.stats.churnRate}%</span> haven&apos;t booked in 30 days
              </>
            }
            icon={<AlertCircle />}
            href={`${linkPrefix}/clients?filter=at-risk`}
            index={index}
          />
        )
      default: {
        const datapoint = reportDatapointsById.get(cardId)
        if (!datapoint) return null
        return (
          <StatCard
            key={cardId}
            label={STAT_CARD_LABELS[cardId] ?? datapoint.title}
            value={datapoint.value}
            hint={cardId === "avgFillRate" ? "of places filled" : "ran or are booked in"}
            icon={cardId === "avgFillRate" ? <Percent /> : <BarChart3 />}
            href={reportsHref}
            index={index}
          />
        )
      }
    }
  }

  const filters = supportsRangeFiltering ? (
    <div className="relative flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
      {locationOptions.length > 1 ? (
        <Select value={selectedLocationUiId} onValueChange={updateDashboardLocation}>
          <SelectTrigger aria-label="Location" className="w-full border-[#cfc8be] bg-white sm:w-[200px]">
            <MapPin className="mr-2 h-4 w-4 text-gray-400" />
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
          <SelectTrigger aria-label="Currency" className="w-full border-[#cfc8be] bg-white sm:w-[120px]">
            <Wallet className="mr-2 h-4 w-4 text-gray-400" />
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

      <Select value={selectedRangeUiKey} onValueChange={handlePeriodChange}>
        <SelectTrigger aria-label="Period" className="w-full border-[#cfc8be] bg-white sm:w-[190px]">
          <Calendar className="mr-2 h-4 w-4 text-gray-400" />
          <SelectValue placeholder="Select period" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="today">Today</SelectItem>
          <SelectItem value="this_month">This month</SelectItem>
          <SelectItem value="7">Last 7 days</SelectItem>
          <SelectItem value="30">Last 30 days</SelectItem>
          <SelectItem value="90">Last 90 days</SelectItem>
          <SelectItem value="365">Last 365 days</SelectItem>
          <SelectItem value="custom">Choose dates...</SelectItem>
        </SelectContent>
      </Select>

      {showCustomDate && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setShowCustomDate(false)} />
          <Card className="fixed inset-x-3 top-24 z-50 max-h-[calc(100dvh-7rem)] overflow-y-auto border bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[340px]">
            <CardContent className="p-0">
              <div className="flex items-center justify-between rounded-t-lg border-b bg-gray-50 p-4">
                <h3 className="font-semibold text-gray-900">Choose dates</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0"
                  aria-label="Close"
                  onClick={() => setShowCustomDate(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="space-y-4 p-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="home-custom-start-date">From</Label>
                    <Input
                      id="home-custom-start-date"
                      type="date"
                      value={customStartDate}
                      max={customEndDate || undefined}
                      onChange={(event) => setCustomStartDate(event.target.value)}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="home-custom-end-date">To</Label>
                    <Input
                      id="home-custom-end-date"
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
                  <Button disabled={!isCustomRangeValid} onClick={applyCustomDateRange}>
                    Show these dates
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  ) : null

  const renderWidget = (widgetId: WidgetId) => {
    switch (widgetId) {
      case "overview":
        return (
          <section
            aria-label={WIDGET_TITLES.overview}
            className="overflow-hidden rounded-xl bg-studio-deep px-5 py-5 text-white shadow-sm sm:px-7"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-white/75">Today</p>
                <h2 className="mt-1 text-xl font-semibold tracking-[0.01em]">{data.currentDate}</h2>
                <p className="mt-1 truncate text-sm text-white/85">
                  {nextClass
                    ? `Next: ${nextClass.classType.name} at ${formatDashboardTime(nextClass.startTime, displayTimeZone)}, ${nextClass._count.bookings} of ${nextClass.capacity} booked`
                    : data.todayOverview.classCount > 0
                      ? "All of today's classes have finished."
                      : "No classes on the schedule today."}
                </p>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-center sm:flex sm:gap-3">
                {[
                  { label: "Classes", value: data.todayOverview.classCount },
                  { label: "Booked in", value: data.todayOverview.bookingsCount },
                  { label: "Full", value: `${data.todayOverview.fillRate}%` },
                ].map((item) => (
                  <div
                    key={item.label}
                    // An inline colour: the dashboard's brand styles repaint any "bg-white…" class as a solid surface.
                    style={{ backgroundColor: "rgb(255 255 255 / 0.13)" }}
                    className="flex min-w-[5.5rem] flex-col-reverse rounded-lg px-3 py-2.5 ring-1 ring-inset ring-white/15"
                  >
                    <dt className="text-xs text-white/80">{item.label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums sm:text-3xl">{item.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
        )

      case "stats":
        return (
          <section aria-label={WIDGET_TITLES.stats}>
            <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="text-lg font-semibold tracking-[0.01em] text-gray-900">{WIDGET_TITLES.stats}</h2>
                <p className="text-sm text-gray-500" aria-live="polite">
                  {isRangeUpdating ? "Updating the figures..." : supportsRangeFiltering ? rangeLabel : "This month"}
                </p>
              </div>
              {filters}
            </div>
            {shownStatCards.length > 0 ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">{shownStatCards.map(renderStatCard)}</div>
            ) : (
              <EmptyState
                variant="card"
                size="sm"
                title="No figures showing"
                description="Use Customise at the top of the page to choose which figures you see here."
              />
            )}
          </section>
        )

      case "todaySchedule":
        return (
          <SectionCard
            icon={<Clock />}
            title={WIDGET_TITLES.todaySchedule}
            description={
              data.todayClasses.length === 1 ? "1 class today" : `${data.todayClasses.length} classes today`
            }
            action={
              <Link href={`${linkPrefix}/schedule`} className={SECTION_LINK_CLASS}>
                Full schedule
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          >
            {data.todayClasses.length > 0 ? (
              <ul className="divide-y divide-gray-100">
                {data.todayClasses.map((cls) => {
                  const startTime = new Date(cls.startTime)
                  const isPast = startTime < now
                  const fillPercent = cls.capacity > 0 ? Math.round((cls._count.bookings / cls.capacity) * 100) : 0
                  const isFull = cls.capacity > 0 && cls._count.bookings >= cls.capacity
                  return (
                    <li key={cls.id}>
                      <Link href={`${linkPrefix}/schedule/${cls.id}`} className={cn(ROW_CLASS, "px-1 py-3 sm:px-3", isPast && "opacity-60")}>
                        <span className="w-[4.25rem] shrink-0 text-sm font-semibold tabular-nums text-gray-900 sm:w-[4.75rem]">
                          {formatDashboardTime(startTime, displayTimeZone)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-gray-900">{cls.classType.name}</span>
                          <span className="block truncate text-sm text-gray-500">
                            {cls.teacher.user.firstName} {cls.teacher.user.lastName} · {cls.location.name}
                          </span>
                        </span>
                        <span className="w-[4.5rem] shrink-0 text-right sm:w-24">
                          <span className="block text-sm font-semibold tabular-nums text-gray-900">
                            {cls._count.bookings}/{cls.capacity}
                          </span>
                          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
                            <span
                              className="dash-bar-grow block h-full rounded-full bg-studio-deep"
                              style={{ width: `${Math.min(100, fillPercent)}%` }}
                            />
                          </span>
                          <span className="mt-1 block text-xs text-gray-500">
                            {isPast ? "Finished" : isFull ? "Full" : `${fillPercent}% full`}
                          </span>
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <EmptyState
                size="sm"
                icon={<Calendar />}
                title="No classes today"
                description="Classes you add to the schedule for today show up here."
                action={
                  <Button asChild size="sm">
                    <Link href={`${linkPrefix}/schedule/new`}>
                      <CalendarPlus className="mr-2 h-4 w-4" />
                      Add class
                    </Link>
                  </Button>
                }
              />
            )}
          </SectionCard>
        )

      case "atRisk":
        return (
          <SectionCard
            icon={<AlertCircle />}
            title={WIDGET_TITLES.atRisk}
            description="No class in 21 days"
            action={
              data.stats.atRiskClientsCount > 0 ? (
                <Badge variant="secondary">{data.stats.atRiskClientsCount}</Badge>
              ) : null
            }
          >
            {data.atRiskClients.length > 0 ? (
              <>
                <ul className="-mx-3">
                  {data.atRiskClients.map((client) => (
                    <li key={client.id}>
                      <Link href={`${linkPrefix}/clients/${client.id}`} className={ROW_CLASS}>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-sm font-medium text-gray-700">
                          {initials(client.firstName, client.lastName)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900">
                            {client.firstName} {client.lastName}
                          </span>
                          <span className="block truncate text-xs text-gray-500">{client.email}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
                <Button asChild variant="outline" className="mt-3 w-full">
                  <Link href={`${linkPrefix}/clients?filter=at-risk`}>See everyone at risk</Link>
                </Button>
              </>
            ) : (
              <EmptyState
                size="sm"
                icon={<Users />}
                title="Nobody needs a nudge"
                description="Every client with a booking has been in during the last 21 days."
              />
            )}
          </SectionCard>
        )

      case "comingUp":
        return (
          <SectionCard icon={<Calendar />} title={WIDGET_TITLES.comingUp} description="Next on the schedule">
            {data.upcomingClasses.length > 0 ? (
              <ul className="-mx-3">
                {data.upcomingClasses.slice(0, 4).map((cls) => (
                  <li key={cls.id}>
                    <Link href={`${linkPrefix}/schedule/${cls.id}`} className={ROW_CLASS}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-gray-900">{cls.classType.name}</span>
                        <span className="block truncate text-xs text-gray-500">
                          {formatDashboardDate(cls.startTime, displayTimeZone)} at{" "}
                          {formatDashboardTime(cls.startTime, displayTimeZone)} · {cls.teacher.user.firstName}{" "}
                          {cls.teacher.user.lastName?.[0] ? `${cls.teacher.user.lastName[0]}.` : ""} · {cls.location.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">
                        {cls._count.bookings}/{cls.capacity}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState size="sm" icon={<Calendar />} title="Nothing coming up" description="Add classes to the schedule to see them here." />
            )}
          </SectionCard>
        )

      case "recentActivity":
        return (
          <SectionCard
            icon={<History />}
            title={WIDGET_TITLES.recentActivity}
            description="Newest first"
            action={
              <Link href={`${linkPrefix}/activity`} className={SECTION_LINK_CLASS}>
                See all
              </Link>
            }
          >
            {data.recentBookings.length > 0 ? (
              <ul className="-mx-3">
                {data.recentBookings.slice(0, 5).map((booking) => (
                  <li key={booking.id}>
                    <Link
                      href={booking.client.id ? `${linkPrefix}/clients/${booking.client.id}` : `${linkPrefix}/activity`}
                      className={ROW_CLASS}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-medium text-gray-700">
                        {initials(booking.client.firstName, booking.client.lastName)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-gray-900">
                          {booking.client.firstName} {booking.client.lastName}
                        </span>
                        <span className="block truncate text-xs text-gray-500">{booking.classSession.classType.name}</span>
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-xs font-medium",
                          booking.status === "CANCELLED" || booking.status === "NO_SHOW" ? "text-red-600" : "text-gray-500"
                        )}
                      >
                        {bookingStatusWords(booking.status)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState size="sm" icon={<History />} title="No bookings yet" description="New bookings and cancellations show up here." />
            )}
          </SectionCard>
        )

      case "studioStats":
        return (
          <SectionCard
            icon={<BarChart3 />}
            title={WIDGET_TITLES.studioStats}
            description="What you have set up"
            action={
              moduleAccess.reportsEnabled ? (
                <Link href={`${linkPrefix}/reports`} className={SECTION_LINK_CLASS}>
                  Reports
                </Link>
              ) : null
            }
          >
            <ul className="-mx-3">
              {[
                { label: "Locations", value: data.studioStats.locations, href: `${linkPrefix}/locations`, icon: MapPin },
                { label: "Teachers", value: data.studioStats.teachers, href: `${linkPrefix}/teachers`, icon: GraduationCap },
                { label: "Class types", value: data.studioStats.classTypes, href: `${linkPrefix}/classes`, icon: BookOpen },
                { label: "Clients", value: data.studioStats.totalClients, href: `${linkPrefix}/clients`, icon: Users },
                { label: "Bookings so far", value: data.studioStats.totalBookings, href: `${linkPrefix}/activity`, icon: Calendar },
              ].map((row) => (
                <li key={row.label}>
                  <Link href={row.href} className={ROW_CLASS}>
                    <row.icon className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-600">{row.label}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-gray-900">{row.value}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </SectionCard>
        )

      default:
        return null
    }
  }

  // One card in its place on the page, with the drag handles shown while customising.
  // `phoneOrder` keeps the person's own order on a phone, where the two columns become one.
  const renderWidgetBox = (widgetId: WidgetId, phoneOrder?: number) => (
    <div
      key={widgetId}
      style={{
        ...dashEnterStyle(visibleWidgets.indexOf(widgetId)),
        ...(phoneOrder === undefined ? null : ({ "--home-order": phoneOrder } as CSSProperties)),
      }}
      draggable={showLayoutControls}
      onDragStart={() => {
        if (showLayoutControls) setDraggedWidget(widgetId)
      }}
      onDragOver={(event) => {
        if (showLayoutControls) event.preventDefault()
      }}
      onDrop={() => {
        if (!showLayoutControls || !draggedWidget) return
        setWidgetOrder((prev) => reorderWidgets(prev, draggedWidget, widgetId))
        setDraggedWidget(null)
      }}
      onDragEnd={() => setDraggedWidget(null)}
      className={cn(
        "dash-enter min-w-0",
        phoneOrder !== undefined && "order-[var(--home-order)] lg:order-none",
        draggedWidget === widgetId && "opacity-70",
        showLayoutControls && "cursor-move"
      )}
    >
      {showLayoutControls && (
        <div className="mb-2 flex items-center gap-1 text-xs text-gray-500">
          <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Drag to move: {WIDGET_TITLES[widgetId]}</span>
        </div>
      )}
      {renderWidget(widgetId)}
    </div>
  )

  return (
    <PageShell className="overflow-x-hidden">
      <PageHeader
        title={`${data.greeting}`}
        description="Here is what is happening at your studio."
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showLayoutControls}
              onClick={() => setShowLayoutControls((prev) => !prev)}
            >
              <Settings2 className="mr-2 h-4 w-4" />
              Customise
            </Button>
            <Button asChild variant="outline" size="sm" className="border-[#cfc8be] bg-white hover:bg-gray-50">
              <Link href={`${linkPrefix}/teachers/invite`}>
                <GraduationCap className="mr-2 h-4 w-4" />
                Add teacher
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="border-[#cfc8be] bg-white hover:bg-gray-50">
              <Link href={`${linkPrefix}/clients/new`}>
                <UserPlus className="mr-2 h-4 w-4" />
                Add client
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href={`${linkPrefix}/schedule/new`}>
                <CalendarPlus className="mr-2 h-4 w-4" />
                Add class
              </Link>
            </Button>
          </>
        }
      />

      {showLayoutControls && (
        <div className="dash-card dash-enter mb-6 space-y-5 p-4">
          <div>
            <p className="text-sm font-medium text-gray-900">Sections on this page</p>
            <p className="mb-3 mt-1 text-xs text-gray-500">
              Click a section to show or hide it. While this box is open you can also drag sections into the order you like.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {HOME_WIDGET_ORDER.map((widget) => {
                const isVisible = !hiddenWidgets.includes(widget)
                return (
                  <button
                    key={widget}
                    type="button"
                    aria-pressed={isVisible}
                    onClick={() => toggleWidgetVisibility(widget)}
                    className={cn(
                      "flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isVisible ? "bg-white text-gray-900" : "bg-gray-50 text-gray-500"
                    )}
                  >
                    <span className="min-w-0 truncate">{WIDGET_TITLES[widget]}</span>
                    {isVisible ? <Eye className="h-4 w-4" aria-hidden="true" /> : <EyeOff className="h-4 w-4" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          </div>
          <div>
            <p className="text-sm font-medium text-gray-900">Figures</p>
            <p className="mb-3 mt-1 text-xs text-gray-500">Choose the figures shown under &quot;{WIDGET_TITLES.stats}&quot;.</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {offeredStatCards.map((card) => {
                const isVisible = !hiddenStatCards.includes(card)
                return (
                  <button
                    key={card}
                    type="button"
                    aria-pressed={isVisible}
                    onClick={() => toggleStatCardVisibility(card)}
                    className={cn(
                      "flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isVisible ? "bg-white text-gray-900" : "bg-gray-50 text-gray-500"
                    )}
                  >
                    <span className="min-w-0 truncate">
                      {STAT_CARD_LABELS[card] ?? reportDatapointsById.get(card)?.title ?? card}
                    </span>
                    {isVisible ? <Eye className="h-4 w-4" aria-hidden="true" /> : <EyeOff className="h-4 w-4" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-6">
        {groupHomeCards(visibleWidgets, (widgetId) => WIDGET_WIDTHS[widgetId]).map((row) => {
          if (row.kind === "full") return renderWidgetBox(row.card)
          // Only wide cards, or only narrow ones: no second column to pack beside.
          if (row.narrow.length === 0) return row.wide.map((widgetId) => renderWidgetBox(widgetId))
          if (row.wide.length === 0) {
            return (
              <div key={row.narrow[0]} className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3 lg:items-start">
                {row.narrow.map((widgetId) => renderWidgetBox(widgetId))}
              </div>
            )
          }
          // Two columns from laptop width up, each with its own cards one under the other. On a
          // phone the two columns dissolve ("contents") and the cards follow the person's own order.
          return (
            <div key={row.order[0]} className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3 lg:items-start">
              <div className="contents lg:col-span-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
                {row.wide.map((widgetId) => renderWidgetBox(widgetId, row.order.indexOf(widgetId)))}
              </div>
              <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
                {row.narrow.map((widgetId) => renderWidgetBox(widgetId, row.order.indexOf(widgetId)))}
              </div>
            </div>
          )
        })}
      </div>
    </PageShell>
  )
}
