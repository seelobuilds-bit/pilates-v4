"use client"

import { useState, useEffect, use } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ClassBookingFlowOverrideEditor } from "@/components/studio/class-booking-flow-override-editor"
import { formatCurrency, getCurrencySymbol } from "@/lib/utils"
import {
  type ClassBookingFlowOverride,
  type StudioBookingFlowConfig,
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  classBookingFlowOverrideHasPricing,
  parseClassBookingFlowOverride,
  parseStudioBookingFlowConfig,
  resolveEventPricesByLocation,
} from "@/lib/booking-flow-config"
import { ClassEventSettingsFields } from "@/components/studio/class-event-settings-fields"
import { ClassWhoCanBookPanel } from "@/components/studio/class-who-can-book-panel"
import { NO_CLASS_ACCESS_RULES, classAccessRulesFromConfig, type ClassAccessRules } from "@/lib/class-access-rules"
import { buildClassBookingFlowConfigForSave } from "@/lib/class-who-can-book"
import { ClassTypeBasicsFields } from "@/components/studio/class-type-basics-fields"
import { BookingPhotoField } from "@/components/studio/booking-photo-field"
import { NOT_AN_EVENT, classEventSettingsFromConfig, serializeClassEventSettings, type ClassEventSettings } from "@/lib/class-event-settings"
import { inferLocationCurrency } from "@/lib/location-currency"
import { classTypeAvailableLocationIds } from "@/lib/class-type-locations"
import { FormColumns, FormSection, FormShell } from "@/components/ui/form-shell"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { ClassTypeLocationPicker } from "@/components/studio/class-type-location-picker"
import { 
  ChevronLeft,
  Clock, 
  Users, 
  Loader2, 
  MapPin, 
  GraduationCap, 
  Save,
  BarChart3,
  Calendar,
  TrendingUp,
  Star,
  Settings,
  Sparkles,
  Trash2
} from "lucide-react"

interface ClassType {
  id: string
  name: string
  description: string | null
  duration: number
  capacity: number
  price: number
  isActive: boolean
  bookingFlowConfig?: unknown
  imageUrl?: string | null
  lifecycleCounts?: ClassTypeLifecycleCounts
}

interface ClassTypeLifecycleCounts {
  totalSessions: number
  upcomingSessions: number
  activeBookings: number
}

interface Location {
  id: string
  name: string
  isActive: boolean
  city?: string | null
  state?: string | null
  zipCode?: string | null
  timezone?: string | null
  currency?: string | null
}

interface ClassTypeStats {
  totalBookings: number
  totalRevenue: number
  avgAttendance: number
  avgRating: number | null
  topTeachers: { name: string; classes: number; rating: number | null }[]
  topLocations: { name: string; bookings: number }[]
  monthlyBookings: { month: string; count: number }[]
  popularTimes: { time: string; count: number }[]
  recentClasses: { date: string; teacher: string; location: string; attendance: number; capacity: number }[]
}

const DEFAULT_REPORT_PERIOD = "30"
const CUSTOM_PERIOD_VALUE = "custom"

const emptyClassTypeStats: ClassTypeStats = {
  totalBookings: 0,
  totalRevenue: 0,
  avgAttendance: 0,
  avgRating: null,
  topTeachers: [],
  topLocations: [],
  monthlyBookings: [],
  popularTimes: [],
  recentClasses: []
}

