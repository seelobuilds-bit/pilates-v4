"use client"

import { useEffect, useState } from "react"
import type React from "react"
import { Badge } from "@/components/ui/badge"
import {
  type BookingFlowMode,
  type BookingFlowIntroOffer,
  type BookingFlowPackOffer,
  type BookingFlowSubscriptionOffer,
  type StudioNormalBookingFlow,
  calculateBookingFlowPrice,
  describeSubscriptionCadence,
  resolveBookingFlowOffer,
} from "@/lib/booking-flow-config"
import {
  calculateIntroSavingPercent,
  calculatePackSavingPercent,
  calculateSingleBookingPrice,
  calculateSubscriptionSavingPercent,
  formatSavingLabel,
} from "@/lib/booking-flow-savings"
import { eventPriceLine } from "@/lib/class-event-settings"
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
  primaryColor,
  hasUsableBookingCredits = false,
  creditsOnly = false,
  reservedClassCount = 1,
  getTotalPrice,
  eventName = null,
  notice = null,
}: {
  flow: StudioNormalBookingFlow
  bookingType: BookingFlowMode
  selectedOfferId: string | null
  basePrice: number
  formatPrice: (amount: number) => string
  onChoose: (args: ChooseArgs) => void
  accentBadgeStyle: React.CSSProperties
  primaryColor: string
  hasUsableBookingCredits?: boolean
  creditsOnly?: boolean
  reservedClassCount?: number
  getTotalPrice?: (mode: BookingFlowMode, offerId: string | null, packSize?: number) => number
  /** Event checkout: the single price is shown as the event itself, not "Drop-in Class". */
  eventName?: string | null
  /** A short line above the options, for example "New customers only". */
  notice?: string | null
}) {
  const [expandedMode, setExpandedMode] = useState<BookingFlowMode | null>(null)
  const singleOffers = flow.singleOffers
  const subscriptionOffers = flow.subscriptionOffers
  const packOffers = flow.packOffers
  const introOffers = flow.introOffers

  useEffect(() => {
    if (
      bookingType === "intro" &&
      flow.enabledModes.includes("intro") &&
      introOffers.length > 1
    ) {
      setExpandedMode("intro")
      return
    }
    if (
      bookingType === "single" &&
      flow.enabledModes.includes("single") &&
      singleOffers.length > 1
    ) {
      setExpandedMode("single")
      return
    }
    if (
      bookingType === "recurring" &&
      flow.enabledModes.includes("recurring") &&
      subscriptionOffers.length > 1
    ) {
      setExpandedMode("recurring")
      return
    }
    if (
      bookingType === "pack" &&
      flow.enabledModes.includes("pack") &&
      packOffers.length > 1
    ) {
      setExpandedMode("pack")
      return
    }
    if (expandedMode === "single" && (!flow.enabledModes.includes("single") || singleOffers.length <= 1)) {
      setExpandedMode(null)
      return
    }
    if (expandedMode === "intro" && (!flow.enabledModes.includes("intro") || introOffers.length <= 1)) {
      setExpandedMode(null)
      return
    }
    if (expandedMode === "recurring" && (!flow.enabledModes.includes("recurring") || subscriptionOffers.length <= 1)) {
      setExpandedMode(null)
      return
    }
    if (expandedMode === "pack" && (!flow.enabledModes.includes("pack") || packOffers.length <= 1)) {
      setExpandedMode(null)
    }
  }, [
    bookingType,
    expandedMode,
    flow.enabledModes.join("|"),
    singleOffers.length,
    subscriptionOffers.length,
    packOffers.length,
    introOffers.length,
  ])

  const selectedIntroOfferRaw = resolveBookingFlowOffer(
    flow,
    "intro",
    bookingType === "intro" ? selectedOfferId : flow.defaultSelection.mode === "intro" ? flow.defaultSelection.offerId : null
  )
  const selectedIntroOffer: BookingFlowIntroOffer | null =
    selectedIntroOfferRaw && "packSize" in selectedIntroOfferRaw ? selectedIntroOfferRaw as BookingFlowIntroOffer : null

  const selectedSingleOffer = resolveBookingFlowOffer(
    flow,
    "single",
    bookingType === "single" ? selectedOfferId : flow.defaultSelection.mode === "single" ? flow.defaultSelection.offerId : null
  )
  const normalizedSingleOffer =
    selectedSingleOffer && "pricingMode" in selectedSingleOffer ? selectedSingleOffer : null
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
    selectedPackOfferRaw && "autoRenewEnabled" in selectedPackOfferRaw ? selectedPackOfferRaw as BookingFlowPackOffer : null

  const selectedSinglePrice = calculateSingleBookingPrice({ basePrice, flow, offerId: selectedSingleOffer?.id })
  const subscriptionSavings = subscriptionOffers.map((offer) =>
    calculateSubscriptionSavingPercent({ basePrice, flow, offer, singlePrice: selectedSinglePrice })
  )
  const packSavings = packOffers.map((offer) =>
    calculatePackSavingPercent({ basePrice, flow, offer, singlePrice: selectedSinglePrice })
  )
  const introSavings = introOffers.map((offer) =>
    calculateIntroSavingPercent({ basePrice, flow, offer, singlePrice: selectedSinglePrice })
  )
  const maxSubscriptionSaving = subscriptionSavings.reduce((max, value) => Math.max(max, value), 0)
  const maxPackSaving = packSavings.reduce((max, value) => Math.max(max, value), 0)
  const maxIntroSaving = introSavings.reduce((max, value) => Math.max(max, value), 0)
  const isMultiClassSelection = !creditsOnly && reservedClassCount > 1
  const displayPrice = (mode: BookingFlowMode, offerId: string | null, fallback: number, packSize?: number) =>
    formatPrice(getTotalPrice ? getTotalPrice(mode, offerId, packSize) : fallback)
  const showAsEvent = Boolean(eventName) && !creditsOnly && !hasUsableBookingCredits
  const singleHeadline =
    creditsOnly
      ? "Class Credits"
      : hasUsableBookingCredits
        ? "Use Credits"
      : showAsEvent
        ? (eventName as string)
      : isMultiClassSelection
        ? "Drop-in Classes"
      : normalizedSingleOffer?.pricingMode === "classPrice" &&
        !normalizedSingleOffer.fixedPrice &&
        (!normalizedSingleOffer.discountPercent || normalizedSingleOffer.discountPercent === 0)
        ? "Drop-in Class"
        : normalizedSingleOffer?.label ?? "Single Session"
  const singleDescription =
    creditsOnly
      ? "Choose one or more class credits to use later."
      : hasUsableBookingCredits
        ? "Apply your available credits to this booking."
      : showAsEvent
        ? eventPriceLine(formatPrice(selectedSinglePrice))
      : isMultiClassSelection
        ? "Pay for just these classes"
      : normalizedSingleOffer?.pricingMode === "classPrice" &&
        !normalizedSingleOffer.fixedPrice &&
        (!normalizedSingleOffer.discountPercent || normalizedSingleOffer.discountPercent === 0)
        ? "Pay for just this class"
        : normalizedSingleOffer?.description ?? "Book this class as a one-off drop-in."
  return (
    <div className="mb-6">
      {notice ? (
        <p className="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700" data-testid="booking-plan-notice">
          {notice}
        </p>
      ) : null}
      <p className="text-sm font-medium text-gray-700 mb-3">{creditsOnly ? "Choose What To Buy" : "Choose Your Plan"}</p>
      <div className="space-y-3">
        {flow.enabledModes.includes("intro") && introOffers.length > 0 ? (
          <div className="space-y-3">
            <button
              onClick={() => {
                onChoose({
                  mode: "intro",
                  offerId: selectedIntroOffer?.id ?? introOffers[0]?.id ?? null,
                  packSize: selectedIntroOffer?.packSize ?? introOffers[0]?.packSize,
                })
                setExpandedMode(introOffers.length > 1 ? (expandedMode === "intro" ? null : "intro") : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "intro" ? "border-2 shadow-sm" : "border-gray-300 bg-white hover:border-gray-500 hover:shadow-sm"
              }`}
              style={
                bookingType === "intro"
                  ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` }
                  : undefined
              }
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "intro" ? "text-white" : "bg-gray-100 text-gray-600"
                    }`}
                    style={bookingType === "intro" ? { backgroundColor: primaryColor } : undefined}
                  >
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-gray-900">{introOffers.length > 1 ? "Intro Offer" : selectedIntroOffer?.label ?? introOffers[0]?.label}</p>
                      <Badge className="border-0" style={accentBadgeStyle}>
                        {introOffers.length > 1
                          ? formatSavingLabel(maxIntroSaving, "Save up to")
                          : selectedIntroOffer
                            ? formatSavingLabel(
                                calculateIntroSavingPercent({
                                  basePrice,
                                  flow,
                                  offer: selectedIntroOffer,
                                  singlePrice: selectedSinglePrice,
                                })
                              )
                            : "First booking"}
                      </Badge>
                    </div>
                    <p className="text-sm text-gray-500">
                      {creditsOnly
                        ? introOffers.length > 1
                          ? "Buy first-booking starter credits to use later."
                          : `Buy ${selectedIntroOffer?.packSize ?? introOffers[0]?.packSize ?? 1} starter credits to use later.`
                        : introOffers.length > 1 ? "First booking only starter credits" : selectedIntroOffer?.description ?? introOffers[0]?.description}
                    </p>
                  </div>
                </div>
                {introOffers.length > 1 ? (
                  <p className="shrink-0 self-end text-right text-sm font-medium sm:self-auto" style={{ color: primaryColor }}>Choose intro →</p>
                ) : (
                  <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">
                    {displayPrice(
                      "intro",
                      selectedIntroOffer?.id ?? introOffers[0]?.id ?? null,
                      calculateBookingFlowPrice({
                        basePrice,
                        bookingType: "intro",
                        flow,
                        offerId: selectedIntroOffer?.id ?? introOffers[0]?.id ?? null,
                      }),
                      selectedIntroOffer?.packSize ?? introOffers[0]?.packSize
                    )}
                  </p>
                )}
              </div>
            </button>

            {expandedMode === "intro" ? (
              <div className="space-y-2 rounded-xl bg-white p-3">
                {introOffers.map((offer) => {
                  const selected = selectedOfferId === offer.id
                  const offerPrice = calculateBookingFlowPrice({
                    basePrice,
                    bookingType: "intro",
                    flow,
                    offerId: offer.id,
                  })
                  return (
                    <button
                      key={offer.id}
                      onClick={() =>
                        {
                          onChoose({
                            mode: "intro",
                            offerId: offer.id,
                            packSize: offer.packSize,
                          })
                          setExpandedMode("intro")
                        }
                      }
                      className={`w-full rounded-xl border bg-white p-4 text-left transition-all ${
                        selected ? "" : "hover:border-gray-300"
                      }`}
                      style={selected ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` } : undefined}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-gray-900">{offer.label}</p>
                            <Badge className="border-0" style={accentBadgeStyle}>
                              {formatSavingLabel(
                                calculateIntroSavingPercent({
                                  basePrice,
                                  flow,
                                  offer,
                                  singlePrice: selectedSinglePrice,
                                })
                              )}
                            </Badge>
                          </div>
                          <p className="text-sm text-gray-500">
                            {creditsOnly ? `Buy ${offer.packSize} starter credits to use later.` : offer.description}
                          </p>
                          <p className="text-xs text-gray-400 mt-1">{offer.packSize} starter credits - first booking only</p>
                        </div>
                        <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">{displayPrice("intro", offer.id, offerPrice, offer.packSize)}</p>
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {flow.enabledModes.includes("single") && selectedSingleOffer ? (
          <div className="space-y-3">
            <button
              onClick={() => {
                onChoose({
                  mode: "single",
                  offerId: selectedSingleOffer.id,
                })
                setExpandedMode(singleOffers.length > 1 ? (expandedMode === "single" ? null : "single") : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "single" ? "border-2 shadow-sm" : "border-gray-300 bg-white hover:border-gray-500 hover:shadow-sm"
              }`}
              style={
                bookingType === "single"
                  ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` }
                  : undefined
              }
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "single" ? "text-white" : "bg-gray-100 text-gray-600"
                    }`}
                    style={bookingType === "single" ? { backgroundColor: primaryColor } : undefined}
                  >
                    <Calendar className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <p className="font-medium text-gray-900">{singleHeadline}</p>
                    <p className="text-sm text-gray-500">{singleDescription}</p>
                  </div>
                </div>
                {singleOffers.length > 1 ? (
                  <p className="shrink-0 self-end text-right text-sm font-medium sm:self-auto" style={{ color: primaryColor }}>Choose option →</p>
                ) : (
                  <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">
                    {displayPrice(
                      "single",
                      selectedSingleOffer.id,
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
                        selected ? "" : "hover:border-gray-300"
                      }`}
                      style={selected ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` } : undefined}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-gray-900">{offer.label}</p>
                          <p className="text-sm text-gray-500">
                            {creditsOnly ? "Buy one class credit to use later." : offer.description}
                          </p>
                        </div>
                        <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">{displayPrice("single", offer.id, offerPrice)}</p>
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
                setExpandedMode(subscriptionOffers.length > 1 ? (expandedMode === "recurring" ? null : "recurring") : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "recurring" ? "border-2 shadow-sm" : "border-gray-300 bg-white hover:border-gray-500 hover:shadow-sm"
              }`}
              style={
                bookingType === "recurring"
                  ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` }
                  : undefined
              }
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "recurring" ? "text-white" : "bg-gray-100 text-gray-600"
                    }`}
                    style={bookingType === "recurring" ? { backgroundColor: primaryColor } : undefined}
                  >
                    <RefreshCw className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-gray-900">{selectedRecurringOffer.label}</p>
                      <Badge className="border-0" style={accentBadgeStyle}>
                        {subscriptionOffers.length > 1
                          ? formatSavingLabel(maxSubscriptionSaving, "Save up to")
                          : formatSavingLabel(
                              calculateSubscriptionSavingPercent({
                                basePrice,
                                flow,
                                offer: selectedRecurringOffer,
                                singlePrice: selectedSinglePrice,
                              })
                            )}
                      </Badge>
                    </div>
                    <p className="text-sm text-gray-500">
                      {creditsOnly
                        ? `Buy ${selectedRecurringOffer.creditsPerInterval} credit${selectedRecurringOffer.creditsPerInterval === 1 ? "" : "s"} every ${selectedRecurringOffer.intervalCount > 1 ? `${selectedRecurringOffer.intervalCount} ` : ""}${selectedRecurringOffer.billingInterval}${selectedRecurringOffer.intervalCount > 1 ? "s" : ""}.`
                        : selectedRecurringOffer.description}
                    </p>
                  </div>
                </div>
                {subscriptionOffers.length > 1 ? (
                  <p className="shrink-0 self-end text-right text-sm font-medium sm:self-auto" style={{ color: primaryColor }}>Choose option →</p>
                ) : (
                  <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">
                    {displayPrice(
                      "recurring",
                      selectedRecurringOffer.id,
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
                        selected ? "" : "hover:border-gray-300"
                      }`}
                      style={selected ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` } : undefined}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-gray-900">{offer.label}</p>
                            <Badge className="border-0" style={accentBadgeStyle}>
                              {formatSavingLabel(
                                calculateSubscriptionSavingPercent({
                                  basePrice,
                                  flow,
                                  offer,
                                  singlePrice: selectedSinglePrice,
                                })
                              )}
                            </Badge>
                          </div>
                          <p className="text-sm text-gray-500">
                            {creditsOnly
                              ? `Buy ${offer.creditsPerInterval} credit${offer.creditsPerInterval === 1 ? "" : "s"} every ${offer.intervalCount > 1 ? `${offer.intervalCount} ` : ""}${offer.billingInterval}${offer.intervalCount > 1 ? "s" : ""}.`
                              : offer.description}
                          </p>
                          <p className="text-xs text-gray-400 mt-1">{describeSubscriptionCadence(offer)}</p>
                        </div>
                        <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">
                          {displayPrice("recurring", offer.id, offerPrice)}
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
                setExpandedMode(packOffers.length > 1 ? (expandedMode === "pack" ? null : "pack") : null)
              }}
              className={`w-full p-4 border rounded-xl transition-all ${
                bookingType === "pack" ? "border-2 shadow-sm" : "border-gray-300 bg-white hover:border-gray-500 hover:shadow-sm"
              }`}
              style={
                bookingType === "pack"
                  ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` }
                  : undefined
              }
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      bookingType === "pack" ? "text-white" : "bg-gray-100 text-gray-600"
                    }`}
                    style={bookingType === "pack" ? { backgroundColor: primaryColor } : undefined}
                  >
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-gray-900">{packOffers.length > 1 ? "Class Pack" : selectedPackOffer?.label ?? packOffers[0]?.label}</p>
                      <Badge className="border-0" style={accentBadgeStyle}>
                        {packOffers.length > 1
                          ? formatSavingLabel(maxPackSaving, "Save up to")
                          : selectedPackOffer
                            ? formatSavingLabel(
                                calculatePackSavingPercent({
                                  basePrice,
                                  flow,
                                  offer: selectedPackOffer,
                                  singlePrice: selectedSinglePrice,
                                })
                              )
                            : "Fixed price"}
                      </Badge>
                    </div>
                    <p className="text-sm text-gray-500">
                      {creditsOnly
                        ? packOffers.length > 1
                          ? "Buy a bundle of credits to use later."
                          : (selectedPackOffer && "termsLabel" in selectedPackOffer ? selectedPackOffer.termsLabel : null) ??
                            packOffers[0]?.termsLabel ??
                            `Buy ${selectedPackOffer?.packSize ?? packOffers[0]?.packSize ?? 1} credits to use later.`
                        : packOffers.length > 1
                          ? "Buy classes in bulk & save"
                          : (selectedPackOffer && "termsLabel" in selectedPackOffer ? selectedPackOffer.termsLabel : null) ??
                            packOffers[0]?.termsLabel ??
                            selectedPackOffer?.description ??
                            packOffers[0]?.description}
                    </p>
                  </div>
                </div>
                {packOffers.length > 1 ? (
                  <p className="shrink-0 self-end text-right text-sm font-medium sm:self-auto" style={{ color: primaryColor }}>Choose size →</p>
                ) : (
                  <p className="shrink-0 self-end text-right font-semibold text-gray-900 sm:self-auto">
                    {displayPrice(
                      "pack",
                      selectedPackOffer?.id ?? packOffers[0]?.id ?? null,
                      calculateBookingFlowPrice({
                        basePrice,
                        bookingType: "pack",
                        flow,
                        offerId: selectedPackOffer?.id ?? packOffers[0]?.id ?? null,
                      }),
                      selectedPackOffer?.packSize ?? packOffers[0]?.packSize
                    )}
                  </p>
                )}
              </div>
            </button>

            {expandedMode === "pack" ? (
              <div className="rounded-xl bg-white p-3">
                <div className="flex gap-3">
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
                        className={`p-3 rounded-lg border text-center transition-all flex-1 min-w-0 ${
                          selected ? "" : "hover:border-gray-300"
                        }`}
                        style={selected ? { borderColor: primaryColor, backgroundColor: `${primaryColor}14` } : undefined}
                      >
                        <p className="font-bold text-gray-900">{offer.termsLabel ? "Unlimited" : offer.packSize}</p>
                        <p className="text-xs text-gray-500">{offer.termsLabel && (offer.daysFromFirstClass || offer.expiresAfterDays) ? `for ${offer.daysFromFirstClass || offer.expiresAfterDays} days` : "classes"}</p>
                        <p className="text-xs text-emerald-600">
                          {offer.termsLabel ? null : formatSavingLabel(
                            calculatePackSavingPercent({
                              basePrice,
                              flow,
                              offer,
                              singlePrice: selectedSinglePrice,
                            })
                          )}
                        </p>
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
