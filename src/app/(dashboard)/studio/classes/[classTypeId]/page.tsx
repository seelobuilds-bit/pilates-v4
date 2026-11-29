"use client"

import { useState, useEffect, use } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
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
import { NOT_AN_EVENT, classEventSettingsFromConfig, serializeClassEventSettings, type ClassEventSettings } from "@/lib/class-event-settings"
import { inferLocationCurrency } from "@/lib/location-currency"
import { 
  ArrowLeft, 
  Clock, 
  Users, 
  Loader2, 
  MapPin, 
  GraduationCap, 
  Check, 
  Save,
  BarChart3,
  Calendar,
  TrendingUp,
  Star,
  Settings,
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
  const [stats, setStats] = useState<ClassTypeStats | null>(null)
  const [currency, setCurrency] = useState("usd")
  const [studioBookingFlow, setStudioBookingFlow] = useState<StudioBookingFlowConfig>(
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
  )
  const [useBookingFlowOverride, setUseBookingFlowOverride] = useState(false)
  const [bookingFlowOverride, setBookingFlowOverride] = useState<ClassBookingFlowOverride | null>(null)
  const [eventSettings, setEventSettings] = useState<ClassEventSettings>(NOT_AN_EVENT)
  const [accessRules, setAccessRules] = useState<ClassAccessRules>(NO_CLASS_ACCESS_RULES)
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
        setSelectedLocations(data.locationIds || [])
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
            setSelectedLocations(prev => prev.length === 0 ? locationsWithCurrency.filter((l: Location) => l.isActive).map((l: Location) => l.id) : prev)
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
    setSelectedLocations(prev => 
      prev.includes(locationId)
        ? prev.filter(id => id !== locationId)
        : [...prev, locationId]
    )
  }

  const selectAllLocations = () => {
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
          locationIds: selectedLocations.length === locations.filter(l => l.isActive).length ? [] : selectedLocations,
          bookingFlowConfig: buildClassBookingFlowConfigForSave({
            override: useBookingFlowOverride ? { ...bookingFlowOverride } : null,
            event: serializeClassEventSettings(eventSettings),
            access: accessRules,
          }),
        })
      })

      if (res.ok) {
        router.push("/studio/classes")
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
        router.push("/studio/classes")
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

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <Link href="/studio/classes" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 mb-4">
          <ArrowLeft className="h-4 w-4" />
          Back to Classes
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{classType.name}</h1>
            <p className="text-gray-500 mt-1">
              {formData.duration} min • {formatCurrency(Number(formData.price || 0), currency)} • {formData.capacity} spots
            </p>
          </div>
          <Badge variant={formData.isActive ? "success" : "secondary"} className="text-sm">
            {formData.isActive ? "Active" : "Inactive"}
          </Badge>
        </div>
      </div>

      {/* Stats Row */}
      {stats && hasClassReportData && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                  <Calendar className="h-5 w-5 text-violet-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{safeStats.totalBookings.toLocaleString()}</p>
                  <p className="text-sm text-gray-500">Total Bookings</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-100 flex items-center justify-center">
                  <span className="text-sm font-bold text-emerald-700">{currencySymbol}</span>
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{formatCurrency(safeStats.totalRevenue, currency)}</p>
                  <p className="text-sm text-gray-500">Revenue</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                  <Users className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{safeStats.avgAttendance}</p>
                  <p className="text-sm text-gray-500">Avg. Attendance</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                  <Star className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-gray-900">{typeof safeStats.avgRating === "number" && safeStats.avgRating > 0 ? safeStats.avgRating.toFixed(1) : "N/A"}</p>
                  <p className="text-sm text-gray-500">Avg. Rating</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tabs */}
      <Tabs defaultValue="settings" className="space-y-6">
        <TabsList className="h-auto w-fit max-w-full justify-start gap-1 rounded-xl border border-violet-100 bg-violet-50/60 p-1">
          <TabsTrigger value="settings" className="rounded-lg px-4 py-2 data-[state=active]:bg-white data-[state=active]:text-violet-700 data-[state=active]:shadow-sm">
            <Settings className="h-4 w-4 mr-2" />
            Settings
          </TabsTrigger>
          <TabsTrigger value="reports" className="rounded-lg px-4 py-2 data-[state=active]:bg-white data-[state=active]:text-violet-700 data-[state=active]:shadow-sm">
            <BarChart3 className="h-4 w-4 mr-2" />
            Reports
          </TabsTrigger>
        </TabsList>

        {/* Settings Tab */}
        <TabsContent value="settings" className="space-y-6">
          <div className="max-w-3xl space-y-6">
            {/* Basic Info */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Basic Information</h2>
                
                <form onSubmit={handleSubmit} className="space-y-6">
                  {/* Name */}
                  <div className="space-y-2">
                    <Label htmlFor="name">Class Name</Label>
                    <Input
                      id="name"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      placeholder="e.g., Mat Pilates, Reformer Class"
                      required
                    />
                  </div>

                  {/* Description */}
                  <div className="space-y-2">
                    <Label htmlFor="description">Description</Label>
                    <Textarea
                      id="description"
                      value={formData.description}
                      onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                      placeholder="Describe what this class involves..."
                      rows={3}
                    />
                  </div>

                  {/* Duration, Capacity, Price */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="duration">Duration (min)</Label>
                      <div className="relative">
                        <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                          id="duration"
                          type="number"
                          value={formData.duration}
                          onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                          className="pl-10"
                          min="15"
                          required
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="capacity">Capacity</Label>
                      <div className="relative">
                        <Users className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                          id="capacity"
                          type="number"
                          value={formData.capacity}
                          onChange={(e) => setFormData({ ...formData, capacity: e.target.value })}
                          className="pl-10"
                          min="1"
                          required
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="price">Price ({currencySymbol})</Label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-400">
                          {currencySymbol}
                        </span>
                        <Input
                          id="price"
                          type="number"
                          step="0.01"
                          value={formData.price}
                          onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                          className="pl-10"
                          min="0"
                          required
                        />
                      </div>
                    </div>
                  </div>

                  <ClassEventSettingsFields value={eventSettings} onChange={setEventSettings} prices={eventPrices} />

                  {/* Active Status */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">Active</p>
                      <p className="text-sm text-gray-500">Allow this class type to appear when creating new schedule entries</p>
                    </div>
                    <Switch
                      checked={formData.isActive}
                      onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
                    />
                  </div>
                  {lifecycleCounts ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                      <p className="font-medium">Lifecycle impact</p>
                      <p className="mt-1">
                        {lifecycleCounts.totalSessions === 0
                          ? "This class type has no sessions and can be permanently deleted."
                          : `${lifecycleCounts.totalSessions} session${lifecycleCounts.totalSessions === 1 ? "" : "s"} use this class type, including ${lifecycleCounts.upcomingSessions} upcoming and ${lifecycleCounts.activeBookings} active booking${lifecycleCounts.activeBookings === 1 ? "" : "s"}. Delete will archive it instead of removing existing sessions.`}
                      </p>
                    </div>
                  ) : null}
                </form>
              </CardContent>
            </Card>

            {/* Location Assignment */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-5 w-5 text-violet-500" />
                    <h2 className="text-lg font-semibold text-gray-900">Available Locations</h2>
                  </div>
                  {activeLocations.length > 0 && (
                    <Button variant="outline" size="sm" onClick={selectAllLocations} className="w-full sm:w-auto">
                      Select All
                    </Button>
                  )}
                </div>
                <p className="text-sm text-gray-500 mb-4">
                  Choose which locations offer this class. Customers booking will only see this class for selected locations.
                </p>

                {activeLocations.length === 0 ? (
                  <div className="text-center py-8 bg-gray-50 rounded-lg">
                    <MapPin className="h-10 w-10 text-gray-300 mx-auto mb-3" />
                    <p className="text-gray-500 mb-2">No locations found</p>
                    <Link href="/studio/locations/new">
                      <Button variant="outline" size="sm">Add a Location</Button>
                    </Link>
                  </div>
                ) : (
                  <>
                    {allLocationsSelected && (
                      <div className="mb-4 p-3 bg-violet-50 rounded-lg">
                        <p className="text-sm text-violet-700">
                          <strong>All locations selected</strong> - This class will be available at all your locations
                        </p>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {activeLocations.map((location) => (
                        <button
                          key={location.id}
                          type="button"
                          onClick={() => toggleLocation(location.id)}
                          className={`p-4 border-2 rounded-xl text-left transition-all ${
                            selectedLocations.includes(location.id)
                              ? "border-violet-500 bg-violet-50"
                              : "border-gray-200 hover:border-gray-300"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                                selectedLocations.includes(location.id) ? "bg-violet-500" : "bg-gray-100"
                              }`}>
                                <MapPin className={`h-4 w-4 ${
                                  selectedLocations.includes(location.id) ? "text-white" : "text-gray-400"
                                }`} />
                              </div>
                              <span className="font-medium text-gray-900">{location.name}</span>
                            </div>
                            {selectedLocations.includes(location.id) && (
                              <Check className="h-5 w-5 text-violet-600" />
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <section data-slot="who-can-book">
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
                </section>
              </CardContent>
            </Card>

            {/* Actions */}
            <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="outline"
                className="w-full border-red-200 text-red-600 hover:bg-red-50 sm:w-auto"
                onClick={handleDelete}
                disabled={saving || deleting}
              >
                {deleting ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4 mr-2" />
                )}
                {lifecycleCounts && lifecycleCounts.totalSessions > 0 ? "Archive Class Type" : "Delete Class Type"}
              </Button>
              <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
              <Link href="/studio/classes">
                <Button type="button" variant="outline" className="w-full sm:w-auto">Cancel</Button>
              </Link>
              <Button 
                onClick={() => handleSubmit()}
                className="w-full sm:w-auto bg-violet-600 hover:bg-violet-700"
                disabled={saving}
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Save className="h-4 w-4 mr-2" />
                )}
                {saving ? "Saving..." : "Save Changes"}
              </Button>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* Reports Tab */}
        <TabsContent value="reports" className="space-y-6">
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
        </TabsContent>
      </Tabs>
    </div>
  )
}
