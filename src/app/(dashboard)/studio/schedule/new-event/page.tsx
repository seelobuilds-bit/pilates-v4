"use client"

// Schedule > "Add pop-up / event": make a one-off event and put it on the schedule in one step.
// Saving does exactly what the two usual steps do, through the same routes and checks:
//   1. Classes > Add class type, ticked "This is an event" (POST /api/studio/class-types), then
//   2. Schedule > Add class for that event (POST /api/studio/schedule: teacher, room and time-off clashes).
// "Use an existing event" skips step 1, so a pop-up that runs again is quick to repeat.

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ArrowLeft, CalendarDays, CheckCircle2, Clock, ExternalLink, Loader2, MapPin, Repeat, Sparkles, User, Users } from "lucide-react"
import { classEventSettingsFromConfig, type ClassEventSettings } from "@/lib/class-event-settings"
import { inferLocationCurrency } from "@/lib/location-currency"
import { parseDateKey } from "@/lib/schedule-view-memory"
import { formatDateInTimeZone, formatTimeRangeInTimeZone, zonedDateTimeToUtc } from "@/lib/timezone"
import { useScheduleReturnHref } from "@/lib/use-schedule-return-href"
import { formatCurrency, getCurrencySymbol } from "@/lib/utils"
import { CopyEventLinkButtons } from "@/components/schedule/copy-event-link"
import { ScheduleSegmented } from "@/components/schedule/schedule-toolbar"

interface ClassTypeOption {
  id: string
  name: string
  description?: string | null
  duration: number
  capacity: number
  price: number
  bookingFlowConfig?: unknown
}

interface Teacher {
  id: string
  user: { firstName: string; lastName: string }
}

interface LocationOption {
  id: string
  name: string
  isActive?: boolean
  city?: string | null
  state?: string | null
  zipCode?: string | null
  timezone?: string | null
}

type Mode = "new" | "existing"

type Scheduled = {
  classSessionId: string
  classTypeId: string
  name: string
  whenLabel: string
  locationName: string
  bookingLinkPath: string | null
  isEvent: boolean
}

const EVENT_TICKS: Array<{ key: "showOnBookingPage" | "creditsCanPay"; label: string; help: string }> = [
  {
    key: "showOnBookingPage",
    label: "Also show on your booking page",
    help: "Off: it only appears in your events box and through its own booking link. On: it's also listed on your normal booking page and in the app.",
  },
  {
    key: "creditsCanPay",
    label: "Class credits can pay for this event",
    help: "Off: customers pay the event price. On: a class credit from a pack or membership can pay for a place instead.",
  },
]

function errorFrom(data: unknown, fallback: string) {
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>
    if (typeof record.message === "string" && record.message) return record.message
    if (typeof record.error === "string" && record.error) return record.error
  }
  return fallback
}

