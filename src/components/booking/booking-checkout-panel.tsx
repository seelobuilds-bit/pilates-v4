"use client"

import type React from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BookingPlanSelector } from "@/components/booking/booking-plan-selector"
import type {
  BookingFlowMode,
  BookingFlowIntroOffer,
  BookingFlowPackOffer,
  BookingFlowSubscriptionOffer,
  StudioNormalBookingFlow,
} from "@/lib/booking-flow-config"
import { describeSubscriptionCadence } from "@/lib/booking-flow-config"
import {
  calculatePackSavingPercent,
  calculateIntroSavingPercent,
  calculateSingleBookingPrice,
  calculateSubscriptionSavingPercent,
} from "@/lib/booking-flow-savings"
import { Check, CreditCard, Minus, Plus, RefreshCw, Sparkles, Tag, X } from "lucide-react"
import { PROVIDER_RECURRING_CONSENT_TEXT } from "@/lib/payments/provider-recurring-consent"

type ChooseArgs = {
  mode: BookingFlowMode
  offerId: string | null
  packSize?: number
}

type PricingBreakdownItem = {
  label: string
  detail?: string
  amount?: string
}

type PromotionCheckout = {
  code: string
  onCodeChange: (code: string) => void
  onApply: () => void
  onRemove: () => void
  loading: boolean
  error?: string | null
  applied?: {
    code: string
    name: string
    discountAmount: string
  } | null
  disabled?: boolean
}

