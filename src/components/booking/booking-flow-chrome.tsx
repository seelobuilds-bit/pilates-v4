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
  heading,
  hideSteps = false,
  children,
}: {
  /** Replaces "Book a Class" (the event-only checkout says "Book this event"). */
  heading?: string
  /** The event-only checkout has no location/class/teacher/time steps. */
  hideSteps?: boolean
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
        className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pt-8 pb-6 text-center"
        style={{ background: "transparent" }}
      >
        <h1 className="text-2xl font-bold text-gray-900">{heading || "Book a Class"}</h1>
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

      <div className={`flex flex-wrap items-center justify-center gap-3 pb-6 ${hideSteps ? "hidden" : ""}`}>
        {STEPS.map((s, i) => {
          const Icon = stepIcons[s]
          const isCompleted = i < currentStepIndex
          const isCurrent = i === currentStepIndex
          return (
            <div
              key={s}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                isCompleted
                  ? "bg-violet-600 text-white"
                  : isCurrent
                    ? "bg-violet-600 text-white"
                    : "bg-white border-2 border-gray-200 text-gray-400"
              }`}
            >
              {isCompleted ? <Check className="w-5 h-5" /> : <Icon className="w-5 h-5" />}
            </div>
          )
        })}
      </div>

      {(selectedLocationName || selectedClassName) && step !== "location" ? (
        <div
          className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 pb-4"
          style={{ background: "transparent" }}
        >
          <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-2.5 text-sm">
            {selectedLocationName ? (
              <span className="flex items-center gap-1.5 text-gray-500">
                <MapPin className="w-4 h-4" />
                {selectedLocationName}
              </span>
            ) : null}
            {selectedClassName ? (
              <span className="flex items-center gap-1.5 text-gray-500">
                <Link2 className="w-4 h-4" />
                {selectedClassName}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className="w-full max-w-none sm:max-w-2xl mx-auto px-2 sm:px-4 py-6"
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
