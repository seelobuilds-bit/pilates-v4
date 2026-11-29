"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { PublicAvailabilityDisplay } from "@/lib/booking-flow-config"
import { formatPublicAvailability } from "@/lib/public-booking-availability"
import { Calendar, ChevronLeft, ChevronRight, Clock, Link2, MapPin, User } from "lucide-react"

type Step = "location" | "class" | "teacher" | "time" | "checkout"

type LocationOption = {
  id: string
  name: string
  address: string
  city: string
  state: string
  timezone?: string | null
  imageUrl?: string | null
}

type ClassOption = {
  id: string
  name: string
  description: string
  duration: number
  price: number
  bookingFlowConfig?: unknown
  imageUrl?: string | null
}

type TeacherOption = {
  id: string
  bio?: string
  user: { firstName: string; lastName: string }
}

type VisibleDate = {
  date: string
  label: string
  isToday: boolean
  isTomorrow: boolean
}

type SlotOption = {
  id: string
  startTime: string
  endTime: string
  timezone?: string | null
  capacity?: number
  teacher: TeacherOption
  classType: ClassOption
  location: LocationOption
  spotsLeft: number
  isFull?: boolean
  waitlistCount?: number
}

export function BookingSelectionSteps({
  step,
  locations,
  classTypes,
  teachers,
  visibleDates,
  selectedDate,
  isCompactMobile,
  dateOffset,
  maxDateOffset,
  slotsLoading,
  timeSlots,
  formatPrice,
  formatSlotTime,
  getClassPrice,
  availabilityDisplay,
  lowAvailabilityThreshold,
  onSelectLocation,
  onSelectClass,
  onSelectTeacher,
  onSelectDate,
  onPrevDates,
  onNextDates,
  onSelectSlot,
  fullSlotsUnavailable = false,
  showLocationPhotos = false,
  showClassPhotos = false,
}: {
  step: Step
  locations: LocationOption[]
  classTypes: ClassOption[]
  teachers: TeacherOption[]
  visibleDates: VisibleDate[]
  selectedDate: string
  isCompactMobile: boolean
  dateOffset: number
  maxDateOffset: number
  slotsLoading: boolean
  timeSlots: SlotOption[]
  formatPrice: (amount: number) => string
  formatSlotTime?: (slot: SlotOption) => string
  getClassPrice?: (classType: ClassOption) => number
  availabilityDisplay: PublicAvailabilityDisplay
  lowAvailabilityThreshold: number
  onSelectLocation: (location: LocationOption) => void
  onSelectClass: (classType: ClassOption) => void
  onSelectTeacher: (teacher: TeacherOption | null) => void
  onSelectDate: (date: string) => void
  onPrevDates: () => void
  onNextDates: () => void
  onSelectSlot: (slot: SlotOption) => void
  // Special offer links: full classes show as "Full" and can't be picked (no waitlist).
  fullSlotsUnavailable?: boolean
  // The studio's full look is on: studio (location) and class photos show on their cards, each
  // unless the studio chose no photos for it in Booking page settings.
  showLocationPhotos?: boolean
  showClassPhotos?: boolean
}) {
  if (step === "location") {
    return (
      <Card className="border-0 shadow-none bg-transparent">
        <CardContent className="p-3 sm:p-6">
          <div className="flex items-center gap-2 mb-6">
            <MapPin className="w-5 h-5 text-violet-600" />
            <h2 className="text-lg font-semibold">Select Location</h2>
          </div>
          <div className="space-y-3">
            {locations.map((loc) => (
              <button
                key={loc.id}
                onClick={() => onSelectLocation(loc)}
                className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all flex items-start sm:items-center justify-between gap-3 text-left"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {showLocationPhotos && loc.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- studio photos live on their own hosts
                    <img src={loc.imageUrl} alt="" className="h-16 w-20 shrink-0 rounded-xl object-cover sm:h-20 sm:w-28" />
                  ) : null}
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900">{loc.name}</p>
                    <p className="text-sm text-gray-500">{loc.address}, {loc.city}, {loc.state}</p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-300" />
              </button>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (step === "class") {
    return (
      <Card className="border-0 shadow-none bg-transparent">
        <CardContent className="p-3 sm:p-6">
          <div className="flex items-center gap-2 mb-6">
            <Link2 className="w-5 h-5 text-violet-600" />
            <h2 className="text-lg font-semibold">Select Class Type</h2>
          </div>
          <div className="space-y-3">
            {classTypes.map((ct) => (
              <button
                key={ct.id}
                onClick={() => onSelectClass(ct)}
                className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all text-left"
              >
                <div className="flex items-start justify-between">
                  {showClassPhotos && ct.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- studio photos live on their own hosts
                    <img src={ct.imageUrl} alt="" className="mr-3 h-20 w-20 shrink-0 rounded-xl object-cover sm:h-24 sm:w-32" />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-gray-900">{ct.name}</p>
                    <p className="text-sm text-gray-500 mt-1">{ct.description}</p>
                    <div className="flex items-center gap-3 mt-2 text-sm text-gray-500">
                      <span className="flex items-center gap-1">
                        <Clock className="w-4 h-4" />
                        {ct.duration} min
                      </span>
                      <span className="font-medium text-gray-900">{formatPrice(getClassPrice ? getClassPrice(ct) : ct.price)}</span>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-gray-300 mt-1" />
                </div>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (step === "teacher") {
    return (
      <Card className="border-0 shadow-none bg-transparent">
        <CardContent className="p-3 sm:p-6">
          <div className="flex items-center gap-2 mb-6">
            <User className="w-5 h-5 text-violet-600" />
            <h2 className="text-lg font-semibold">Select Teacher</h2>
          </div>
          <div className="space-y-3">
            <button
              onClick={() => onSelectTeacher(null)}
              className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all flex items-start sm:items-center justify-between gap-3 text-left"
            >
              <div>
                <p className="font-medium text-gray-900">Any Available Teacher</p>
                <p className="text-sm text-gray-500">Show all available time slots</p>
              </div>
              <ChevronRight className="w-5 h-5 text-gray-300" />
            </button>
            {teachers.map((t) => (
              <button
                key={t.id}
                onClick={() => onSelectTeacher(t)}
                className="w-full p-4 border border-gray-200 rounded-2xl bg-white hover:border-violet-300 hover:bg-violet-50/30 transition-all flex items-start sm:items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-violet-600 text-white flex items-center justify-center text-sm font-medium shrink-0">
                    {t.user.firstName[0]}{t.user.lastName[0]}
                  </div>
                  <div>
                    <p className="font-medium text-gray-900">{t.user.firstName} {t.user.lastName}</p>
                    <p className="text-sm text-gray-500">{t.bio || "Certified Pilates instructor."}</p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-300" />
              </button>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (step === "time") {
    return (
      <Card className="border-0 shadow-none bg-transparent">
        <CardContent className="p-3 sm:p-6">
          <div className="flex items-center gap-2 mb-6">
            <Calendar className="w-5 h-5 text-violet-600" />
            <h2 className="text-lg font-semibold">Select Date & Time</h2>
          </div>

          <div className="mb-6">
            <p className="text-sm font-medium text-gray-700 mb-3">Select Date</p>
            <div className="flex items-center gap-2">
              <button
                onClick={onPrevDates}
                disabled={dateOffset === 0}
                className="p-1 disabled:opacity-20 transition-opacity"
              >
                <ChevronLeft className="w-5 h-5 text-gray-400" />
              </button>
              <div className="app-scrollbar flex-1 overflow-x-auto">
                <div className="flex gap-2 justify-center">
                  {visibleDates.map((d) => {
                    const isSelected = selectedDate === d.date
                    const dateParts = d.label.split(", ")
                    const weekday = dateParts[0]
                    const monthDay = dateParts[1] || ""
                    const month = monthDay.split(" ")[0]
                    const day = monthDay.split(" ")[1]
                    return (
                      <button
                        key={d.date}
                        onClick={() => onSelectDate(d.date)}
                        className={`min-h-[64px] flex-1 min-w-0 rounded-xl px-2 py-2 text-center transition-all ${
                          isSelected
                            ? "bg-violet-600 text-white"
                            : "bg-gray-100 hover:bg-gray-200 text-gray-700"
                        }`}
                      >
                        {d.isToday || d.isTomorrow ? (
                          <p className={`font-medium whitespace-nowrap ${isCompactMobile ? "text-xs" : "text-sm"}`}>{d.label}</p>
                        ) : (
                          <>
                            <p className="text-xs font-medium">{weekday}, {month}</p>
                            <p className={`${isCompactMobile ? "text-xs" : "text-sm"} font-semibold`}>{day}</p>
                          </>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
              <button
                onClick={onNextDates}
                disabled={dateOffset >= maxDateOffset}
                className="p-1 disabled:opacity-20 transition-opacity"
              >
                <ChevronRight className="w-5 h-5 text-gray-400" />
              </button>
            </div>
          </div>

          <div>
            <p className="text-sm font-medium text-gray-700 mb-3">Available Times</p>
            {slotsLoading ? (
              <p className="text-gray-500 text-center py-8">Loading times...</p>
            ) : timeSlots.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {timeSlots.map((slot) => (
                  <button
                    key={slot.id}
                    onClick={() => onSelectSlot(slot)}
                    disabled={fullSlotsUnavailable && slot.isFull}
                    className={`py-4 px-6 border rounded-2xl transition-all text-center ${
                      fullSlotsUnavailable && slot.isFull
                        ? "border-gray-100 bg-gray-50 opacity-60"
                        : slot.isFull
                        ? "border-amber-200 bg-amber-50/70 hover:border-amber-300 hover:bg-amber-50"
                        : "border-gray-200 bg-white hover:border-violet-300 hover:bg-violet-50/30"
                    }`}
                  >
                    <p className="font-bold text-gray-900">
                      {formatSlotTime
                        ? formatSlotTime(slot)
                        : new Date(slot.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                    </p>
                    <p className="text-sm text-gray-500">{slot.teacher.user.firstName}</p>
                    <p className={`text-sm ${slot.isFull ? "text-amber-700 font-medium" : "text-gray-400"}`}>
                      {formatPublicAvailability({
                        isFull: slot.isFull,
                        spotsLeft: slot.spotsLeft,
                        capacity: slot.capacity,
                        display: availabilityDisplay,
                        lowAvailabilityThreshold,
                        fullLabel: fullSlotsUnavailable ? "Full" : undefined,
                      })}
                    </p>
                    {slot.isFull && !fullSlotsUnavailable ? (
                      <p className="text-xs text-amber-700 mt-1">
                        {slot.waitlistCount ? `${slot.waitlistCount} waiting` : "Join waitlist"}
                      </p>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 text-center py-8">No classes available. Try another date.</p>
            )}
          </div>
        </CardContent>
      </Card>
    )
  }

  return null
}