export function BookingCheckoutPanel({
  flow,
  bookingType,
  selectedOfferId,
  basePrice,
  formatPrice,
  accentBadgeStyle,
  primaryColor,
  hasUsableBookingCredits = false,
  accentTextStyle,
  onChoose,
  selectedSubscriptionOffer,
  recurringClassSummary,
  selectedIntroOffer,
  selectedPackOffer,
  autoRenew,
  onAutoRenewChange,
  className,
  locationName,
  dateTimeLabel,
  dateTimeValue,
  scheduleValue,
  instructorName,
  totalLabel,
  totalPrice,
  comparePrice,
  useCreditNote,
  quantity,
  maxQuantity,
  onQuantityChange,
  creditsOnly = false,
  giftPurchase = false,
  hideQuantitySelector = false,
  hideAutoRenew = false,
  paidOnce = false,
  reservedClassCount,
  getTotalPrice,
  pricingBreakdown,
  promotion,
  eventName = null,
  notice = null,
}: {
  flow: StudioNormalBookingFlow
  bookingType: BookingFlowMode
  selectedOfferId: string | null
  basePrice: number
  formatPrice: (amount: number) => string
  accentBadgeStyle: React.CSSProperties
  primaryColor: string
  hasUsableBookingCredits?: boolean
  accentTextStyle: React.CSSProperties
  onChoose: (args: ChooseArgs) => void
  selectedSubscriptionOffer: BookingFlowSubscriptionOffer | null
  recurringClassSummary: string
  selectedIntroOffer: BookingFlowIntroOffer | null
  selectedPackOffer: BookingFlowPackOffer | null
  autoRenew: boolean
  onAutoRenewChange: (checked: boolean) => void
  className: string | undefined
  locationName: string | undefined
  dateTimeLabel: string
  dateTimeValue: string
  scheduleValue?: string | null
  instructorName: string
  totalLabel: string
  totalPrice: string
  comparePrice?: string | null
  useCreditNote?: string | null
  quantity: number
  maxQuantity: number
  onQuantityChange: (quantity: number) => void
  creditsOnly?: boolean
  giftPurchase?: boolean
  hideQuantitySelector?: boolean
  // Special offers never renew, so the "Auto-renew pack: Disabled" row is only noise there.
  hideAutoRenew?: boolean
  // The studio's payment account can't take future payments yet (e.g. SumUp
  // before saved cards are approved): memberships are paid once and end.
  paidOnce?: boolean
  reservedClassCount?: number
  getTotalPrice?: (mode: BookingFlowMode, offerId: string | null, packSize?: number) => number
  pricingBreakdown?: PricingBreakdownItem[]
  promotion?: PromotionCheckout
  eventName?: string | null
  /** A short line above the plan options, for example "New customers only". */
  notice?: string | null
}) {
  const selectedSinglePrice = calculateSingleBookingPrice({ basePrice, flow })
  const selectedSubscriptionSaving = selectedSubscriptionOffer
    ? calculateSubscriptionSavingPercent({
        basePrice,
        flow,
        offer: selectedSubscriptionOffer,
        singlePrice: selectedSinglePrice,
      })
    : 0
  const selectedPackSaving = selectedPackOffer
    ? calculatePackSavingPercent({
        basePrice,
        flow,
        offer: selectedPackOffer,
        singlePrice: selectedSinglePrice,
      })
    : 0
  const selectedIntroSaving = selectedIntroOffer
    ? calculateIntroSavingPercent({
        basePrice,
        flow,
        offer: selectedIntroOffer,
        singlePrice: selectedSinglePrice,
      })
    : 0
  const selectedMembershipCreditLabel = selectedSubscriptionOffer
    ? `${selectedSubscriptionOffer.creditsPerInterval} class credit${selectedSubscriptionOffer.creditsPerInterval === 1 ? "" : "s"} per billing period`
    : recurringClassSummary
  const safeQuantity = Math.max(1, quantity)
  const bookedCreditCount = creditsOnly ? 0 : Math.max(1, reservedClassCount ?? safeQuantity)
  const remainingSubscriptionCredits = selectedSubscriptionOffer
    ? Math.max(selectedSubscriptionOffer.creditsPerInterval - bookedCreditCount, 0)
    : 0
  const remainingIntroCredits = selectedIntroOffer
    ? Math.max(selectedIntroOffer.packSize - bookedCreditCount, 0)
    : 0
  const remainingPackCredits = selectedPackOffer
    ? Math.max(selectedPackOffer.packSize - bookedCreditCount, 0)
    : 0
  const recurringConsentRequired =
    !paidOnce && (bookingType === "recurring" || (bookingType === "pack" && autoRenew))

  return (
    <Card className="border-0 shadow-none bg-transparent">
      <CardContent className="p-3 sm:p-6">
        <div className="mb-6 flex items-center gap-2">
          <CreditCard className="h-5 w-5" style={accentTextStyle} />
          <h2 className="text-lg font-semibold">{creditsOnly ? "Buy Credits" : "Complete Booking"}</h2>
        </div>

        <BookingPlanSelector
          flow={flow}
          bookingType={bookingType}
          selectedOfferId={selectedOfferId}
          basePrice={basePrice}
          formatPrice={formatPrice}
          accentBadgeStyle={accentBadgeStyle}
          primaryColor={primaryColor}
          hasUsableBookingCredits={hasUsableBookingCredits}
          onChoose={onChoose}
          creditsOnly={creditsOnly}
          reservedClassCount={reservedClassCount}
          getTotalPrice={getTotalPrice}
          eventName={eventName}
          notice={notice}
        />

        {creditsOnly && bookingType === "single" ? (
          <div className="mb-6 rounded-xl bg-white p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-gray-900">How many class credits?</p>
                <p className="text-sm text-gray-500">Priced individually at the single-credit rate.</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
                  disabled={safeQuantity <= 1}
                  onClick={() => onQuantityChange(Math.max(1, safeQuantity - 1))}
                  aria-label="Decrease class credits"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="min-w-8 text-center text-lg font-semibold text-gray-900">{safeQuantity}</span>
                <button
                  type="button"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
                  disabled={safeQuantity >= maxQuantity}
                  onClick={() => onQuantityChange(Math.min(maxQuantity, safeQuantity + 1))}
                  aria-label="Increase class credits"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
            <p className="mt-3 text-xs text-gray-500">
              For studio pack pricing or pack-specific expiry terms, choose Class Pack instead.
            </p>
          </div>
        ) : null}

        {bookingType === "recurring" && selectedSubscriptionOffer ? (
          <div className="mb-6 rounded-xl bg-white p-4">
            <div className="mb-3 flex items-center gap-2">
              <RefreshCw className="h-4 w-4" style={accentTextStyle} />
              <p className="font-medium text-gray-900">{selectedSubscriptionOffer.label}</p>
            </div>
            <div className="space-y-2 text-sm text-gray-600">
              <p className="flex items-center gap-2">
                <Check className="h-4 w-4" style={accentTextStyle} />
                {selectedMembershipCreditLabel}
              </p>
              <p className="flex items-center gap-2">
                <Check className="h-4 w-4" style={accentTextStyle} />
                {paidOnce
                  ? "Paid once for this period - it doesn't renew automatically"
                  : `Billed ${describeSubscriptionCadence(selectedSubscriptionOffer).toLowerCase()} - cancel anytime`}
              </p>
              <p className="flex items-center gap-2">
                <Check className="h-4 w-4" style={accentTextStyle} />
                Unused membership credits expire at the end of the billing period
              </p>
              <p className="flex items-center gap-2">
                <Check className="h-4 w-4" style={accentTextStyle} />
                {selectedSubscriptionSaving > 0
                  ? `${selectedSubscriptionSaving}% saving compared with single classes`
                  : "Fixed membership price"}
              </p>
            </div>
            <p className="mt-3 text-xs text-gray-500">
              {creditsOnly
                ? `${selectedSubscriptionOffer.creditsPerInterval} credit${selectedSubscriptionOffer.creditsPerInterval === 1 ? "" : "s"} will be added to your account for this billing period.`
                : `${bookedCreditCount} class${bookedCreditCount === 1 ? " will" : "es will"} be booked now, and the remaining ${remainingSubscriptionCredits} credit${remainingSubscriptionCredits === 1 ? "" : "s"} will be added to your account for future bookings in this billing period.`}
            </p>
          </div>
        ) : null}

        {bookingType === "intro" && selectedIntroOffer ? (
          <div className="mb-6 rounded-xl bg-white p-4">
            <div className="mb-3 flex items-center gap-2">
              <Sparkles className="h-4 w-4" style={accentTextStyle} />
              <p className="font-medium text-gray-900">{selectedIntroOffer.label}</p>
            </div>
            <div className="mb-4 space-y-2 text-sm text-gray-600">
              <p>{selectedIntroOffer.description}</p>
              <p>
                {selectedIntroOffer.packSize} first-time starter credits
                {selectedIntroSaving > 0
                  ? ` with a ${selectedIntroSaving}% saving compared with single classes.`
                  : " at a fixed intro price."}
              </p>
              <p>This offer is only available before your first booking.</p>
            </div>
            <p className="text-xs text-gray-500">
              {creditsOnly
                ? `All ${selectedIntroOffer.packSize} starter credit${selectedIntroOffer.packSize === 1 ? "" : "s"} will be added to your account for future bookings.`
                : `${bookedCreditCount} class${bookedCreditCount === 1 ? " will" : "es will"} be booked now, and the remaining ${remainingIntroCredits} starter credit${remainingIntroCredits === 1 ? "" : "s"} will be added to your account for future bookings.`}
              {selectedIntroOffer.expiresAfterDays
                ? ` Intro credits expire after ${selectedIntroOffer.expiresAfterDays} day${selectedIntroOffer.expiresAfterDays === 1 ? "" : "s"}.`
                : ""}
            </p>
          </div>
        ) : null}

        {bookingType === "pack" && selectedPackOffer ? (
          <div className="mb-6 rounded-xl bg-white p-4">
            <div className="mb-3 flex items-center gap-2">
              <Sparkles className="h-4 w-4" style={accentTextStyle} />
              <p className="font-medium text-gray-900">{selectedPackOffer.label}</p>
            </div>
            <div className="mb-4 space-y-2 text-sm text-gray-600">
              <p>{selectedPackOffer.description}</p>
              <p>
                {selectedPackOffer.packSize} total credits
                {selectedPackSaving > 0
                  ? ` with a ${selectedPackSaving}% saving compared with single classes.`
                  : " at a fixed pack price."}
              </p>
            </div>
            {hideAutoRenew || paidOnce ? null : (
            <div className="flex flex-col gap-3 rounded-lg border bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2 sm:items-center">
                <RefreshCw className="h-4 w-4 text-gray-400" />
                <div>
                  <p className="text-sm font-medium text-gray-900">Auto-renew pack</p>
                  <p className="text-xs text-gray-500">Automatically buy another when empty</p>
                </div>
              </div>
              {selectedPackOffer.autoRenewEnabled ? (
                <Switch
                  checked={autoRenew}
                  onCheckedChange={onAutoRenewChange}
                  className="data-[state=checked]:bg-[var(--studio-primary)] focus-visible:ring-[var(--studio-primary)]"
                  style={{ "--studio-primary": primaryColor } as React.CSSProperties}
                />
              ) : (
                <Badge variant="outline" className="rounded-full border-gray-200 text-gray-500">
                  Disabled
                </Badge>
              )}
            </div>
            )}
            <p className={`${hideAutoRenew || paidOnce ? "" : "mt-3 "}text-xs text-gray-500`}>
              {creditsOnly
                ? `All ${selectedPackOffer.packSize} credit${selectedPackOffer.packSize === 1 ? "" : "s"} will be added to your account for future bookings.`
                : `${bookedCreditCount} class${bookedCreditCount === 1 ? " will" : "es will"} be booked now, and the remaining ${remainingPackCredits} credit${remainingPackCredits === 1 ? "" : "s"} will be added to your account for future bookings.`}
              {selectedPackOffer.daysFromFirstClass
                ? ` Your ${selectedPackOffer.daysFromFirstClass} days start with your first class, one class a day.`
                : selectedPackOffer.expiresAfterDays
                  ? ` Pack credits expire after ${selectedPackOffer.expiresAfterDays} day${selectedPackOffer.expiresAfterDays === 1 ? "" : "s"}.`
                  : ""}
              {" "}Book as normal after this and your credits will apply automatically when you choose to use one.
            </p>
          </div>
        ) : null}

        {recurringConsentRequired ? (
          <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start gap-3">
              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" style={accentTextStyle} />
              <span
                id="recurring-payment-consent-description"
                className="text-sm leading-5 text-gray-700"
              >
                <strong>Future payments are included.</strong>{" "}
                By continuing, you confirm: {PROVIDER_RECURRING_CONSENT_TEXT}{" "}
                <a
                  href="/terms-of-service"
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Terms
                </a>{" "}
                and{" "}
                <a
                  href="/refund-policy"
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  refund policy
                </a>
                .
              </span>
            </div>
          </div>
        ) : null}

        <div className="border-t pt-4">
          <p className="mb-3 font-medium text-gray-900">Order Summary</p>
          <div className="space-y-2 text-sm">
            {!creditsOnly && !hideQuantitySelector ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-gray-500">Spots</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
                    disabled={safeQuantity <= 1}
                    onClick={() => onQuantityChange(Math.max(1, safeQuantity - 1))}
                    aria-label="Decrease spots"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="min-w-8 text-center font-semibold text-gray-900">{safeQuantity}</span>
                  <button
                    type="button"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
                    disabled={safeQuantity >= maxQuantity}
                    onClick={() => onQuantityChange(Math.min(maxQuantity, safeQuantity + 1))}
                    aria-label="Increase spots"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <span className="text-gray-500">{giftPurchase ? "Gift credit purchase" : creditsOnly ? "Credit purchase" : "Class"}</span>
              <span className="text-right text-gray-900">{creditsOnly ? totalLabel : className}</span>
            </div>
            {creditsOnly && bookingType === "single" ? (
              <div className="flex justify-between gap-3">
                <span className="text-gray-500">Class credits</span>
                <span className="text-right text-gray-900">{safeQuantity}</span>
              </div>
            ) : null}
            <div className="flex justify-between">
              <span className="text-gray-500">Location</span>
              <span className="text-gray-900">{locationName}</span>
            </div>
            {!creditsOnly ? (
              <div className="flex justify-between">
                <span className="text-gray-500">{dateTimeLabel}</span>
                <span className="text-gray-900">{dateTimeValue}</span>
              </div>
            ) : (
              <div className="flex justify-between gap-3">
                <span className="text-gray-500">Use</span>
                <span className="text-right text-gray-900">
                  {giftPurchase
                    ? "Recipient claims the credits and books their own classes"
                    : "Credits added to your account for later bookings"}
                </span>
              </div>
            )}
            {scheduleValue ? (
              <div className="flex justify-between">
                <span className="text-gray-500">Schedule</span>
                <span className="text-gray-900">{scheduleValue}</span>
              </div>
            ) : null}
            {bookingType === "intro" ? (
              <div className="flex justify-between">
                <span className="text-gray-500">Intro Credits</span>
                <span className="text-gray-900">{selectedIntroOffer?.packSize} classes</span>
              </div>
            ) : null}
            {bookingType === "pack" ? (
              <>
                <div className="flex justify-between">
                  <span className="text-gray-500">Pack Size</span>
                  <span className="text-gray-900">{selectedPackOffer?.packSize} classes</span>
                </div>
                {autoRenew && selectedPackOffer?.autoRenewEnabled ? (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Auto-renew</span>
                    <span style={accentTextStyle}>Enabled</span>
                  </div>
                ) : null}
              </>
            ) : null}
            {instructorName ? (
              <div className="flex justify-between">
                <span className="text-gray-500">Instructor</span>
                <span className="text-gray-900">{instructorName}</span>
              </div>
            ) : null}
            {pricingBreakdown && pricingBreakdown.length > 0 ? (
              <div className="space-y-2 rounded-xl bg-gray-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Pricing breakdown</p>
                {pricingBreakdown.map((item, index) => (
                  <div key={`${item.label}-${index}`} className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-gray-600">
                      <span className="block text-gray-900">{item.label}</span>
                      {item.detail ? <span className="block text-xs text-gray-500">{item.detail}</span> : null}
                    </span>
                    {item.amount ? <span className="shrink-0 font-medium text-gray-900">{item.amount}</span> : null}
                  </div>
                ))}
              </div>
            ) : null}
            {promotion ? (
              <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
                <div className="flex items-center gap-2 text-sm font-medium text-gray-900"><Tag className="h-4 w-4" />Discount code</div>
                {promotion.applied ? (
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-50 px-3 py-2">
                    <div className="min-w-0"><p className="font-mono text-sm font-semibold text-emerald-800">{promotion.applied.code}</p><p className="truncate text-xs text-emerald-700">{promotion.applied.name}</p></div>
                    <div className="flex items-center gap-2"><span className="text-sm font-semibold text-emerald-800">−{promotion.applied.discountAmount}</span><button type="button" onClick={promotion.onRemove} aria-label="Remove discount code" className="rounded p-1 text-emerald-800 hover:bg-emerald-100"><X className="h-4 w-4" /></button></div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input value={promotion.code} disabled={promotion.disabled || promotion.loading} onChange={(event) => promotion.onCodeChange(event.target.value.toUpperCase().replace(/\s/g, ""))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); promotion.onApply() } }} placeholder="WELCOME20" />
                    <Button type="button" variant="outline" disabled={promotion.disabled || promotion.loading || promotion.code.trim().length < 3} onClick={promotion.onApply}>{promotion.loading ? "Checking…" : "Apply"}</Button>
                  </div>
                )}
                {promotion.error ? <p className="text-xs text-red-600">{promotion.error}</p> : null}
                {promotion.disabled ? <p className="text-xs text-gray-500">Discount codes are not available for gift purchases.</p> : null}
              </div>
            ) : null}
            <div className="flex justify-between border-t pt-2">
              <span className="text-gray-500">{totalLabel}</span>
              <span className="flex items-center gap-2">
                {comparePrice ? <span className="text-gray-400 line-through">{comparePrice}</span> : null}
                <span
                  className="text-lg font-semibold"
                  style={comparePrice ? accentTextStyle : undefined}
                >
                  {totalPrice}
                </span>
              </span>
            </div>
            {useCreditNote ? (
              <p className="text-xs" style={accentTextStyle}>{useCreditNote}</p>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