export default function EditClassTypePage({
  params,
}: {
  params: Promise<{ classTypeId: string }>
}) {
  const resolvedParams = use(params)
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [classType, setClassType] = useState<ClassType | null>(null)
  const [locations, setLocations] = useState<Location[]>([])
  const [selectedLocations, setSelectedLocations] = useState<string[]>([])
  // Only a change the owner makes here is saved; otherwise the stored choice stays as it is.
  const [locationsTouched, setLocationsTouched] = useState(false)
  const [stats, setStats] = useState<ClassTypeStats | null>(null)
  const [currency, setCurrency] = useState("usd")
  const [studioBookingFlow, setStudioBookingFlow] = useState<StudioBookingFlowConfig>(
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
  )
  const [useBookingFlowOverride, setUseBookingFlowOverride] = useState(false)
  const [bookingFlowOverride, setBookingFlowOverride] = useState<ClassBookingFlowOverride | null>(null)
  const [eventSettings, setEventSettings] = useState<ClassEventSettings>(NOT_AN_EVENT)
  const [accessRules, setAccessRules] = useState<ClassAccessRules>(NO_CLASS_ACCESS_RULES)
  const [tab, setTab] = useState<"settings" | "reports">("settings")
  const [reportPeriod, setReportPeriod] = useState(DEFAULT_REPORT_PERIOD)
  const [customStartDate, setCustomStartDate] = useState("")
  const [customEndDate, setCustomEndDate] = useState("")
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    duration: "",
    capacity: "",
    price: "",
    isActive: true
  })
  const currencySymbol = getCurrencySymbol(currency)
  const lifecycleCounts = classType?.lifecycleCounts

  useEffect(() => {
    async function fetchData() {
      try {
        const params = new URLSearchParams()
        if (reportPeriod === "today") {
          const today = new Date().toISOString().slice(0, 10)
          params.set("startDate", today)
          params.set("endDate", today)
        } else if (reportPeriod === CUSTOM_PERIOD_VALUE && customStartDate && customEndDate) {
          params.set("startDate", customStartDate)
          params.set("endDate", customEndDate)
        } else {
          params.set("days", reportPeriod === CUSTOM_PERIOD_VALUE ? DEFAULT_REPORT_PERIOD : reportPeriod)
        }

        const [classTypeRes, locationsRes, settingsRes, paymentRoutesRes] = await Promise.all([
          fetch(`/api/studio/class-types/${resolvedParams.classTypeId}?${params.toString()}`),
          fetch("/api/studio/locations"),
          fetch("/api/studio/settings"),
          fetch("/api/studio/payment-providers/routes"),
        ])
        
        if (!classTypeRes.ok) {
          setError("We couldn't load this class right now.")
          return
        }

        const data = await classTypeRes.json()
        setClassType(data)
        setFormData({
          name: data.name,
          description: data.description || "",
          duration: data.duration.toString(),
          capacity: data.capacity.toString(),
          price: data.price.toString(),
          isActive: data.isActive
        })
        // The saved choice; nothing saved means every location (filled in once locations load).
        setSelectedLocations(classTypeAvailableLocationIds(data.bookingFlowConfig) || [])
        setLocationsTouched(false)
        setStats(data.stats || emptyClassTypeStats)
        const classCurrency = typeof data.currency === "string" ? data.currency.toLowerCase() : "usd"
        setCurrency(classCurrency)
        const parsedClassBookingFlow = parseClassBookingFlowOverride(data.bookingFlowConfig)
        setUseBookingFlowOverride(classBookingFlowOverrideHasPricing(parsedClassBookingFlow))
        setBookingFlowOverride(parsedClassBookingFlow)
        setEventSettings(classEventSettingsFromConfig(data.bookingFlowConfig))
        setAccessRules(classAccessRulesFromConfig(data.bookingFlowConfig))
        
        const paymentRoutesData = paymentRoutesRes.ok ? await paymentRoutesRes.json() : null
        const currencyByLocationId = new Map<string, string>()
        if (Array.isArray(paymentRoutesData?.routes)) {
          for (const route of paymentRoutesData.routes) {
            if (!route?.locationId || !route?.currency || route.purpose !== "ON_SESSION" || route.status !== "ACTIVE") continue
            currencyByLocationId.set(String(route.locationId), String(route.currency).toLowerCase())
          }
        }

        if (locationsRes.ok) {
          const locData = await locationsRes.json()
          const locationsWithCurrency = locData.map((location: Location) => ({
            ...location,
            currency: currencyByLocationId.get(location.id) || inferLocationCurrency(location, classCurrency),
          }))
          setLocations(locationsWithCurrency)
          // If no locations selected yet and we have locations, select all by default
          if (locationsWithCurrency.length > 0) {
            setSelectedLocations(prev => {
              const active = locationsWithCurrency.filter((l: Location) => l.isActive).map((l: Location) => l.id)
              const stillActive = prev.filter((id) => active.includes(id))
              return stillActive.length === 0 ? active : stillActive
            })
          }
        }
        
        if (settingsRes.ok) {
          const settingsData = await settingsRes.json()
          setStudioBookingFlow(
            parseStudioBookingFlowConfig(
              settingsData?.appConfig?.bookingFlowConfig ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
            )
          )
        }

      } catch (error) {
        console.error("Error fetching data:", error)
        setError("We couldn't load this class right now.")
      } finally {
        setLoading(false)
      }
    }
    fetchData()
  }, [resolvedParams.classTypeId, reportPeriod, customStartDate, customEndDate])

  const toggleLocation = (locationId: string) => {
    // At least one location stays picked.
    if (selectedLocations.length === 1 && selectedLocations[0] === locationId) return
    setLocationsTouched(true)
    setSelectedLocations(prev => 
      prev.includes(locationId)
        ? prev.filter(id => id !== locationId)
        : [...prev, locationId]
    )
  }

  const selectAllLocations = () => {
    setLocationsTouched(true)
    setSelectedLocations(locations.filter(l => l.isActive).map(l => l.id))
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    setSaving(true)

    try {
      const res = await fetch(`/api/studio/class-types/${resolvedParams.classTypeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formData.name,
          description: formData.description,
          duration: parseInt(formData.duration),
          capacity: parseInt(formData.capacity),
          price: parseFloat(formData.price),
          isActive: formData.isActive,
          // Sent only when the owner changed the picker; [] = every location.
          ...(locationsTouched
            ? { availableLocationIds: selectedLocations.length === locations.filter(l => l.isActive).length ? [] : selectedLocations }
            : {}),
          bookingFlowConfig: buildClassBookingFlowConfigForSave({
            override: useBookingFlowOverride ? { ...bookingFlowOverride } : null,
            event: serializeClassEventSettings(eventSettings),
            access: accessRules,
          }),
        })
      })

      if (res.ok) {
        router.push(eventSettings.isEvent ? "/studio/classes?view=events" : "/studio/classes")
      } else {
        const data = await res.json()
        alert(data.error || "Failed to update class type")
      }
    } catch (error) {
      console.error("Error:", error)
      alert("Failed to update class type")
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    const totalSessions = lifecycleCounts?.totalSessions || 0
    const upcomingSessions = lifecycleCounts?.upcomingSessions || 0
    const actionLabel = totalSessions > 0 ? "archive" : "delete"
    const warning =
      totalSessions > 0
        ? `This class type has ${totalSessions} session${totalSessions === 1 ? "" : "s"} (${upcomingSessions} upcoming). It will be archived and hidden from new scheduling, but existing sessions stay bookable.`
        : "This unused class type will be permanently deleted."

    if (!window.confirm(`${warning}\n\nDo you want to ${actionLabel} it?`)) return

    setDeleting(true)
    try {
      const res = await fetch(`/api/studio/class-types/${resolvedParams.classTypeId}`, {
        method: "DELETE",
      })
      const data = await res.json()

      if (!res.ok) {
        alert(data.error || "Failed to delete class type")
        return
      }

      if (data.action === "deleted") {
        router.push(eventSettings.isEvent ? "/studio/classes?view=events" : "/studio/classes")
        return
      }

      setFormData((current) => ({ ...current, isActive: false }))
      setClassType((current) =>
        current
          ? {
              ...current,
              isActive: false,
              lifecycleCounts: data.lifecycleCounts || current.lifecycleCounts,
            }
          : current
      )
      alert(data.message || "Class type archived.")
    } catch (error) {
      console.error("Error:", error)
      alert("Failed to delete class type")
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-8 bg-gray-50/50 min-h-screen">
        <div className="max-w-md mx-auto mt-12 text-center">
          <p className="text-gray-900 font-semibold mb-2">Unable to load class</p>
          <p className="text-gray-500 mb-4">{error}</p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <Button variant="outline" onClick={() => window.location.reload()}>Try again</Button>
            <Link href="/studio/classes">
              <Button variant="outline">Back to Classes</Button>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (!classType) {
    return (
      <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-gray-900">Class type not found</h1>
          <Link href="/studio/classes" className="text-violet-600 hover:text-violet-700 mt-4 inline-block">
            Back to Classes
          </Link>
        </div>
      </div>
    )
  }

  const activeLocations = locations.filter(l => l.isActive)
  const allLocationsSelected = selectedLocations.length === 0 || selectedLocations.length === activeLocations.length
  // The event price customers pay at each location this class runs at (as the unsaved form stands).
  const eventPrices = eventSettings.isEvent
    ? resolveEventPricesByLocation({
        basePrice: Number(formData.price || 0),
        studioConfig: studioBookingFlow,
        classOverride: useBookingFlowOverride ? bookingFlowOverride : null,
        locations: allLocationsSelected ? activeLocations : activeLocations.filter((location) => selectedLocations.includes(location.id)),
      }).map((entry) => ({ locationName: entry.locationName, price: entry.price, currency: entry.currency || currency }))
    : []
  const safeStats = stats || emptyClassTypeStats
  const hasClassReportData =
    safeStats.totalBookings > 0 ||
    safeStats.totalRevenue > 0 ||
    safeStats.topTeachers.length > 0 ||
    safeStats.monthlyBookings.some((month) => month.count > 0)

  const backHref = eventSettings.isEvent ? "/studio/classes?view=events" : "/studio/classes"

  const pageSwitch = (
    <SegmentedControl
      label="Settings or reports"
      value={tab}
      onChange={setTab}
      options={[
        { value: "settings", label: "Settings", icon: <Settings className="h-4 w-4" /> },
        { value: "reports", label: "Reports", icon: <BarChart3 className="h-4 w-4" /> },
      ]}
      fullWidth
      className="sm:inline-flex sm:w-auto"
    />
  )
  const pageTitle = (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {classType.name}
      {eventSettings.isEvent ? (
        <Badge variant="outline" className="border-studio-line bg-studio-tint text-studio-deep">
          <Sparkles className="mr-1 h-3 w-3" />
          Event or pop-up
        </Badge>
      ) : null}
      <Badge variant={formData.isActive ? "success" : "secondary"} className="text-sm">
        {formData.isActive ? "Active" : "Archived"}
      </Badge>
    </span>
  )
  const pageFacts = `${formData.duration} min · ${formatCurrency(Number(formData.price || 0), currency)}${eventSettings.isEvent ? " a place" : ""} · ${formData.capacity} places`

  if (tab === "reports") {
    return (
      <div className="min-h-full bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:px-8 lg:py-8">
        <div className="mx-auto w-full max-w-6xl">
          <Link href={backHref} className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-gray-500 hover:text-gray-900">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Classes
          </Link>
          <h1 className="text-2xl font-bold text-gray-900">{pageTitle}</h1>
          <p className="mt-1 text-gray-500">{pageFacts}</p>
          <div className="mt-6 space-y-6">
            {pageSwitch}
          {/* The class's numbers for the chosen period */}
      {stats && hasClassReportData && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-gray-200 bg-gray-200 lg:grid-cols-4">
            {[
              { label: "Total bookings", value: safeStats.totalBookings.toLocaleString(), icon: <Calendar className="h-4 w-4 text-violet-600" /> },
              { label: "Revenue", value: formatCurrency(safeStats.totalRevenue, currency), icon: <span className="text-xs font-bold text-emerald-700">{currencySymbol}</span> },
              { label: "Avg. attendance", value: String(safeStats.avgAttendance), icon: <Users className="h-4 w-4 text-blue-600" /> },
              {
                label: "Avg. rating",
                value: typeof safeStats.avgRating === "number" && safeStats.avgRating > 0 ? safeStats.avgRating.toFixed(1) : "N/A",
                icon: <Star className="h-4 w-4 text-amber-600" />,
              },
            ].map((stat) => (
              <div key={stat.label} className="flex items-center gap-3 bg-white px-4 py-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-50">{stat.icon}</span>
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold leading-tight text-gray-900">{stat.value}</p>
                  <p className="text-xs text-gray-500">{stat.label}</p>
                </div>
              </div>
            ))}
        </div>
      )}


            <Card className="border-0 shadow-sm">
              <CardContent className="p-4 space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="space-y-2 md:col-span-1">
                    <Label>Report period</Label>
                    <Select value={reportPeriod} onValueChange={setReportPeriod}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select period" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="today">Today</SelectItem>
                        <SelectItem value="7">Last 7 days</SelectItem>
                        <SelectItem value="30">Last 30 days</SelectItem>
                        <SelectItem value="90">Last 90 days</SelectItem>
                        <SelectItem value={CUSTOM_PERIOD_VALUE}>Custom range</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {reportPeriod === CUSTOM_PERIOD_VALUE && (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="class-custom-start">Start date</Label>
                        <Input id="class-custom-start" type="date" value={customStartDate} onChange={(event) => setCustomStartDate(event.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="class-custom-end">End date</Label>
                        <Input id="class-custom-end" type="date" value={customEndDate} onChange={(event) => setCustomEndDate(event.target.value)} />
                      </div>
                    </>
                  )}
                </div>
                {reportPeriod === CUSTOM_PERIOD_VALUE && (!customStartDate || !customEndDate) && (
                  <p className="text-sm text-gray-500">Choose both start and end dates to load custom report data.</p>
                )}
              </CardContent>
            </Card>
            {stats && hasClassReportData && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Top Teachers for this Class */}
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <GraduationCap className="h-5 w-5 text-gray-400" />
                      <h3 className="font-semibold text-gray-900">Top Teachers</h3>
                    </div>
                    <div className="space-y-3">
                      {safeStats.topTeachers.map((teacher, i) => (
                        <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-sm font-medium">
                              {teacher.name.split(' ').map(n => n[0]).join('')}
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-gray-900 truncate">{teacher.name}</p>
                              <p className="text-sm text-gray-500">{teacher.classes} classes</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Star className="h-4 w-4 text-amber-400 fill-amber-400" />
                            <span className="font-medium text-gray-900">{typeof teacher.rating === "number" && teacher.rating > 0 ? teacher.rating.toFixed(1) : "N/A"}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Location Performance */}
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <MapPin className="h-5 w-5 text-gray-400" />
                      <h3 className="font-semibold text-gray-900">Bookings by Location</h3>
                    </div>
                    <div className="space-y-3">
                      {safeStats.topLocations.map((loc, i) => {
                        const total = safeStats.topLocations.reduce((a, l) => a + l.bookings, 0)
                        const pct = Math.round((loc.bookings / total) * 100)
                        return (
                          <div key={i}>
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-sm font-medium text-gray-700">{loc.name}</span>
                              <span className="text-sm text-gray-500">{loc.bookings} ({pct}%)</span>
                            </div>
                            <div className="w-full bg-gray-100 rounded-full h-2">
                              <div 
                                className="bg-violet-500 h-2 rounded-full" 
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>

                {/* Popular Times */}
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <Clock className="h-5 w-5 text-gray-400" />
                      <h3 className="font-semibold text-gray-900">Popular Times</h3>
                    </div>
                    <div className="space-y-3">
                      {safeStats.popularTimes.map((slot, i) => (
                        <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-sm font-medium">
                              {i + 1}
                            </span>
                            <span className="font-medium text-gray-900">{slot.time}</span>
                          </div>
                          <span className="text-gray-500">{slot.count} bookings</span>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Recent Classes */}
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <Calendar className="h-5 w-5 text-gray-400" />
                      <h3 className="font-semibold text-gray-900">Recent Classes</h3>
                    </div>
                    <div className="space-y-3">
                      {safeStats.recentClasses.map((cls, i) => (
                        <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 bg-gray-50 rounded-lg">
                          <div>
                            <p className="font-medium text-gray-900">{cls.date}</p>
                            <p className="text-sm text-gray-500">{cls.teacher} • {cls.location}</p>
                          </div>
                          <div className="text-left sm:text-right">
                            <span className={`text-sm font-medium ${
                              cls.attendance >= cls.capacity ? "text-emerald-600" : "text-gray-900"
                            }`}>
                              {cls.attendance}/{cls.capacity}
                            </span>
                            <p className="text-xs text-gray-500">attended</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Monthly Bookings Chart */}
                <Card className="border-0 shadow-sm lg:col-span-2">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <TrendingUp className="h-5 w-5 text-gray-400" />
                      <h3 className="font-semibold text-gray-900">Booking Trends</h3>
                    </div>
                    <div className="flex items-end justify-between h-40 gap-2 sm:gap-4">
                      {safeStats.monthlyBookings.map((month, i) => {
                        const maxCount = Math.max(...safeStats.monthlyBookings.map(m => m.count))
                        const height = (month.count / maxCount) * 100
                        return (
                          <div key={i} className="flex-1 flex flex-col items-center gap-2">
                            <span className="text-sm font-medium text-gray-900">{month.count}</span>
                            <div 
                              className="w-full bg-violet-500 rounded-t"
                              style={{ height: `${height}%` }}
                            />
                            <span className="text-xs text-gray-500">{month.month}</span>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
            {(!stats || !hasClassReportData) && (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-10 text-center">
                  <BarChart3 className="h-10 w-10 text-gray-300 mx-auto mb-3" />
                  <h3 className="text-lg font-semibold text-gray-900 mb-1">No data in selected period</h3>
                  <p className="text-gray-500">
                    Try changing your date range or check back once more activity is recorded.
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <FormShell
      onSubmit={handleSubmit}
      title={pageTitle}
      description={pageFacts}
      back={{ href: backHref, label: "Classes" }}
      footer={
        <>
          <div className="mr-auto">
            <Button
              type="button"
              variant="outline"
              className="border-red-200 text-red-600 hover:bg-red-50"
              onClick={handleDelete}
              disabled={saving || deleting}
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 sm:mr-2 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4 sm:mr-2" />
              )}
              <span className="hidden sm:inline">{lifecycleCounts && lifecycleCounts.totalSessions > 0 ? "Archive" : "Delete"}</span>
              <span className="sr-only sm:hidden">{lifecycleCounts && lifecycleCounts.totalSessions > 0 ? "Archive" : "Delete"}</span>
            </Button>
          </div>
          <Button variant="outline" asChild>
            <Link href={backHref}>Cancel</Link>
          </Button>
          <Button type="submit" className="bg-violet-600 hover:bg-violet-700" disabled={saving}>
            {saving ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Save className="h-4 w-4 mr-2" />
            )}
            {saving ? "Saving..." : "Save changes"}
          </Button>
        </>
      }
    >
      {pageSwitch}
      <FormColumns>
        <div className="min-w-0 space-y-6">
                  {/* Details: name, description, length, places, price, event */}
                  <FormSection
                    title="Details"
                    description={eventSettings.isEvent ? "What customers see when they book it." : "What customers see on your booking page."}
                  >
                    <div className="space-y-5">
                      <ClassTypeBasicsFields
                        value={formData}
                        onChange={(next) => setFormData({ ...formData, ...next })}
                        currencySymbol={currencySymbol}
                        eventSettings={eventSettings}
                        onEventSettingsChange={setEventSettings}
                      />

                      <ClassEventSettingsFields value={eventSettings} onChange={setEventSettings} prices={eventPrices} />

                      {classType ? <BookingPhotoField kind="classType" id={classType.id} initialUrl={classType.imageUrl} /> : null}
                    </div>
                  </FormSection>

                {/* Active Status */}
                <FormSection title="Status">
                  <div className="flex items-center justify-between gap-4 rounded-lg bg-gray-50 px-4 py-3">
                    <label htmlFor="class-type-active" className="min-w-0 cursor-pointer text-sm">
                      <span className="block font-medium text-gray-900">{formData.isActive ? "Active" : "Archived"}</span>
                      <span className="block text-xs text-gray-500">
                        {formData.isActive ? "Shown when you add classes to the schedule." : "Hidden when you schedule. Dates already on the schedule stay bookable."}
                      </span>
                    </label>
                    <Switch
                      id="class-type-active"
                      checked={formData.isActive}
                      onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
                      aria-label="Active"
                    />
                  </div>
                  {lifecycleCounts ? (
                    <p className="text-sm text-gray-500">
                      {lifecycleCounts.totalSessions === 0
                        ? "Nothing is scheduled with this yet, so deleting it removes it for good."
                        : `${lifecycleCounts.totalSessions} date${lifecycleCounts.totalSessions === 1 ? "" : "s"} use this (${lifecycleCounts.upcomingSessions} upcoming, ${lifecycleCounts.activeBookings} active booking${lifecycleCounts.activeBookings === 1 ? "" : "s"}). Archiving keeps them; it only hides this when you schedule.`}
                    </p>
                  ) : null}
                </FormSection>
        </div>
        <div className="min-w-0 space-y-6">
                {/* Location Assignment */}
                <FormSection
                  title="Available locations"
                  description="Customers who pick a location on your booking page only see this class there. Classes already on the schedule stay as they are."
                >
                  {activeLocations.length > 0 && !allLocationsSelected ? (
                    <Button type="button" variant="outline" size="sm" onClick={selectAllLocations}>
                      Select all
                    </Button>
                  ) : null}
                  {activeLocations.length === 0 ? (
                    <div className="rounded-xl bg-gray-50 py-6 text-center">
                      <p className="mb-2 text-sm text-gray-500">No locations found</p>
                      <Link href="/studio/locations/new">
                        <Button variant="outline" size="sm">Add a Location</Button>
                      </Link>
                    </div>
                  ) : (
                    <ClassTypeLocationPicker
                      locations={activeLocations}
                      selected={selectedLocations}
                      allSelected={allLocationsSelected}
                      onToggle={toggleLocation}
                    />
                  )}
                </FormSection>

                {/* "Who can book and how" (offers' panel); the class's own prices sit under its "More options". */}
                <section data-slot="who-can-book" aria-label="Who can book and how">
                  <Card className="rounded-lg border border-[#d7d2ca] shadow-sm">
                    <CardContent className="p-5 sm:p-6">
                      <ClassWhoCanBookPanel
                        access={accessRules}
                        onAccessChange={setAccessRules}
                        event={eventSettings}
                        studioFlow={studioBookingFlow}
                        classTypeId={resolvedParams.classTypeId}
                        disabled={saving}
                        ownPricesOn={useBookingFlowOverride}
                      >
                        <ClassBookingFlowOverrideEditor
                          studioFlow={studioBookingFlow}
                          useOverride={useBookingFlowOverride}
                          value={bookingFlowOverride}
                          locations={activeLocations}
                          basePrice={Number(formData.price || 0)}
                          defaultCurrency={currency}
                          disabled={saving}
                          onUseOverrideChange={(enabled, nextValue) => {
                            setUseBookingFlowOverride(enabled)
                            setBookingFlowOverride(nextValue)
                          }}
                          onChange={setBookingFlowOverride}
                        />
                      </ClassWhoCanBookPanel>
                    </CardContent>
                  </Card>
                </section>
        </div>
      </FormColumns>

    </FormShell>
  )
}
