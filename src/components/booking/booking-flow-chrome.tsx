"use client"

import type React from "react"
import { Calendar, Check, ChevronLeft, CreditCard, Link2, MapPin, User } from "lucide-react"

type Step = "location" | "class" | "teacher" | "time" | "checkout"

const STEPS: Step[] = ["location", "class", "teacher", "time", "checkout"]

const stepIcons = {
  location: MapPin,
  class: Link2,
  teacher: User,
  time: Calendar,
  checkout: CreditCard,
}

export function BookingFlowChrome({
  studioName,
  step,
  selectedLocationName,
  selectedClassName,
  waitlistReservedUntil,
  waitlistError,
  onBack,
  children,
}: {
  studioName: string
  step: Step
  selectedLocationName?: string | null
  selectedClassName?: string | null
  waitlistReservedUntil?: string | null
  waitlistError?: string | null
  onBack?: (() => void) | null
  children: React.ReactNode
}) {
  const currentStepIndex = STEPS.indexOf(step)

  return (
    <>
      <div
        className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pt-4 pb-3 text-center"
        style={{ background: "transparent" }}
      >
        <h1 className="text-2xl font-bold text-gray-900">Book a Class</h1>
        <p className="text-gray-500 mt-1">{studioName}</p>
      </div>

      {waitlistReservedUntil ? (
        <div className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4">
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            Your waitlist spot is reserved until <strong>{waitlistReservedUntil}</strong>. Complete your booking before it expires.
          </div>
        </div>
      ) : null}

      {!waitlistReservedUntil && waitlistError ? (
        <div className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4">
          <div className="rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
            {waitlistError}
          </div>
        </div>
      ) : null}

{/* Step indicators hidden for cleaner look */}

      {(selectedLocationName || selectedClassName) && step !== "location" ? (
        <div
          className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4"
          style={{ background: "transparent" }}
        >
          <div className="flex flex-wrap items-center justify-center gap-2">
            {selectedLocationName ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-900 text-white px-4 py-2 text-xs tracking-wide uppercase"
                style={{ fontFamily: "Helvetica, sans-serif", letterSpacing: "1.4px", fontWeight: 400 }}
              >
                <MapPin className="w-3 h-3" />
                {selectedLocationName}
              </span>
            ) : null}
            {selectedClassName ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-900 text-white px-4 py-2 text-xs tracking-wide uppercase"
                style={{ fontFamily: "Helvetica, sans-serif", letterSpacing: "1.4px", fontWeight: 400 }}
              >
                <Link2 className="w-3 h-3" />
                {selectedClassName}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 py-3"
        style={{ background: "transparent" }}
      >
        {step !== "location" && onBack ? (
          <button
            onClick={onBack}
            className="flex items-center gap-1 text-gray-500 hover:text-gray-700 mb-5 text-sm"
          >
            <ChevronLeft className="w-4 h-4" />
            Back
          </button>
        ) : null}

        {children}
      </div>
    </>
  )
}