export default function NewPopUpEventPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const scheduleHref = useScheduleReturnHref("/studio/schedule")
  const prefillDate = parseDateKey(searchParams.get("date")) ? searchParams.get("date") || "" : ""
  const prefillClassTypeId = searchParams.get("classTypeId") || ""

  const [loadingSetup, setLoadingSetup] = useState(true)
  const [classTypes, setClassTypes] = useState<ClassTypeOption[]>([])
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [studioTimeZone, setStudioTimeZone] = useState("Europe/Dublin")
  const [studioCurrency, setStudioCurrency] = useState("eur")
  const [studioSubdomain, setStudioSubdomain] = useState<string | null>(null)
  const [currencyByLocationId, setCurrencyByLocationId] = useState<Record<string, string>>({})

  const [mode, setMode] = useState<Mode>("new")
  const [existingId, setExistingId] = useState("")
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  // Same tick as the class type form ("Show the description on the booking page"): stored only
  // when off, as event.hideDescription (classes-events session, 29 Nov).
  const [showDescription, setShowDescription] = useState(true)
  const [price, setPrice] = useState("")
  const [capacity, setCapacity] = useState("10")
  const [duration, setDuration] = useState("60")
  const [ticks, setTicks] = useState<Pick<ClassEventSettings, "showOnBookingPage" | "creditsCanPay">>({
    showOnBookingPage: false,
    creditsCanPay: false,
  })
  const [date, setDate] = useState(prefillDate)
  const [time, setTime] = useState("")
  const [teacherId, setTeacherId] = useState("")
  const [locationId, setLocationId] = useState("")

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [scheduled, setScheduled] = useState<Scheduled | null>(null)

  const loadClassTypes = async () => {
    const res = await fetch("/api/studio/class-types", { cache: "no-store" })
    if (!res.ok) return [] as ClassTypeOption[]
    const data = await res.json()
    const list: ClassTypeOption[] = Array.isArray(data) ? data : []
    setClassTypes(list)
    return list
  }

  useEffect(() => {
    let cancelled = false
    async function loadSetup() {
      try {
        const [classTypeList, teachersRes, locationsRes, settingsRes, routesRes] = await Promise.all([
          loadClassTypes(),
          fetch("/api/studio/teachers"),
          fetch("/api/studio/locations"),
          fetch("/api/studio/settings"),
          fetch("/api/studio/payment-providers/routes"),
        ])
        if (cancelled) return
        let fallbackCurrency = "eur"
        if (settingsRes.ok) {
          const settings = await settingsRes.json()
          setStudioTimeZone(settings.timezone || "Europe/Dublin")
          setStudioSubdomain(typeof settings.subdomain === "string" ? settings.subdomain : null)
          if (typeof settings.stripeCurrency === "string") {
            fallbackCurrency = settings.stripeCurrency.toLowerCase()
            setStudioCurrency(fallbackCurrency)
          }
        }
        const teacherList: Teacher[] = teachersRes.ok ? await teachersRes.json() : []
        setTeachers(Array.isArray(teacherList) ? teacherList : [])
        const locationList: LocationOption[] = locationsRes.ok ? await locationsRes.json() : []
        const activeLocations = (Array.isArray(locationList) ? locationList : []).filter((location) => location.isActive !== false)
        setLocations(activeLocations)
        if (activeLocations.length === 1) setLocationId(activeLocations[0].id)

        // The price is charged in the currency of the location's payment account (same as the class type page).
        const routesData = routesRes.ok ? await routesRes.json().catch(() => null) : null
        const routeCurrency = new Map<string, string>()
        if (Array.isArray(routesData?.routes)) {
          for (const route of routesData.routes) {
            if (!route?.locationId || !route?.currency || route.purpose !== "ON_SESSION" || route.status !== "ACTIVE") continue
            routeCurrency.set(String(route.locationId), String(route.currency).toLowerCase())
          }
        }
        const currencies: Record<string, string> = {}
        for (const location of activeLocations) {
          currencies[location.id] = routeCurrency.get(location.id) || inferLocationCurrency(location, fallbackCurrency)
        }
        setCurrencyByLocationId(currencies)

        const prefill = classTypeList.find((classType) => classType.id === prefillClassTypeId)
        if (prefill && classEventSettingsFromConfig(prefill.bookingFlowConfig).isEvent) {
          setMode("existing")
          setExistingId(prefill.id)
          setCapacity(String(prefill.capacity || 10))
          setDuration(String(prefill.duration || 60))
        }
      } catch (loadError) {
        console.error("Failed to load the event form:", loadError)
        if (!cancelled) setError("Couldn't load your instructors and locations. Refresh the page to try again.")
      } finally {
        if (!cancelled) setLoadingSetup(false)
      }
    }
    void loadSetup()
    return () => {
      cancelled = true
    }
    // Runs once: the prefills come from the address the page was opened with.
  }, [])

  const existingEvents = useMemo(
    () => classTypes.filter((classType) => classEventSettingsFromConfig(classType.bookingFlowConfig).isEvent),
    [classTypes]
  )
  const existingEvent = existingEvents.find((classType) => classType.id === existingId) || null
  const existingTicks = existingEvent ? classEventSettingsFromConfig(existingEvent.bookingFlowConfig) : null
  const selectedLocation = locations.find((location) => location.id === locationId) || null
  const timeZone = selectedLocation?.timezone || studioTimeZone
  const currency = (locationId && currencyByLocationId[locationId]) || studioCurrency
  const currencySymbol = getCurrencySymbol(currency)

  const chooseExisting = (id: string) => {
    setExistingId(id)
    const chosen = existingEvents.find((classType) => classType.id === id)
    if (chosen) {
      setCapacity(String(chosen.capacity || 10))
      setDuration(String(chosen.duration || 60))
    }
    setError(null)
  }

  const validate = () => {
    if (mode === "new") {
      if (!name.trim()) return "Give the pop-up or event a name."
      const priceValue = Number(price)
      if (price.trim() === "" || !Number.isFinite(priceValue) || priceValue < 0) return "Enter the price for one place (0 if it's free)."
    } else if (!existingEvent) {
      return "Choose which event to put on the schedule."
    }
    const capacityValue = Number(capacity)
    if (!Number.isInteger(capacityValue) || capacityValue < 1) return "Enter how many places there are (1 or more)."
    const durationValue = Number(duration)
    if (!Number.isInteger(durationValue) || durationValue < 15 || durationValue > 24 * 60) return "Enter how long it runs in minutes (15 or more)."
    if (!date || !time) return "Choose the date and start time."
    if (!locationId) return "Choose the location."
    if (!teacherId) return "Choose who's leading it."
    const start = zonedDateTimeToUtc({ date, time, timeZone })
    if (Number.isNaN(start.getTime())) return "Choose the date and start time."
    if (start.getTime() < Date.now()) return "That date and time has already passed. Choose a later one."
    return null
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const problem = validate()
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)

    let classTypeId = mode === "existing" ? existingId : ""
    let classTypeName = mode === "existing" ? existingEvent?.name || "" : name.trim()
    try {
      // Step 1 (new only): the event itself, exactly as Classes > Add class type saves one, ticked as an event.
      if (mode === "new") {
        const res = await fetch("/api/studio/class-types", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim(),
            duration: Number(duration),
            capacity: Number(capacity),
            price: Number(price),
            bookingFlowConfig: {
              event: {
                isEvent: true,
                showOnBookingPage: ticks.showOnBookingPage,
                creditsCanPay: ticks.creditsCanPay,
                ...(showDescription ? {} : { hideDescription: true }),
              },
            },
          }),
        })
        const data = await res.json().catch(() => null)
        if (!res.ok || !data?.id) {
          setError(errorFrom(data, "Couldn't save the event. Please try again."))
          return
        }
        classTypeId = data.id
        classTypeName = data.name || classTypeName
      }

      // Step 2: put it on the schedule with the same checks as Add class.
      const startTime = zonedDateTimeToUtc({ date, time, timeZone })
      const endTime = new Date(startTime.getTime() + Number(duration) * 60000)
      const scheduleRes = await fetch("/api/studio/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classTypeId,
          teacherId,
          locationId,
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          timeZone,
          capacity: Number(capacity),
        }),
      })
      const scheduleData = await scheduleRes.json().catch(() => null)
      if (!scheduleRes.ok || !scheduleData?.id) {
        const reason = errorFrom(scheduleData, "something went wrong")
        if (mode === "new") {
          // The event is saved; switch to it so pressing Schedule again never makes a second copy.
          await loadClassTypes()
          setMode("existing")
          setExistingId(classTypeId)
          setError(
            `"${classTypeName}" is saved under Classes > Events & pop-ups, but it couldn't go on the schedule: ${reason}. Change the time, instructor or location and press Schedule it again.`
          )
        } else {
          setError(`It couldn't go on the schedule: ${reason}.`)
        }
        return
      }

      // The booking link comes from the class page's own API (it carries the signed code).
      let bookingLinkPath: string | null = null
      let isEvent = true
      try {
        const detailRes = await fetch(`/api/studio/schedule/${scheduleData.id}`, { cache: "no-store" })
        if (detailRes.ok) {
          const detail = await detailRes.json()
          bookingLinkPath = typeof detail.bookingLinkPath === "string" ? detail.bookingLinkPath : null
          isEvent = detail.isEvent !== false
        }
      } catch {
        bookingLinkPath = null
      }

      setScheduled({
        classSessionId: scheduleData.id,
        classTypeId,
        name: classTypeName,
        whenLabel: `${formatDateInTimeZone(startTime, timeZone, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, ${formatTimeRangeInTimeZone(startTime, endTime, timeZone)}`,
        locationName: selectedLocation?.name || "",
        bookingLinkPath,
        isEvent,
      })
      if (mode === "new") void loadClassTypes()
    } catch (submitError) {
      console.error("Failed to add the pop-up or event:", submitError)
      setError("Something went wrong. Please check the schedule before trying again.")
    } finally {
      setSaving(false)
    }
  }

  const scheduleAgain = () => {
    if (!scheduled) return
    setMode("existing")
    setExistingId(scheduled.classTypeId)
    setDate("")
    setTime("")
    setScheduled(null)
    setError(null)
    setNotice(`Pick another date for "${scheduled.name}".`)
  }

  if (scheduled) {
    return (
      <div className="flex min-h-full flex-col">
        <div className="border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
          <Link href={scheduleHref} className="mb-3 inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900">
            <ArrowLeft className="h-4 w-4" />
            Back to Schedule
          </Link>
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-gray-900">{scheduled.name} is on the schedule</h1>
              <p className="mt-1 text-sm text-gray-600">
                {scheduled.whenLabel}
                {scheduled.locationName ? ` · ${scheduled.locationName}` : ""}
              </p>
            </div>
          </div>
        </div>
        <div className="grid gap-5 px-4 py-5 sm:px-6 lg:grid-cols-2 lg:items-start lg:px-8">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4 sm:p-6">
              <h2 className="text-base font-semibold text-gray-900">Share it</h2>
              <p className="mt-1 text-sm text-gray-500">The booking link opens straight on this event, ready to book and pay. Put it in emails, Instagram or WhatsApp.</p>
              <CopyEventLinkButtons
                className="mt-4"
                bookingLinkPath={scheduled.bookingLinkPath}
                subdomain={studioSubdomain}
                classSessionId={scheduled.classSessionId}
                isEvent={scheduled.isEvent}
              />
            </CardContent>
          </Card>
          <Card className="border-0 shadow-sm">
            <CardContent className="p-4 sm:p-6">
              <h2 className="text-base font-semibold text-gray-900">What next?</h2>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Link href={`/studio/schedule/${scheduled.classSessionId}`} className="w-full sm:w-auto">
                  <Button variant="outline" className="w-full sm:w-auto">
                    <ExternalLink className="mr-2 h-4 w-4" />
                    Open the event
                  </Button>
                </Link>
                <Button variant="outline" className="w-full sm:w-auto" onClick={scheduleAgain}>
                  <Repeat className="mr-2 h-4 w-4" />
                  Put it on another date
                </Button>
                <Button variant="ghost" className="w-full sm:w-auto" onClick={() => router.push(scheduleHref)}>
                  Back to Schedule
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  const whenPreview = (() => {
    if (!date || !time) return null
    const start = zonedDateTimeToUtc({ date, time, timeZone })
    const minutes = Number(duration)
    if (Number.isNaN(start.getTime()) || !Number.isFinite(minutes) || minutes <= 0) return null
    const end = new Date(start.getTime() + minutes * 60000)
    return `${formatDateInTimeZone(start, timeZone, { weekday: "long", day: "numeric", month: "long" })}, ${formatTimeRangeInTimeZone(start, end, timeZone)}`
  })()
  const previewName = mode === "existing" ? existingEvent?.name || "" : name.trim()
  const previewPrice = mode === "existing" ? existingEvent?.price ?? null : price.trim() === "" ? null : Number(price)
  const previewTeacher = teachers.find((teacher) => teacher.id === teacherId)
  const previewPlaces = Number(capacity)

  return (
    <div className="flex min-h-full flex-col">
      {/* Header */}
      <div className="border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
        <Link href={scheduleHref} className="mb-3 inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Schedule
        </Link>
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
              <Sparkles className="h-6 w-6 shrink-0 text-violet-600" />
              Add pop-up / event
            </h1>
            <p className="mt-1 text-sm text-gray-500">A one-off pop-up, workshop or retreat, put on the schedule in one go.</p>
          </div>
          {!loadingSetup && existingEvents.length > 0 ? (
            <ScheduleSegmented
              label="New or existing event"
              value={mode}
              onChange={(next) => {
                setMode(next)
                setError(null)
                if (next === "existing" && !existingId && existingEvents[0]) chooseExisting(existingEvents[0].id)
              }}
              className="w-full md:w-auto"
              options={[
                { value: "new", label: "New event" },
                { value: "existing", label: `Use an existing one (${existingEvents.length})` },
              ]}
            />
          ) : null}
        </div>
      </div>

      {loadingSetup ? (
        <div className="flex items-center gap-2 px-4 py-12 text-gray-500 sm:px-6 lg:px-8">
          <Loader2 className="h-5 w-5 animate-spin" />
          Loading…
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col" noValidate>
          <div className="flex-1 space-y-4 px-4 py-5 sm:px-6 lg:px-8">
            {notice ? <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-800">{notice}</p> : null}

            <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
              {/* Left: what it is */}
              <Card className="border-0 shadow-sm">
                <CardContent className="space-y-5 p-4 sm:p-6">
                  <h2 className="text-base font-semibold text-gray-900">What is it?</h2>

                  {mode === "existing" ? (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <Label htmlFor="existing-event">Event</Label>
                        <Select value={existingId} onValueChange={chooseExisting}>
                          <SelectTrigger id="existing-event">
                            <SelectValue placeholder="Choose an event" />
                          </SelectTrigger>
                          <SelectContent>
                            {existingEvents.map((classType) => (
                              <SelectItem key={classType.id} value={classType.id}>
                                {classType.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {existingEvent && existingTicks ? (
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
                          <p className="font-medium text-gray-900">{formatCurrency(existingEvent.price, currency)} per place</p>
                          {existingEvent.description?.trim() ? (
                            <p className="mt-1 line-clamp-3 whitespace-pre-line text-gray-600">{existingEvent.description}</p>
                          ) : null}
                          <p className="mt-2 text-xs text-gray-500">
                            {existingTicks.showOnBookingPage ? "Also on your booking page" : "Events box and its own link only"} ·{" "}
                            {existingTicks.creditsCanPay ? "class credits can pay" : "paid at the event price"}
                          </p>
                          <Link href={`/studio/classes/${existingEvent.id}`} className="mt-2 inline-block text-xs font-medium text-violet-700 hover:underline">
                            Change its name, description, price or booking rules
                          </Link>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="event-name">Name</Label>
                        <Input
                          id="event-name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Christmas Reformer & Brunch"
                          maxLength={120}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-description">Description</Label>
                        <Textarea
                          id="event-description"
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="What's included, who it's for, what to bring…"
                          rows={5}
                        />
                        <label htmlFor="event-show-description" className="flex cursor-pointer items-start gap-2 pt-1">
                          <input
                            id="event-show-description"
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
                            checked={showDescription}
                            onChange={(e) => setShowDescription(e.target.checked)}
                          />
                          <span className="text-sm text-gray-700">Show the description on the booking page</span>
                        </label>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-price">Price per place ({currencySymbol})</Label>
                        <div className="relative sm:max-w-[220px]">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-400">{currencySymbol}</span>
                          <Input
                            id="event-price"
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min="0"
                            value={price}
                            onChange={(e) => setPrice(e.target.value)}
                            className="pl-8"
                            placeholder="0.00"
                          />
                        </div>
                        <p className="text-xs text-gray-500">Booked at this price only: no intro offers, packs or memberships.</p>
                      </div>
                      <div className="space-y-3 border-t border-gray-100 pt-4">
                        <p className="text-sm font-medium text-gray-900">Booking rules</p>
                        {EVENT_TICKS.map((tick) => (
                          <label key={tick.key} htmlFor={`event-${tick.key}`} className="flex cursor-pointer items-start gap-3">
                            <input
                              id={`event-${tick.key}`}
                              type="checkbox"
                              className="mt-1 h-4 w-4 shrink-0 accent-violet-600"
                              checked={ticks[tick.key]}
                              onChange={(e) => setTicks((current) => ({ ...current, [tick.key]: e.target.checked }))}
                            />
                            <span>
                              <span className="block text-sm font-medium text-gray-900">{tick.label}</span>
                              <span className="block text-sm text-gray-500">{tick.help}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              {/* Right: when and where, then how it will read */}
              <div className="space-y-5">
                <Card className="border-0 shadow-sm">
                  <CardContent className="space-y-5 p-4 sm:p-6">
                    <h2 className="text-base font-semibold text-gray-900">When and where?</h2>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="event-date">Date</Label>
                        <div className="relative">
                          <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                          <Input id="event-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="pl-9" />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-time">Start time</Label>
                        <div className="relative">
                          <Clock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                          <Input id="event-time" type="time" step="300" value={time} onChange={(e) => setTime(e.target.value)} className="pl-9" />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-duration">Length (minutes)</Label>
                        <div className="relative">
                          <Clock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                          <Input id="event-duration" type="number" min="15" step="5" inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} className="pl-9" />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-capacity">Places</Label>
                        <div className="relative">
                          <Users className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                          <Input id="event-capacity" type="number" min="1" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="pl-9" />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-location">Location</Label>
                        <Select value={locationId} onValueChange={setLocationId}>
                          <SelectTrigger id="event-location">
                            <MapPin className="mr-2 h-4 w-4 text-gray-400" />
                            <SelectValue placeholder="Choose a location" />
                          </SelectTrigger>
                          <SelectContent>
                            {locations.map((location) => (
                              <SelectItem key={location.id} value={location.id}>
                                {location.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="event-teacher">Led by</Label>
                        <Select value={teacherId} onValueChange={setTeacherId}>
                          <SelectTrigger id="event-teacher">
                            <User className="mr-2 h-4 w-4 text-gray-400" />
                            <SelectValue placeholder="Choose an instructor" />
                          </SelectTrigger>
                          <SelectContent>
                            {teachers.map((teacher) => (
                              <SelectItem key={teacher.id} value={teacher.id}>
                                {teacher.user.firstName} {teacher.user.lastName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* How it will read on the schedule and the booking link */}
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-4 sm:p-6">
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-400">How it will read</p>
                    <div className="mt-3 rounded-lg border border-gray-200 border-l-[3px] border-l-violet-500 bg-white p-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className={`min-w-0 truncate font-semibold ${previewName ? "text-gray-900" : "text-gray-400"}`}>{previewName || "Your event's name"}</p>
                        <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-semibold text-violet-700">Event</span>
                      </div>
                      <p className={`mt-1 text-sm ${whenPreview ? "text-gray-700" : "text-gray-400"}`}>{whenPreview || "Date and time"}</p>
                      <p className="mt-0.5 text-sm text-gray-500">
                        {[selectedLocation?.name, previewTeacher ? `with ${previewTeacher.user.firstName} ${previewTeacher.user.lastName}` : null].filter(Boolean).join(" · ") || "Location and instructor"}
                      </p>
                      <p className="mt-2 text-sm font-medium text-gray-900">
                        {previewPrice !== null && Number.isFinite(previewPrice) ? `${formatCurrency(previewPrice, currency)} a place` : "Price"}
                        {Number.isInteger(previewPlaces) && previewPlaces > 0 ? <span className="font-normal text-gray-500"> · {previewPlaces} places</span> : null}
                      </p>
                    </div>
                    <p className="mt-3 text-xs text-gray-500">After saving you get its booking link to share. It&apos;s also kept under Classes &gt; Events &amp; pop-ups to run again.</p>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>

          {/* Sticky footer with the main button */}
          <div className="sticky bottom-0 z-10 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 sm:pr-24 lg:pl-8">
            {error ? (
              <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {error}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="hidden min-w-0 truncate text-sm text-gray-500 sm:block">
                {previewName && whenPreview ? `${previewName} · ${whenPreview}` : "Fill in the event and when it runs."}
              </p>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Link href={scheduleHref} className="w-full sm:w-auto">
                  <Button type="button" variant="outline" className="w-full sm:w-auto">
                    Cancel
                  </Button>
                </Link>
                <Button type="submit" className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto" disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {mode === "new" ? "Create and schedule" : "Schedule it"}
                </Button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  )
}
