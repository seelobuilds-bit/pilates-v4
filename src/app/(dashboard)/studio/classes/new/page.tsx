"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ClassBookingFlowOverrideEditor } from "@/components/studio/class-booking-flow-override-editor"
import { ClassWhoCanBookPanel } from "@/components/studio/class-who-can-book-panel"
import { NO_CLASS_ACCESS_RULES, type ClassAccessRules } from "@/lib/class-access-rules"
import { NOT_AN_EVENT } from "@/lib/class-event-settings"
import { buildClassBookingFlowConfigForSave } from "@/lib/class-who-can-book"
import {
  type ClassBookingFlowOverride,
  type StudioBookingFlowConfig,
  DEFAULT_STUDIO_BOOKING_FLOW_CONFIG,
  parseStudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import { inferLocationCurrency } from "@/lib/location-currency"
import { ArrowLeft, Clock, Users } from "lucide-react"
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
  const [loading, setLoading] = useState(false)
  const [currency, setCurrency] = useState("usd")
  const [studioBookingFlow, setStudioBookingFlow] = useState<StudioBookingFlowConfig>(
    DEFAULT_STUDIO_BOOKING_FLOW_CONFIG
  )
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [useBookingFlowOverride, setUseBookingFlowOverride] = useState(false)
  const [accessRules, setAccessRules] = useState<ClassAccessRules>(NO_CLASS_ACCESS_RULES)
  const [bookingFlowOverride, setBookingFlowOverride] = useState<ClassBookingFlowOverride | null>(null)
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
            override: useBookingFlowOverride && bookingFlowOverride ? { ...bookingFlowOverride } : null,
            event: null,
            access: accessRules,
          }),
        })
      })

      if (res.ok) {
        router.push("/studio/classes")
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

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:px-8 lg:py-8">
      {/* Header */}
      <div className="mb-6 sm:mb-8">
        <Link href="/studio/classes" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Classes
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Add Class Type</h1>
        <p className="text-gray-500 mt-1">Create a new class type for your studio</p>
      </div>

      <Card className="border-0 shadow-sm max-w-xl">
        <CardContent className="p-4 sm:p-6">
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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

            {/* Actions */}
            <section data-slot="who-can-book">
              <ClassWhoCanBookPanel
                access={accessRules}
                onAccessChange={setAccessRules}
                event={NOT_AN_EVENT}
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
            </section>

            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end sm:pt-4">
              <Link href="/studio/classes" className="w-full sm:w-auto">
                <Button type="button" variant="outline" className="w-full sm:w-auto">Cancel</Button>
              </Link>
              <Button 
                type="submit" 
                className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                disabled={loading}
              >
                {loading ? "Creating..." : "Create Class Type"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
