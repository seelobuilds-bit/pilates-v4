"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { Switch } from "@/components/ui/switch"
import type { ClassAccessRules } from "@/lib/class-access-rules"
import type { StudioBookingFlowConfig } from "@/lib/booking-flow-config"
import { describeWhoCanBook, offersCoveringClass, type EventTicksForPanel, type OfferCoveringClass } from "@/lib/class-who-can-book"
import { MoreOptions } from "@/components/studio/offers/more-options"

// Classes > a class > "Who can book and how" (balance push, 29 Nov 2026): quick switches right where
// the class is made, so nobody has to make the class and then go somewhere else. Each switch is a
// rule the booking page, apps and checkout already follow; this panel only reads and sets them.
// It sits in the class type form's <section data-slot="who-can-book">.

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:gap-4">
      <p className="w-56 shrink-0 text-sm font-medium text-gray-900">{label}</p>
      <div className="min-w-0 text-sm text-gray-600">{children}</div>
    </div>
  )
}

function OfferNames({ items, href, empty }: { items: OfferCoveringClass[]; href: string; empty: string }) {
  if (items.length === 0) return <span className="text-gray-500">{empty}</span>
  return (
    <span>
      {items.slice(0, 6).map((item, index) => (
        <span key={item.id}>
          {index > 0 ? ", " : ""}
          <Link href={href} className="font-medium text-gray-900 underline">{item.name}</Link>
        </span>
      ))}
      {items.length > 6 ? ` and ${items.length - 6} more` : ""}
    </span>
  )
}

export function ClassWhoCanBookPanel({
  access,
  onAccessChange,
  event,
  studioFlow,
  classTypeId = null,
  disabled = false,
  ownPricesOn = false,
  children,
}: {
  access: ClassAccessRules
  onAccessChange: (next: ClassAccessRules) => void
  /** The event ticks as they are set on the form right now (set with the event ticks themselves). */
  event: EventTicksForPanel
  studioFlow: StudioBookingFlowConfig
  /** The class being edited; absent while a new class is being made. */
  classTypeId?: string | null
  disabled?: boolean
  /** Whether this class already has its own prices, so "More options" opens by itself. */
  ownPricesOn?: boolean
  /** The class's own prices editor, folded under "More options". */
  children?: ReactNode
}) {
  const [covering, setCovering] = useState<ReturnType<typeof offersCoveringClass> | null>(null)
  const welcomeOfferOn = studioFlow.normal.enabledModes.includes("intro") && studioFlow.normal.introOffers.length > 0
  const hiddenFromCustomers = classTypeId ? studioFlow.normal.hiddenClassTypeIds.includes(classTypeId) : false

  useEffect(() => {
    if (!classTypeId) return
    let active = true
    // Owners only: for anyone else these two lists aren't shown.
    Promise.all([
      fetch("/api/studio/offers", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).catch(() => null),
      fetch("/api/studio/promotions", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).catch(() => null),
    ]).then(([offers, promotions]) => {
      if (!active || (!offers && !promotions)) return
      setCovering(
        offersCoveringClass({
          classTypeId,
          isEvent: event.isEvent,
          specialOffers: Array.isArray(offers?.offers) ? offers.offers : [],
          codes: Array.isArray(promotions?.promotions) ? promotions.promotions : [],
        })
      )
    })
    return () => {
      active = false
    }
  }, [classTypeId, event.isEvent])

  return (
    <div className="space-y-5" data-testid="who-can-book-panel">
      <div>
        <h3 className="text-base font-semibold text-gray-900">Who can book and how</h3>
        <p className="mt-1 text-sm text-gray-600" data-testid="who-can-book-summary">
          {describeWhoCanBook({ event, access, welcomeOfferOn })}
        </p>
      </div>

      {event.isEvent ? (
        <p className="rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-700">
          This class is ticked as an event, so it&apos;s sold on its own at its own price. To let credits pay for it, or to make it a
          normal class again, use the event switches in Details.
        </p>
      ) : null}

      <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 px-4">
        {event.isEvent ? null : (
          <label className={`flex items-start justify-between gap-4 py-4 ${welcomeOfferOn ? "" : "opacity-60"}`}>
            <span>
              <span className="block text-sm font-medium text-gray-900">New people can buy the welcome offer with this class</span>
              <span className="block text-sm text-gray-500">
                {welcomeOfferOn
                  ? "Off: the welcome offer isn't shown when someone books this class. Credits they already hold can still pay for it."
                  : "Your welcome offer is switched off at the moment, so it isn't sold with any class."}
              </span>
            </span>
            <Switch
              checked={!access.noIntroOffer}
              disabled={disabled}
              data-testid="who-can-book-welcome-offer"
              aria-label="New people can buy the welcome offer with this class"
              onCheckedChange={(checked) => onAccessChange({ ...access, noIntroOffer: !checked })}
            />
          </label>
        )}
        <label className="flex items-start justify-between gap-4 py-4">
          <span>
            <span className="block text-sm font-medium text-gray-900">New customers only</span>
            <span className="block text-sm text-gray-500">
              Only people who have never booked a class with you can book it (cancelled bookings don&apos;t count). Your team can still add anyone.
            </span>
          </span>
          <Switch
            checked={access.newCustomersOnly}
            disabled={disabled}
            data-testid="who-can-book-new-customers"
            aria-label="New customers only"
            onCheckedChange={(newCustomersOnly) => onAccessChange({ ...access, newCustomersOnly })}
          />
        </label>
      </div>

      <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 px-4">
        <Fact label="Members and pack holders">
          {event.isEvent
            ? event.creditsCanPay
              ? "Can use a class credit for a place, or pay the event price."
              : "Pay the event price like everyone else. Their credits can't be used."
            : "Book it with their class credits, like any class."}
        </Fact>
        <Fact label="On your booking page and app">
          {event.isEvent ? (
            event.showOnBookingPage ? "Shown, and in your events box." : "Only in your events box and through its own link."
          ) : hiddenFromCustomers ? (
            <>
              Hidden from customers.{" "}
              <Link href="/studio/booking-flow" className="font-medium text-gray-900 underline">Change what customers see</Link>
            </>
          ) : (
            "Shown."
          )}
        </Fact>
        {classTypeId && covering ? (
          <>
            {event.isEvent ? null : (
              <Fact label="Special offers that include it">
                <OfferNames items={covering.specialOffers} href="/studio/marketing?tab=offers&section=links" empty="None live at the moment." />
              </Fact>
            )}
            <Fact label="Discount codes that work on it">
              <OfferNames items={covering.codes} href="/studio/marketing?tab=offers&section=codes" empty="None active at the moment." />
            </Fact>
          </>
        ) : null}
      </div>

      {children ? (
        <MoreOptions
          label="More options"
          hint="Give this class its own prices and ways to buy"
          startOpen={ownPricesOn}
          testId="who-can-book-more"
        >
          {children}
        </MoreOptions>
      ) : null}
    </div>
  )
}
