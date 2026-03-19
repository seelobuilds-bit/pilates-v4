"use client"

import { useEffect, useState } from "react"
import type React from "react"
import { Badge } from "@/components/ui/badge"
import {
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type BookingFlowSubscriptionOffer,
  type StudioNormalBookingFlow,
  calculateBookingFlowPrice,
  describeSubscriptionCadence,
  resolveBookingFlowOffer,
} from "@/lib/booking-flow-config"
import { Calendar, RefreshCw, Sparkles } from "lucide-react"

type ChooseArgs = {
  mode: BookingFlowMode
  offerId: string | null
  packSize?: number
}

export function BookingPlanSelector({
  flow,
  bookingType,
  selectedOfferId,
  basePrice,
  formatPrice,
  onChoose,
  accentBadgeStyle,
}: {
  flow: StudioNormalBookingFlow
  bookingType: BookingFlowMode
  selectedOfferId: string | null
  basePrice: number
  formatPrice: (amount: number) => string
  onChoose: (args: ChooseArgs) => void
  accentBadgeStyle: React.CSSProperties
}) {
  const [expandedMode, setExpandedMode] = useState<BookingFlowMode | null>(null)
  const singleOffers = flow.singleOffers
  const subscriptionOffers = flow.subscriptionOffers
  const packOffers = flow.packOffers

  useEffect(() => {
    setExpandedMode(null)
  }, [
    flow.defaultSelection.mode,
    flow.defaultSelection.offerId,
    flow.enabledModes.join("|"),
    singleOffers.length,
    subscriptionOffers.length,
    packOffers.length,
  ])

  const selectedSingleOffer = resolveBookingFlowOffer(
    flow,
    "single",
    bookingType === "single" ? selectedOfferId : flow.defaultSelection.mode === "single" ? flow.defaultSelection.offerId : null
  )
  const selectedRecurringOfferRaw = resolveBookingFlowOffer(
    flow,
    "recurring",
    bookingType === "recurring" ? selectedOfferId : flow.defaultSelection.mode === "recurring" ? flow.defaultSelection.offerId : null
  )
  const selectedRecurringOffer: BookingFlowSubscriptionOffer | null =
    selectedRecurringOfferRaw && "billingInterval" in selectedRecurringOfferRaw ? selectedRecurringOfferRaw : null
  const selectedPackOfferRaw = resolveBookingFlowOffer(
    flow,
    "pack",
    bookingType === "pack" ? selectedOfferId : flow.defaultSelection.mode === "pack" ? flow.defaultSelection.offerId : null
  )
  const selectedPackOffer: BookingFlowPackOffer | null =
    selectedPackOfferRaw && "packSize" in selectedPackOfferRaw ? selectedPackOfferRaw : null

  const maxSubscriptionDiscount = subscriptionOffers.reduce((max, offer) => Math.max(max, offer.discountPercent), 0)
  const maxPackDiscount = packOffers.reduce((max, offer) => Math.max(max, offer.discountPercent), 0)

  return (
    <div className="mb-6">
      <p className="text-sm font-medium text-gray-700 mb-3">Choose Your Plan</p>
      <div className="space-y-3">
        {flow.enabledModes.includes("single") && selectedSingleOffer ? (
          <div className="space-y-3">
            <button
              onClick={() => {
                onChoose({
                  mode: "single",
                  offerId: selectedSingleOffer.id,
                })
                setExpandedMode(singleOffers.length > 1 ? "single" : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "single" ? "border-violet-600 bg-violet-50" : "hover:border-gray-300"
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "single" ? "bg-violet-600 text-white" : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    <Calendar className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <p className="font-medium text-gray-900">{selectedSingleOffer.label}</p>
                    <p className="text-sm text-gray-500">{selectedSingleOffer.description}</p>
                  </div>
                </div>
                {singleOffers.length > 1 ? (
                  <p className="text-sm text-violet-600 font-medium">Choose option →</p>
                ) : (
                  <p className="font-semibold text-gray-900">
                    {formatPrice(
                      calculateBookingFlowPrice({
                        basePrice,
                        bookingType: "single",
                        flow,
                        offerId: selectedSingleOffer.id,
                      })
                    )}
                  </p>
                )}
              </div>
            </button>

            {expandedMode === "single" && singleOffers.length > 1 ? (
              <div className="space-y-2 rounded-xl bg-white p-3">
                {singleOffers.map((offer) => {
                  const selected = selectedOfferId === offer.id
                  const offerPrice = calculateBookingFlowPrice({
                    basePrice,
                    bookingType: "single",
                    flow,
                    offerId: offer.id,
                  })
                  return (
                    <button
                      key={offer.id}
                      onClick={() =>
                        {
                          onChoose({
                            mode: "single",
                            offerId: offer.id,
                          })
                          setExpandedMode("single")
                        }
                      }
                      className={`w-full rounded-xl border bg-white p-4 text-left transition-all ${
                        selected ? "border-violet-600 bg-violet-50" : "hover:border-gray-300"
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="font-medium text-gray-900">{offer.label}</p>
                          <p className="text-sm text-gray-500">{offer.description}</p>
                        </div>
                        <p className="font-semibold text-gray-900">{formatPrice(offerPrice)}</p>
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {flow.enabledModes.includes("recurring") && selectedRecurringOffer ? (
          <div className="space-y-3">
            <button
              onClick={() => {
                onChoose({
                  mode: "recurring",
                  offerId: selectedRecurringOffer.id,
                })
                setExpandedMode(subscriptionOffers.length > 1 ? "recurring" : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "recurring" ? "border-violet-600 bg-violet-50" : "hover:border-gray-300"
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "recurring" ? "bg-violet-600 text-white" : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    <RefreshCw className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-gray-900">{selectedRecurringOffer.label}</p>
                      <Badge className="border-0" style={accentBadgeStyle}>
                        {subscriptionOffers.length > 1 ? `Save up to ${maxSubscriptionDiscount}%` : `Save ${selectedRecurringOffer.discountPercent}%`}
                      </Badge>
                    </div>
                    <p className="text-sm text-gray-500">{selectedRecurringOffer.description}</p>
                  </div>
                </div>
                {subscriptionOffers.length > 1 ? (
                  <p className="text-sm text-violet-600 font-medium">Choose option →</p>
                ) : (
                  <p className="font-semibold text-gray-900">
                    {formatPrice(
                      calculateBookingFlowPrice({
                        basePrice,
                        bookingType: "recurring",
                        flow,
                        offerId: selectedRecurringOffer.id,
                      })
                    )}
                    <span className="text-sm font-normal text-gray-500">
                      /{selectedRecurringOffer.intervalCount > 1 ? `${selectedRecurringOffer.intervalCount} ` : ""}
                      {selectedRecurringOffer.billingInterval}
                      {selectedRecurringOffer.intervalCount > 1 ? "s" : ""}
                    </span>
                  </p>
                )}
              </div>
            </button>

            {expandedMode === "recurring" && subscriptionOffers.length > 1 ? (
              <div className="space-y-2 rounded-xl bg-white p-3">
                {subscriptionOffers.map((offer) => {
                  const selected = selectedOfferId === offer.id
                  const offerPrice = calculateBookingFlowPrice({
                    basePrice,
                    bookingType: "recurring",
                    flow,
                    offerId: offer.id,
                  })
                  return (
                    <button
                      key={offer.id}
                      onClick={() =>
                        {
                          onChoose({
                            mode: "recurring",
                            offerId: offer.id,
                          })
                          setExpandedMode("recurring")
                        }
                      }
                      className={`w-full rounded-xl border bg-white p-4 text-left transition-all ${
                        selected ? "border-violet-600 bg-violet-50" : "hover:border-gray-300"
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-gray-900">{offer.label}</p>
                            <Badge className="border-0" style={accentBadgeStyle}>
                              Save {offer.discountPercent}%
                            </Badge>
                          </div>
                          <p className="text-sm text-gray-500">{offer.description}</p>
                          <p className="text-xs text-gray-400 mt-1">{describeSubscriptionCadence(offer)}</p>
                        </div>
                        <p className="font-semibold text-gray-900">
                          {formatPrice(offerPrice)}
                          <span className="text-sm font-normal text-gray-500">
                            /{offer.intervalCount > 1 ? `${offer.intervalCount} ` : ""}
                            {offer.billingInterval}
                            {offer.intervalCount > 1 ? "s" : ""}
                          </span>
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {flow.enabledModes.includes("pack") && packOffers.length > 0 ? (
          <div className="space-y-3">
            <button
              onClick={() => {
                onChoose({
                  mode: "pack",
                  offerId: selectedPackOffer?.id ?? packOffers[0]?.id ?? null,
                  packSize: selectedPackOffer && "packSize" in selectedPackOffer ? selectedPackOffer.packSize : packOffers[0]?.packSize,
                })
                setExpandedMode(packOffers.length > 1 ? "pack" : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "pack" ? "border-violet-600 bg-violet-50" : "hover:border-gray-300"
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "pack" ? "bg-violet-600 text-white" : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-gray-900">{packOffers.length > 1 ? "Class Pack" : selectedPackOffer?.label ?? packOffers[0]?.label}</p>
                      <Badge className="border-0" style={accentBadgeStyle}>
                        {packOffers.length > 1 ? `Up to ${maxPackDiscount}% off` : `${selectedPackOffer?.discountPercent ?? packOffers[0]?.discountPercent ?? 0}% off`}
                      </Badge>
                    </div>
                    <p className="text-sm text-gray-500">
                      {packOffers.length > 1 ? "Buy classes in bulk & save" : selectedPackOffer?.description ?? packOffers[0]?.description}
                    </p>
                  </div>
                </div>
                {packOffers.length > 1 ? (
                  <p className="text-sm text-violet-600 font-medium">Choose size →</p>
                ) : (
                  <p className="font-semibold text-gray-900">
                    {formatPrice(
                      calculateBookingFlowPrice({
                        basePrice,
                        bookingType: "pack",
                        flow,
                        offerId: selectedPackOffer?.id ?? packOffers[0]?.id ?? null,
                      })
                    )}
                  </p>
                )}
              </div>
            </button>

            {expandedMode === "pack" ? (
              <div className="rounded-xl bg-white p-3">
                <div className={`grid gap-3 ${packOffers.length >= 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2"}`}>
                  {packOffers.map((offer) => {
                    const selected = selectedOfferId === offer.id
                    return (
                      <button
                        key={offer.id}
                        onClick={() =>
                          {
                            onChoose({
                              mode: "pack",
                              offerId: offer.id,
                              packSize: offer.packSize,
                            })
                            setExpandedMode("pack")
                          }
                        }
                        className={`p-3 rounded-lg border text-center transition-all ${
                          selected ? "border-violet-600 bg-white" : "hover:border-gray-300"
                        }`}
                      >
                        <p className="font-bold text-gray-900">{offer.packSize}</p>
                        <p className="text-xs text-gray-500">classes</p>
                        <p className="text-xs text-emerald-600">{offer.discountPercent}% off</p>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
