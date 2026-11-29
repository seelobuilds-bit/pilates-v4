"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ClassBookingFlowOverrideEditor } from "@/components/studio/class-booking-flow-override-editor"
import { ClassEventSettingsFields } from "@/components/studio/class-event-settings-fields"
import { ClassTypeBasicsFields } from "@/components/studio/class-type-basics-fields"
import { ClassWhoCanBookPanel } from "@/components/studio/class-who-can-book-panel"
import { NO_CLASS_ACCESS_RULES, type ClassAccessRules } from "@/lib/class-access-rules"
import { buildClassBookingFlowConfigForSave } from "@/lib/class-who-can-book"
import {
  type ClassBookingFlowOverride,
  type StudioBookingFlowConfig,
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  parseStudioBookingFlowConfig,
  resolveEventPricesByLocation,
} from "@/lib/booking-flow-config"
import { NOT_AN_EVENT, serializeClassEventSettings, type ClassEventSettings } from "@/lib/class-event-settings"
import { inferLocationCurrency } from "@/lib/location-currency"
import {
  ClassTypeFormColumns,
  ClassTypeFormFooter,
  ClassTypeFormHeader,
  ClassTypeFormPage,
  ClassTypeFormSection,
} from "@/components/studio/class-type-form-shell"
import { getCurrencySymbol } from "@/lib/utils"

type LocationOption = {
  id: string
  name: string
  isActive: boolean
  city?: string | null
  state?: string | null
  zipCode?: string | null
  timezone?: string | null
  currency?: string | null
}

export default function NewClassTypePage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // "Add event or pop-up" on the Classes page opens this form with the event tick already on.
  const startsAsEvent = searchParams.get("kind") === "event"
  const [loading, setLoading] = useState(false)
  const [eventSettings, setEventSettings] = useState<ClassEventSettings>(
    startsAsEvent ? { ...NOT_AN_EVENT, isEvent: true } : NOT_AN_EVENT
  )
  const [currency, setCurrency] = useState("usd")
  const [studioBookingFlow, setStudioBookingFlow] = useState<StudioBookingFlowConfig>(
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
  )
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [useBookingFlowOverride, setUseBookingFlowOverride] = useState(false)
  const [bookingFlowOverride, setBookingFlowOverride] = useState<ClassBookingFlowOverride | null>(null)
  const [accessRules, setAccessRules] = useState<ClassAccessRules>(NO_CLASS_ACCESS_RULES)
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    duration: "60",
    capacity: "10",
    price: "30"
  })

  useEffect(() => {
    async function fetchSetupData() {
      try {
        const [settingsRes, locationsRes, paymentRoutesRes] = await Promise.all([
          fetch("/api/studio/settings"),
          fetch("/api/studio/locations"),
          fetch("/api/studio/payment-providers/routes"),
        ])
        if (!settingsRes.ok) return
        const data = await settingsRes.json()
        const defaultCurrency = typeof data?.stripeCurrency === "string" ? data.stripeCurrency.toLowerCase() : "usd"
        if (typeof data?.stripeCurrency === "string") {
          setCurrency(defaultCurrency)
        }
        setStudioBookingFlow(
          parseStudioBookingFlowConfig(
            data?.appConfig?.bookingFlowConfig ?? DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
          )
        )
        const paymentRoutesData = paymentRoutesRes.ok ? await paymentRoutesRes.json() : null
        const currencyByLocationId = new Map<string, string>()
        if (Array.isArray(paymentRoutesData?.routes)) {
          for (const route of paymentRoutesData.routes) {
            if (!route?.locationId || !route?.currency || route.purpose !== "ON_SESSION" || route.status !== "ACTIVE") continue
            currencyByLocationId.set(String(route.locationId), String(route.currency).toLowerCase())
          }
        }
        const locationsData = locationsRes.ok ? await locationsRes.json() : null
        if (Array.isArray(locationsData)) {
          setLocations(
            locationsData
              .filter((location: LocationOption) => location?.id && location?.name && location.isActive !== false)
              .map((location: LocationOption) => ({
                ...location,
                currency: currencyByLocationId.get(location.id) || inferLocationCurrency(location, defaultCurrency),
              }))
          )
        }
      } catch (error) {
        console.error("Failed to load class setup data:", error)
      }
    }

    void fetchSetupData()
  }, [])

  const currencySymbol = getCurrencySymbol(currency)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    try {
      const res = await fetch("/api/studio/class-types", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formData.name,
          description: formData.description,
          duration: parseInt(formData.duration),
          capacity: parseInt(formData.capacity),
          price: parseFloat(formData.price),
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
        alert(data.error || "Failed to create class type")
      }
    } catch (error) {
      console.error("Error:", error)
      alert("Failed to create class type")
    } finally {
      setLoading(false)
    }
  }

  // The event price customers would pay at each location (as the unsaved form stands).
  const eventPrices = eventSettings.isEvent
    ? resolveEventPricesByLocation({
        basePrice: Number(formData.price || 0),
        studioConfig: studioBookingFlow,
        classOverride: useBookingFlowOverride ? bookingFlowOverride : null,
        locations,
      }).map((entry) => ({ locationName: entry.locationName, price: entry.price, currency: entry.currency || currency }))
    : []
  const backHref = eventSettings.isEvent ? "/studio/classes?view=events" : "/studio/classes"

  return (
    <ClassTypeFormPage>
      <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
        <ClassTypeFormHeader
          backHref={backHref}
          backLabel="Back to Classes"
          title={eventSettings.isEvent ? "Add event or pop-up" : "Add class"}
          subtitle={
            eventSettings.isEvent
              ? "Set it up here, then add its dates on the schedule to get booking links."
              : "Set it up here, then add it to the schedule."
          }
        />

        <ClassTypeFormColumns
          left={
            <ClassTypeFormSection
              title="Details"
              description={eventSettings.isEvent ? "What customers see when they book it." : "What customers see on your booking page."}
            >
              <div className="space-y-5">
                <ClassTypeBasicsFields
                  value={formData}
                  onChange={setFormData}
                  currencySymbol={currencySymbol}
                  eventSettings={eventSettings}
                  onEventSettingsChange={setEventSettings}
                />
                <ClassEventSettingsFields value={eventSettings} onChange={setEventSettings} prices={eventPrices} />
              </div>
            </ClassTypeFormSection>
          }
          right={
            /* "Who can book and how" (offers' panel); the class's own prices sit under its "More options". */
            <section data-slot="who-can-book" aria-label="Who can book and how">
              <Card className="rounded-2xl border border-gray-200 shadow-sm">
                <CardContent className="p-4 sm:p-6">
                  <ClassWhoCanBookPanel
                    access={accessRules}
                    onAccessChange={setAccessRules}
                    event={eventSettings}
                    studioFlow={studioBookingFlow}
                    disabled={loading}
                    ownPricesOn={useBookingFlowOverride}
                  >
                    <ClassBookingFlowOverrideEditor
                      studioFlow={studioBookingFlow}
                      useOverride={useBookingFlowOverride}
                      value={bookingFlowOverride}
                      locations={locations}
                      basePrice={Number(formData.price || 0)}
                      defaultCurrency={currency}
                      disabled={loading}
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
          }
        />

        <ClassTypeFormFooter>
          <Link href={backHref}>
            <Button type="button" variant="outline">Cancel</Button>
          </Link>
          <Button type="submit" className="bg-violet-600 hover:bg-violet-700" disabled={loading}>
            {loading ? "Creating..." : eventSettings.isEvent ? "Create event" : "Create class"}
          </Button>
        </ClassTypeFormFooter>
      </form>
    </ClassTypeFormPage>
  )
}
