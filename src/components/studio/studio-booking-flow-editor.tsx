"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  BOOKING_FLOW_MODES,
  type BookingFlowIntroOffer,
  type BookingFlowLocationOverride,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type BookingFlowSingleOffer,
  type BookingFlowSubscriptionOffer,
  type StudioBookingFlowConfig,
  parseStudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import { applyIntroOfferChangeEverywhere } from "@/lib/welcome-offer-config"
import { Plus, Trash2 } from "lucide-react"

type LocationPriceOption = {
  id: string
  name: string
  currency?: string | null
}

type VisibilityOption = {
  id: string
  name: string
  isActive?: boolean
}

function createId(prefix: string) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

function modeLabel(mode: BookingFlowMode) {
  if (mode === "intro") return "Intro offer"
  if (mode === "single") return "Single session"
  if (mode === "recurring") return "Membership"
  return "Class pack"
}

function moneyInputValue(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : ""
}

function parseMoneyInput(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) return undefined
  return Math.round(parsed * 100) / 100
}

function optionalPositiveIntInput(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined
  return Math.round(parsed)
}

function bookingWindowInput(value: string) {
  const parsed = optionalPositiveIntInput(value)
  if (parsed === undefined) return undefined
  if (parsed === null) return 14
  return Math.max(1, Math.min(365, parsed))
}

function BookingWindowInput(props: {
  id: string
  value: number
  minValue?: number
  disabled?: boolean
  onCommit: (value: number) => void
}) {
  const { id, value, minValue = 1, disabled, onCommit } = props
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  return (
    <Input
      id={id}
      type="number"
      min={minValue}
      max={365}
      step="1"
      value={draft}
      disabled={disabled}
      onChange={(event) => {
        const nextDraft = event.target.value
        if (!/^\d*$/.test(nextDraft)) return
        setDraft(nextDraft)
        if (!nextDraft.trim()) return

        const parsed = bookingWindowInput(nextDraft)
        if (parsed === undefined) return
        onCommit(Math.max(minValue, parsed))
      }}
      onBlur={() => {
        if (!draft.trim()) {
          setDraft(String(value))
          return
        }

        const parsed = bookingWindowInput(draft)
        if (parsed === undefined) {
          setDraft(String(value))
          return
        }
        const nextValue = Math.max(minValue, parsed)
        setDraft(String(nextValue))
        onCommit(nextValue)
      }}
      className="max-w-32"
    />
  )
}

function commitFlow(next: StudioBookingFlowConfig, onChange: (value: StudioBookingFlowConfig) => void) {
  onChange(parseStudioBookingFlowConfig(next))
}

export function StudioBookingFlowEditor(props: {
  value: StudioBookingFlowConfig
  disabled?: boolean
  accentColor?: string
  locations?: LocationPriceOption[]
  classTypes?: VisibilityOption[]
  teachers?: VisibilityOption[]
  defaultCurrency?: string
  onChange: (value: StudioBookingFlowConfig) => void
}) {
  const {
    value,
    disabled,
    accentColor = "#e3120b",
    locations = [],
    classTypes = [],
    teachers = [],
    defaultCurrency = "usd",
    onChange,
  } = props

  const setNormal = (updater: (normal: StudioBookingFlowConfig["normal"]) => StudioBookingFlowConfig["normal"]) => {
    commitFlow(
      {
        ...value,
        normal: updater(value.normal),
      },
      onChange
    )
  }

  const setVault = (updater: (vault: StudioBookingFlowConfig["vault"]) => StudioBookingFlowConfig["vault"]) => {
    commitFlow(
      {
        ...value,
        vault: updater(value.vault),
      },
      onChange
    )
  }

  const setDefaultSelection = (mode: BookingFlowMode, offerId: string | null) => {
    setNormal((normal) => ({
      ...normal,
      defaultSelection: { mode, offerId },
      defaultMode: mode,
      locationOverrides: normal.locationOverrides?.map((override) => ({
        ...override,
        defaultSelection: { mode, offerId },
        defaultMode: mode,
      })),
    }))
  }

  const toggleMode = (mode: BookingFlowMode, checked: boolean) => {
    setNormal((normal) => {
      const enabledModes = checked
        ? Array.from(new Set([...normal.enabledModes, mode]))
        : normal.enabledModes.filter((entry) => entry !== mode)
      const safeModes = enabledModes.length > 0 ? enabledModes : [mode]
      const defaultMode = safeModes.includes(normal.defaultSelection.mode)
        ? normal.defaultSelection.mode
        : safeModes[0]
      const defaultOfferId =
        defaultMode === "intro"
          ? normal.introOffers[0]?.id ?? null
        : defaultMode === "single"
          ? normal.singleOffers[0]?.id ?? null
          : defaultMode === "recurring"
            ? normal.subscriptionOffers[0]?.id ?? null
            : normal.packOffers[0]?.id ?? null

      return {
        ...normal,
        enabledModes: safeModes,
        defaultMode,
        defaultSelection: {
          mode: defaultMode,
          offerId: defaultOfferId,
        },
        locationOverrides: normal.locationOverrides?.map((override) => ({
          ...override,
          enabledModes: checked
            ? Array.from(new Set([...(override.enabledModes || normal.enabledModes), mode]))
            : (override.enabledModes || normal.enabledModes).filter((entry) => entry !== mode),
          defaultMode:
            override.defaultMode && safeModes.includes(override.defaultMode)
              ? override.defaultMode
              : defaultMode,
          defaultSelection:
            override.defaultSelection && safeModes.includes(override.defaultSelection.mode)
              ? override.defaultSelection
              : { mode: defaultMode, offerId: defaultOfferId },
        })),
      }
    })
  }

  const updateSingleOffer = (offerId: string, patch: Partial<BookingFlowSingleOffer>) => {
    setNormal((normal) => ({
      ...normal,
      singleOffers: normal.singleOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
    }))
  }

  // Name, credits, days and description also reach each location's saved copy (prices stay per
  // location), the same as the welcome offer in Marketing > Offers.
  const updateIntroOffer = (offerId: string, patch: Partial<BookingFlowIntroOffer>) => {
    setNormal((normal) => applyIntroOfferChangeEverywhere(normal, offerId, patch))
  }

  const updateSubscriptionOffer = (offerId: string, patch: Partial<BookingFlowSubscriptionOffer>) => {
    setNormal((normal) => ({
      ...normal,
      subscriptionOffers: normal.subscriptionOffers.map((offer) =>
        offer.id === offerId ? { ...offer, ...patch } : offer
      ),
    }))
  }

  const updatePackOffer = (offerId: string, patch: Partial<BookingFlowPackOffer>) => {
    setNormal((normal) => ({
      ...normal,
      packOffers: normal.packOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
    }))
  }

  const getLocationOverride = (location: LocationPriceOption) =>
    value.normal.locationOverrides?.find((override) =>
      (override.locationId && override.locationId === location.id) ||
      (!override.locationId && override.locationName === location.name)
    ) || null

  const setLocationOverride = (
    location: LocationPriceOption,
    updater: (override: BookingFlowLocationOverride) => BookingFlowLocationOverride
  ) => {
    setNormal((normal) => {
      const existing = normal.locationOverrides?.find((override) =>
        (override.locationId && override.locationId === location.id) ||
        (!override.locationId && override.locationName === location.name)
      )
      const baseOverride: BookingFlowLocationOverride = existing || {
        locationId: location.id,
        locationName: location.name,
        enabledModes: normal.enabledModes,
        defaultMode: normal.defaultMode,
        defaultSelection: normal.defaultSelection,
        introOffers: normal.introOffers,
        singleOffers: normal.singleOffers,
        subscriptionOffers: normal.subscriptionOffers,
        packOffers: normal.packOffers,
      }
      const nextOverride = updater({
        ...baseOverride,
        locationId: location.id,
        locationName: location.name,
      })

      return {
        ...normal,
        locationOverrides: [
          ...(normal.locationOverrides || []).filter((override) =>
            override.locationId
              ? override.locationId !== location.id
              : override.locationName !== location.name
          ),
          nextOverride,
        ],
      }
    })
  }

  const updateLocationSinglePrice = (location: LocationPriceOption, offer: BookingFlowSingleOffer, rawValue: string) => {
    const fixedPrice = parseMoneyInput(rawValue)
    if (fixedPrice === undefined) return
    setLocationOverride(location, (override) => ({
      ...override,
      singleOffers: value.normal.singleOffers.map((baseOffer) => {
        const entry = override.singleOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
        return entry.id === offer.id
          ? {
              ...entry,
              pricingMode: fixedPrice === null ? "classPrice" : "fixedPrice",
              fixedPrice,
              discountPercent: fixedPrice === null ? entry.discountPercent : null,
            }
          : entry
      }),
    }))
  }

  const updateLocationIntroPrice = (location: LocationPriceOption, offer: BookingFlowIntroOffer, rawValue: string) => {
    const fixedPrice = parseMoneyInput(rawValue)
    if (fixedPrice === undefined) return
    setLocationOverride(location, (override) => ({
      ...override,
      introOffers: value.normal.introOffers.map((baseOffer) => {
        const entry = override.introOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
        return entry.id === offer.id ? { ...entry, fixedPrice } : entry
      }),
    }))
  }

  const updateLocationSubscriptionPrice = (location: LocationPriceOption, offer: BookingFlowSubscriptionOffer, rawValue: string) => {
    const fixedPrice = parseMoneyInput(rawValue)
    if (fixedPrice === undefined) return
    setLocationOverride(location, (override) => ({
      ...override,
      subscriptionOffers: value.normal.subscriptionOffers.map((baseOffer) => {
        const entry = override.subscriptionOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
        return entry.id === offer.id ? { ...entry, fixedPrice } : entry
      }),
    }))
  }

  const updateLocationPackPrice = (location: LocationPriceOption, offer: BookingFlowPackOffer, rawValue: string) => {
    const fixedPrice = parseMoneyInput(rawValue)
    if (fixedPrice === undefined) return
    setLocationOverride(location, (override) => ({
      ...override,
      packOffers: value.normal.packOffers.map((baseOffer) => {
        const entry = override.packOffers?.find((existing) => existing.id === baseOffer.id) || baseOffer
        return entry.id === offer.id ? { ...entry, fixedPrice } : entry
      }),
    }))
  }

  const removeOffer = (mode: BookingFlowMode, offerId: string) => {
    setNormal((normal) => {
      const nextSingleOffers = mode === "single" ? normal.singleOffers.filter((offer) => offer.id !== offerId) : normal.singleOffers
      const nextIntroOffers = mode === "intro" ? normal.introOffers.filter((offer) => offer.id !== offerId) : normal.introOffers
      const nextSubscriptionOffers = mode === "recurring" ? normal.subscriptionOffers.filter((offer) => offer.id !== offerId) : normal.subscriptionOffers
      const nextPackOffers = mode === "pack" ? normal.packOffers.filter((offer) => offer.id !== offerId) : normal.packOffers
      const nextDefaultMode =
        normal.defaultSelection.mode === mode && normal.defaultSelection.offerId === offerId
          ? (mode === "intro" && nextIntroOffers[0]
              ? "intro"
              : mode === "single" && nextSingleOffers[0]
              ? "single"
              : mode === "recurring" && nextSubscriptionOffers[0]
                ? "recurring"
                  : mode === "pack" && nextPackOffers[0]
                  ? "pack"
                  : BOOKING_FLOW_MODES.find((entry) => {
                      if (entry === "intro") return nextIntroOffers.length > 0
                      if (entry === "single") return nextSingleOffers.length > 0
                      if (entry === "recurring") return nextSubscriptionOffers.length > 0
                      if (entry === "pack") return nextPackOffers.length > 0
                      return false
                    }) || "single")
          : normal.defaultSelection.mode

      const nextDefaultOfferId =
        nextDefaultMode === "intro"
          ? nextIntroOffers[0]?.id ?? null
        : nextDefaultMode === "single"
          ? nextSingleOffers[0]?.id ?? null
          : nextDefaultMode === "recurring"
            ? nextSubscriptionOffers[0]?.id ?? null
            : nextPackOffers[0]?.id ?? null

      return {
        ...normal,
        enabledModes: normal.enabledModes.filter((entry) => {
          if (entry === "single") return nextSingleOffers.length > 0
          if (entry === "intro") return nextIntroOffers.length > 0
          if (entry === "recurring") return nextSubscriptionOffers.length > 0
          if (entry === "pack") return nextPackOffers.length > 0
          return true
        }),
        introOffers: nextIntroOffers,
        singleOffers: nextSingleOffers,
        subscriptionOffers: nextSubscriptionOffers,
        packOffers: nextPackOffers,
        defaultMode: nextDefaultMode,
        defaultSelection: {
          mode: nextDefaultMode,
          offerId: nextDefaultOfferId,
        },
      }
    })
  }

  const addSingleOffer = () => {
    setNormal((normal) => ({
      ...normal,
      enabledModes: Array.from(new Set([...normal.enabledModes, "single"])),
      singleOffers: [
        ...normal.singleOffers,
        {
          id: createId("single"),
          label: `Single Session ${normal.singleOffers.length + 1}`,
          description: "A one-off class booking option.",
          pricingMode: "classPrice",
          fixedPrice: null,
          discountPercent: null,
        },
      ],
    }))
  }

  const addIntroOffer = () => {
    setNormal((normal) => ({
      ...normal,
      enabledModes: Array.from(new Set([...normal.enabledModes, "intro"])),
      introOffers: [
        ...normal.introOffers,
        {
          id: createId("intro"),
          label: `Intro Offer ${normal.introOffers.length + 1}`,
          description: "First-time client starter credits.",
          packSize: 4,
          discountPercent: 0,
          fixedPrice: null,
          expiresAfterDays: null,
        },
      ],
    }))
  }

  const addSubscriptionOffer = () => {
    setNormal((normal) => ({
      ...normal,
      enabledModes: Array.from(new Set([...normal.enabledModes, "recurring"])),
      subscriptionOffers: [
        ...normal.subscriptionOffers,
        {
          id: createId("subscription"),
          label: `Membership ${normal.subscriptionOffers.length + 1}`,
          description: "Recurring access to this class.",
          billingInterval: "week",
          intervalCount: 1,
          creditsPerInterval: 1,
          discountPercent: 10,
        },
      ],
    }))
  }

  const addPackOffer = () => {
    setNormal((normal) => ({
      ...normal,
      enabledModes: Array.from(new Set([...normal.enabledModes, "pack"])),
      packOffers: [
        ...normal.packOffers,
        {
          id: createId("pack"),
          label: `Class Pack ${normal.packOffers.length + 1}`,
          description: "Credit bundle for future bookings.",
          packSize: 8,
          discountPercent: 15,
          autoRenewEnabled: true,
          expiresAfterDays: null,
        },
      ],
    }))
  }

  const toggleHiddenClassType = (classTypeId: string, hidden: boolean) => {
    setNormal((normal) => ({
      ...normal,
      hiddenClassTypeIds: hidden
        ? Array.from(new Set([...(normal.hiddenClassTypeIds || []), classTypeId]))
        : (normal.hiddenClassTypeIds || []).filter((id) => id !== classTypeId),
    }))
  }

  const toggleHiddenTeacher = (teacherId: string, hidden: boolean) => {
    setNormal((normal) => ({
      ...normal,
      hiddenTeacherIds: hidden
        ? Array.from(new Set([...(normal.hiddenTeacherIds || []), teacherId]))
        : (normal.hiddenTeacherIds || []).filter((id) => id !== teacherId),
    }))
  }

  return (
    <div className="space-y-6">
      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Checkout Visibility</CardTitle>
          <CardDescription>Choose which offer groups appear in the live booking flow.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          {BOOKING_FLOW_MODES.map((mode) => (
            <div key={mode} className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">{modeLabel(mode)}</p>
                  <p className="mt-1 text-xs text-gray-500">
                    {mode === "intro"
                      ? "First-booking starter credit offers."
                      : mode === "single"
                        ? "Drop-ins and one-off passes."
                        : mode === "recurring"
                        ? "Recurring credit memberships."
                        : "Credit bundles and auto-renew packs."}
                  </p>
                </div>
                <Switch
                  checked={value.normal.enabledModes.includes(mode)}
                  disabled={disabled}
                  onCheckedChange={(checked) => toggleMode(mode, checked)}
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Booking Availability</CardTitle>
          <CardDescription>Set how clients first enter the live booking flow and how far ahead they can book.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>Default public view</Label>
            <Select
              value={value.normal.defaultPublicView || "guided"}
              onValueChange={(defaultPublicView) => {
                if (defaultPublicView !== "guided" && defaultPublicView !== "schedule") return
                setNormal((normal) => ({
                  ...normal,
                  defaultPublicView,
                }))
              }}
              disabled={disabled}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="guided">Guided Flow</SelectItem>
                <SelectItem value="schedule">Schedule</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-500">
              {value.normal.publicViewToggleEnabled
                ? "Clients can toggle between both views while booking."
                : "Clients will only see this selected view."}
            </p>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Show guided/schedule toggle</p>
                <p className="mt-1 text-xs text-gray-500">
                  Turn this off to force clients into the default public view above.
                </p>
              </div>
              <Switch
                checked={value.normal.publicViewToggleEnabled}
                disabled={disabled}
                onCheckedChange={(publicViewToggleEnabled) => {
                  setNormal((normal) => ({
                    ...normal,
                    publicViewToggleEnabled,
                  }))
                }}
              />
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Show Buy Credits Only</p>
                <p className="mt-1 text-xs text-gray-500">
                  Let clients purchase credits, packs, or memberships without selecting a class.
                </p>
              </div>
              <Switch
                checked={value.normal.buyCreditsOnlyEnabled}
                disabled={disabled}
                onCheckedChange={(buyCreditsOnlyEnabled) => {
                  setNormal((normal) => ({
                    ...normal,
                    buyCreditsOnlyEnabled,
                  }))
                }}
              />
            </div>
          </div>
          <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4 md:col-span-2">
            <Label>Public availability count</Label>
            <Select
              value={value.normal.publicAvailabilityDisplay}
              onValueChange={(publicAvailabilityDisplay) => {
                if (
                  publicAvailabilityDisplay !== "exact" &&
                  publicAvailabilityDisplay !== "low_only" &&
                  publicAvailabilityDisplay !== "hidden"
                ) return
                setNormal((normal) => ({
                  ...normal,
                  publicAvailabilityDisplay,
                }))
              }}
              disabled={disabled}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="exact">Show exact spots (current behavior)</SelectItem>
                <SelectItem value="low_only">Only show when nearly full</SelectItem>
                <SelectItem value="hidden">Hide spot counts</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-500">
              {value.normal.publicAvailabilityDisplay === "exact"
                ? "Clients see the remaining and total capacity, for example 6/10 spots left."
                : value.normal.publicAvailabilityDisplay === "low_only"
                  ? "Clients see Available until the class reaches the low-availability threshold."
                  : "Clients only see Available or Waitlist, never the remaining capacity."}
            </p>
            {value.normal.publicAvailabilityDisplay === "low_only" ? (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Label htmlFor="lowAvailabilityThreshold">Show exact availability at</Label>
                <Input
                  id="lowAvailabilityThreshold"
                  type="number"
                  min={1}
                  max={99}
                  step={1}
                  value={value.normal.lowAvailabilityThreshold}
                  disabled={disabled}
                  onChange={(event) => {
                    const parsed = Number(event.target.value)
                    if (!Number.isFinite(parsed)) return
                    setNormal((normal) => ({
                      ...normal,
                      lowAvailabilityThreshold: Math.max(1, Math.min(99, Math.round(parsed))),
                    }))
                  }}
                  className="w-24"
                />
                <span className="text-sm text-gray-600">spots remaining or fewer</span>
              </div>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="maxAdvanceBookingDays">Book ahead window</Label>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <Label htmlFor="bookingStartDate" className="text-sm font-semibold text-gray-900">
                  First bookable class date
                </Label>
                <Input
                  id="bookingStartDate"
                  type="date"
                  value={value.normal.bookingStartDate || ""}
                  disabled={disabled}
                  onChange={(event) => {
                    setNormal((normal) => ({
                      ...normal,
                      bookingStartDate: event.target.value || null,
                    }))
                  }}
                  className="mt-2"
                />
                <p className="mt-2 text-xs text-gray-500">
                  Leave blank to start from today. The booking window runs from the later of today or this date.
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <Label htmlFor="maxAdvanceBookingDays" className="text-sm font-semibold text-gray-900">
                  Standard clients
                </Label>
                <div className="mt-2 flex items-center gap-3">
                  <BookingWindowInput
                    id="maxAdvanceBookingDays"
                    value={value.normal.maxAdvanceBookingDays}
                    minValue={1}
                    disabled={disabled}
                    onCommit={(maxAdvanceBookingDays) => {
                      setNormal((normal) => ({
                        ...normal,
                        maxAdvanceBookingDays,
                        memberMaxAdvanceBookingDays: Math.max(
                          normal.memberMaxAdvanceBookingDays || maxAdvanceBookingDays,
                          maxAdvanceBookingDays
                        ),
                      }))
                    }}
                  />
                  <span className="text-sm text-gray-600">days</span>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  The default public booking window for clients without an active membership.
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <Label htmlFor="memberMaxAdvanceBookingDays" className="text-sm font-semibold text-gray-900">
                  Membership clients
                </Label>
                <div className="mt-2 flex items-center gap-3">
                  <BookingWindowInput
                    id="memberMaxAdvanceBookingDays"
                    value={value.normal.memberMaxAdvanceBookingDays}
                    minValue={value.normal.maxAdvanceBookingDays}
                    disabled={disabled}
                    onCommit={(memberMaxAdvanceBookingDays) => {
                      setNormal((normal) => ({
                        ...normal,
                        memberMaxAdvanceBookingDays: Math.max(
                          memberMaxAdvanceBookingDays,
                          normal.maxAdvanceBookingDays
                        ),
                      }))
                    }}
                  />
                  <span className="text-sm text-gray-600">days</span>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  Active members can see and book this far ahead as a membership perk.
                </p>
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <Label>Next-period membership credits</Label>
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">Let members book against next month&apos;s credits</p>
                  <p className="mt-1 text-xs text-gray-500">
                    When a member has used all of this period&apos;s credits, they can still book classes that fall in
                    their next billing period. The place is held and paid for from the new credits when the renewal
                    payment goes through. If the payment fails for good, the held bookings are released.
                  </p>
                </div>
                <Switch
                  checked={value.normal.nextPeriodMembershipCredits.enabled}
                  disabled={disabled}
                  onCheckedChange={(enabled) => {
                    setNormal((normal) => ({
                      ...normal,
                      nextPeriodMembershipCredits: { ...normal.nextPeriodMembershipCredits, enabled },
                    }))
                  }}
                />
              </div>
              {value.normal.nextPeriodMembershipCredits.enabled ? (
                <div className="mt-4 border-t border-gray-100 pt-4">
                  <Label htmlFor="failedPaymentGraceDays" className="text-sm font-semibold text-gray-900">
                    If the renewal payment fails, keep held classes for
                  </Label>
                  <div className="mt-2 flex items-center gap-3">
                    <Input
                      id="failedPaymentGraceDays"
                      type="number"
                      min={0}
                      max={30}
                      className="w-24"
                      value={value.normal.nextPeriodMembershipCredits.failedPaymentGraceDays}
                      disabled={disabled}
                      onChange={(event) => {
                        const parsed = Number.parseInt(event.target.value, 10)
                        setNormal((normal) => ({
                          ...normal,
                          nextPeriodMembershipCredits: {
                            ...normal.nextPeriodMembershipCredits,
                            failedPaymentGraceDays: Number.isFinite(parsed) ? Math.max(0, Math.min(30, parsed)) : 0,
                          },
                        }))
                      }}
                    />
                    <span className="text-sm text-gray-600">days after the first failed payment</span>
                  </div>
                  <p className="mt-2 text-xs text-gray-500">
                    0 releases every held booking as soon as the payment has failed for good (after the automatic
                    retries). With 7, the member keeps any held classes that start within 7 days of the first failed
                    payment and attends them without paying; only classes after that are released.
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Customer Display</CardTitle>
          <CardDescription>Hide operational names in public booking while keeping reports and internal schedules unchanged.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
          <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4">
            <div>
              <p className="text-sm font-semibold text-gray-900">Hide class type names</p>
              <p className="mt-1 text-xs text-gray-500">Clients see a generic class label in booking screens and public slot data.</p>
            </div>
            <Switch
              checked={value.normal.hideClassTypeNames}
              disabled={disabled}
              onCheckedChange={(checked) => setNormal((normal) => ({ ...normal, hideClassTypeNames: checked }))}
            />
          </div>
          <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4">
            <div>
              <p className="text-sm font-semibold text-gray-900">Hide teacher names</p>
              <p className="mt-1 text-xs text-gray-500">Clients see Instructor instead of individual teacher names.</p>
            </div>
            <Switch
              checked={value.normal.hideTeacherNames}
              disabled={disabled}
              onCheckedChange={(checked) => setNormal((normal) => ({ ...normal, hideTeacherNames: checked }))}
            />
          </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Visible class types</p>
                <p className="mt-1 text-xs text-gray-500">Switch off class types that should not appear in the public booking flow.</p>
              </div>
              <div className="mt-4 space-y-3">
                {classTypes.length > 0 ? classTypes.map((classType) => {
                  const hidden = value.normal.hiddenClassTypeIds.includes(classType.id)
                  return (
                    <label key={classType.id} className="flex items-center justify-between gap-4 rounded-lg border border-gray-100 px-3 py-2">
                      <span>
                        <span className="block text-sm font-medium text-gray-900">{classType.name}</span>
                        {classType.isActive === false ? <span className="text-xs text-gray-400">Inactive internally</span> : null}
                      </span>
                      <Switch
                        checked={!hidden}
                        disabled={disabled}
                        onCheckedChange={(checked) => toggleHiddenClassType(classType.id, !checked)}
                      />
                    </label>
                  )
                }) : (
                  <p className="rounded-lg border border-dashed border-gray-200 p-3 text-sm text-gray-500">No class types found.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Visible teachers</p>
                <p className="mt-1 text-xs text-gray-500">Switch off teachers to hide them from public selection and show their slots as Instructor.</p>
              </div>
              <div className="mt-4 space-y-3">
                {teachers.length > 0 ? teachers.map((teacher) => {
                  const hidden = value.normal.hiddenTeacherIds.includes(teacher.id)
                  return (
                    <label key={teacher.id} className="flex items-center justify-between gap-4 rounded-lg border border-gray-100 px-3 py-2">
                      <span>
                        <span className="block text-sm font-medium text-gray-900">{teacher.name}</span>
                        {teacher.isActive === false ? <span className="text-xs text-gray-400">Inactive internally</span> : null}
                      </span>
                      <Switch
                        checked={!hidden}
                        disabled={disabled}
                        onCheckedChange={(checked) => toggleHiddenTeacher(teacher.id, !checked)}
                      />
                    </label>
                  )
                }) : (
                  <p className="rounded-lg border border-dashed border-gray-200 p-3 text-sm text-gray-500">No teachers found.</p>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Default Checkout Selection</CardTitle>
          <CardDescription>Pick which offer is preselected when clients reach checkout.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>Default mode</Label>
            <Select
              value={value.normal.defaultSelection.mode}
              onValueChange={(nextMode) => {
                const mode = nextMode as BookingFlowMode
                const defaultOfferId =
                  mode === "intro"
                    ? value.normal.introOffers[0]?.id ?? null
                  : mode === "single"
                    ? value.normal.singleOffers[0]?.id ?? null
                    : mode === "recurring"
                      ? value.normal.subscriptionOffers[0]?.id ?? null
                      : value.normal.packOffers[0]?.id ?? null
                setDefaultSelection(mode, defaultOfferId)
              }}
              disabled={disabled}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {value.normal.enabledModes.map((mode) => (
                  <SelectItem key={mode} value={mode}>{modeLabel(mode)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Default offer</Label>
            <Select
              value={value.normal.defaultSelection.offerId ?? undefined}
              onValueChange={(offerId) => setDefaultSelection(value.normal.defaultSelection.mode, offerId)}
              disabled={disabled}
            >
              <SelectTrigger>
                <SelectValue placeholder="Choose an offer" />
              </SelectTrigger>
              <SelectContent>
                {(
                  value.normal.defaultSelection.mode === "single"
                    ? value.normal.singleOffers
                    : value.normal.defaultSelection.mode === "intro"
                      ? value.normal.introOffers
                    : value.normal.defaultSelection.mode === "recurring"
                      ? value.normal.subscriptionOffers
                      : value.normal.packOffers
                ).map((offer) => (
                  <SelectItem key={offer.id} value={offer.id}>{offer.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Intro Offers</CardTitle>
            <CardDescription>First-booking starter credits. One credit is used on the selected class and the rest go onto the client account.</CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={addIntroOffer} disabled={disabled}>
            <Plus className="mr-2 h-4 w-4" />Add Intro
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {value.normal.introOffers.map((offer) => (
            <div key={offer.id} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">{offer.label}</p>
                  <p className="mt-1 text-xs text-gray-500">Only available when the client has no previous bookings at this studio.</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant={value.normal.defaultSelection.mode === "intro" && value.normal.defaultSelection.offerId === offer.id ? "default" : "outline"}
                    size="sm"
                    onClick={() => setDefaultSelection("intro", offer.id)}
                    disabled={disabled}
                    className={value.normal.defaultSelection.mode === "intro" && value.normal.defaultSelection.offerId === offer.id ? "border-transparent text-white" : undefined}
                    style={value.normal.defaultSelection.mode === "intro" && value.normal.defaultSelection.offerId === offer.id ? { backgroundColor: accentColor } : undefined}
                  >
                    Default
                  </Button>
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeOffer("intro", offer.id)} disabled={disabled || value.normal.introOffers.length === 1}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-2 xl:col-span-2">
                  <Label>Label</Label>
                  <Input value={offer.label} disabled={disabled} onChange={(e) => updateIntroOffer(offer.id, { label: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Credits included</Label>
                  <Input type="number" min={1} max={100} step="1" value={offer.packSize} disabled={disabled} onChange={(e) => updateIntroOffer(offer.id, { packSize: Number(e.target.value || 1) })} />
                </div>
                <div className="space-y-2">
                  <Label>Discount (%)</Label>
                  <Input type="number" min={0} max={100} step="0.5" value={offer.discountPercent} disabled={disabled} onChange={(e) => updateIntroOffer(offer.id, { discountPercent: Number(e.target.value || 0) })} />
                </div>
                <div className="space-y-2">
                  <Label>Fixed price ({defaultCurrency.toUpperCase()})</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={moneyInputValue(offer.fixedPrice)}
                    disabled={disabled}
                    placeholder="Use discount"
                    onChange={(e) => {
                      const fixedPrice = parseMoneyInput(e.target.value)
                      if (fixedPrice !== undefined) updateIntroOffer(offer.id, { fixedPrice })
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Expires after days</Label>
                  <Input
                    type="number"
                    min={1}
                    step="1"
                    value={offer.expiresAfterDays ? String(offer.expiresAfterDays) : ""}
                    disabled={disabled}
                    placeholder="No expiry"
                    onChange={(e) => {
                      const expiresAfterDays = optionalPositiveIntInput(e.target.value)
                      if (expiresAfterDays !== undefined) updateIntroOffer(offer.id, { expiresAfterDays })
                    }}
                  />
                </div>
                <div className="space-y-2 md:col-span-2 xl:col-span-3">
                  <Label>Description</Label>
                  <Input value={offer.description} disabled={disabled} onChange={(e) => updateIntroOffer(offer.id, { description: e.target.value })} />
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Single Session Offers</CardTitle>
            <CardDescription>Add one-off checkout options like drop-ins.</CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={addSingleOffer} disabled={disabled}>
            <Plus className="mr-2 h-4 w-4" />Add Offer
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {value.normal.singleOffers.map((offer) => (
            <div key={offer.id} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">{offer.label}</p>
                  <p className="mt-1 text-xs text-gray-500">Visible as a selectable one-off checkout option.</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant={value.normal.defaultSelection.mode === "single" && value.normal.defaultSelection.offerId === offer.id ? "default" : "outline"}
                    size="sm"
                    onClick={() => setDefaultSelection("single", offer.id)}
                    disabled={disabled}
                    className={value.normal.defaultSelection.mode === "single" && value.normal.defaultSelection.offerId === offer.id ? "border-transparent text-white" : undefined}
                    style={value.normal.defaultSelection.mode === "single" && value.normal.defaultSelection.offerId === offer.id ? { backgroundColor: accentColor } : undefined}
                  >
                    Default
                  </Button>
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeOffer("single", offer.id)} disabled={disabled || value.normal.singleOffers.length === 1}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Label</Label>
                  <Input value={offer.label} disabled={disabled} onChange={(e) => updateSingleOffer(offer.id, { label: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Pricing</Label>
                  <Select value={offer.pricingMode} onValueChange={(pricingMode) => updateSingleOffer(offer.id, { pricingMode: pricingMode as BookingFlowSingleOffer["pricingMode"] })} disabled={disabled}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="classPrice">Use class price</SelectItem>
                      <SelectItem value="fixedPrice">Fixed price</SelectItem>
                      <SelectItem value="discountPercent">Discount off class price</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label>Description</Label>
                  <Input value={offer.description} disabled={disabled} onChange={(e) => updateSingleOffer(offer.id, { description: e.target.value })} />
                </div>
                {offer.pricingMode === "fixedPrice" ? (
                  <div className="space-y-2">
                    <Label>Fixed price</Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={moneyInputValue(offer.fixedPrice)}
                      disabled={disabled}
                      onChange={(e) => {
                        const fixedPrice = parseMoneyInput(e.target.value)
                        if (fixedPrice !== undefined) updateSingleOffer(offer.id, { fixedPrice })
                      }}
                    />
                  </div>
                ) : null}
                {offer.pricingMode === "discountPercent" ? (
                  <div className="space-y-2">
                    <Label>Discount (%)</Label>
                    <Input type="number" min={0} max={100} step="0.5" value={offer.discountPercent ?? 0} disabled={disabled} onChange={(e) => updateSingleOffer(offer.id, { discountPercent: Number(e.target.value || 0) })} />
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Membership Plans</CardTitle>
            <CardDescription>Add recurring credit allowances. Credits expire at the end of each billing period.</CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={addSubscriptionOffer} disabled={disabled}>
            <Plus className="mr-2 h-4 w-4" />Add Plan
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {value.normal.subscriptionOffers.map((offer) => (
            <div key={offer.id} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">{offer.label}</p>
                  <p className="mt-1 text-xs text-gray-500">Recurring credit membership shown in class checkout.</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant={value.normal.defaultSelection.mode === "recurring" && value.normal.defaultSelection.offerId === offer.id ? "default" : "outline"}
                    size="sm"
                    onClick={() => setDefaultSelection("recurring", offer.id)}
                    disabled={disabled}
                    className={value.normal.defaultSelection.mode === "recurring" && value.normal.defaultSelection.offerId === offer.id ? "border-transparent text-white" : undefined}
                    style={value.normal.defaultSelection.mode === "recurring" && value.normal.defaultSelection.offerId === offer.id ? { backgroundColor: accentColor } : undefined}
                  >
                    Default
                  </Button>
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeOffer("recurring", offer.id)} disabled={disabled || value.normal.subscriptionOffers.length === 1}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-2 xl:col-span-2">
                  <Label>Label</Label>
                  <Input value={offer.label} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { label: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Billing interval</Label>
                  <Select value={offer.billingInterval} onValueChange={(billingInterval) => updateSubscriptionOffer(offer.id, { billingInterval: billingInterval as BookingFlowSubscriptionOffer["billingInterval"] })} disabled={disabled}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="week">Weekly</SelectItem>
                      <SelectItem value="month">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Every</Label>
                  <Input type="number" min={1} max={12} step="1" value={offer.intervalCount} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { intervalCount: Number(e.target.value || 1) })} />
                </div>
                <div className="space-y-2">
                  <Label>Credits per period</Label>
                  <Input type="number" min={1} max={1000} step="1" value={offer.creditsPerInterval} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { creditsPerInterval: Number(e.target.value || 1) })} />
                </div>
                <div className="space-y-2 md:col-span-2 xl:col-span-3">
                  <Label>Description</Label>
                  <Input value={offer.description} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { description: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Discount (%)</Label>
                  <Input type="number" min={0} max={100} step="0.5" value={offer.discountPercent} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { discountPercent: Number(e.target.value || 0) })} />
                </div>
                <div className="space-y-2">
                  <Label>Fixed price</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={moneyInputValue(offer.fixedPrice)}
                    disabled={disabled}
                    placeholder="Use discount"
                    onChange={(e) => {
                      const fixedPrice = parseMoneyInput(e.target.value)
                      if (fixedPrice !== undefined) updateSubscriptionOffer(offer.id, { fixedPrice })
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Class Pack Offers</CardTitle>
            <CardDescription>Set up as many credit bundles as the studio wants.</CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={addPackOffer} disabled={disabled}>
            <Plus className="mr-2 h-4 w-4" />Add Pack
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {value.normal.packOffers.map((offer) => (
            <div key={offer.id} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">{offer.label}</p>
                  <p className="mt-1 text-xs text-gray-500">Credit bundle shown as its own selectable plan card.</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant={value.normal.defaultSelection.mode === "pack" && value.normal.defaultSelection.offerId === offer.id ? "default" : "outline"}
                    size="sm"
                    onClick={() => setDefaultSelection("pack", offer.id)}
                    disabled={disabled}
                    className={value.normal.defaultSelection.mode === "pack" && value.normal.defaultSelection.offerId === offer.id ? "border-transparent text-white" : undefined}
                    style={value.normal.defaultSelection.mode === "pack" && value.normal.defaultSelection.offerId === offer.id ? { backgroundColor: accentColor } : undefined}
                  >
                    Default
                  </Button>
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeOffer("pack", offer.id)} disabled={disabled || value.normal.packOffers.length === 1}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-2 xl:col-span-2">
                  <Label>Label</Label>
                  <Input value={offer.label} disabled={disabled} onChange={(e) => updatePackOffer(offer.id, { label: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Classes included</Label>
                  <Input type="number" min={1} max={100} step="1" value={offer.packSize} disabled={disabled} onChange={(e) => updatePackOffer(offer.id, { packSize: Number(e.target.value || 1) })} />
                </div>
                <div className="space-y-2">
                  <Label>Discount (%)</Label>
                  <Input type="number" min={0} max={100} step="0.5" value={offer.discountPercent} disabled={disabled} onChange={(e) => updatePackOffer(offer.id, { discountPercent: Number(e.target.value || 0) })} />
                </div>
                <div className="space-y-2">
                  <Label>Fixed price</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={moneyInputValue(offer.fixedPrice)}
                    disabled={disabled}
                    placeholder="Use discount"
                    onChange={(e) => {
                      const fixedPrice = parseMoneyInput(e.target.value)
                      if (fixedPrice !== undefined) updatePackOffer(offer.id, { fixedPrice })
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Expires after days</Label>
                  <Input
                    type="number"
                    min={1}
                    step="1"
                    value={offer.expiresAfterDays ? String(offer.expiresAfterDays) : ""}
                    disabled={disabled}
                    placeholder="No expiry"
                    onChange={(e) => {
                      const expiresAfterDays = optionalPositiveIntInput(e.target.value)
                      if (expiresAfterDays !== undefined) updatePackOffer(offer.id, { expiresAfterDays })
                    }}
                  />
                </div>
                <div className="space-y-2 md:col-span-2 xl:col-span-3">
                  <Label>Description</Label>
                  <Input value={offer.description} disabled={disabled} onChange={(e) => updatePackOffer(offer.id, { description: e.target.value })} />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-gray-900">Allow auto-renew</p>
                    <p className="text-xs text-gray-500">Let clients refill this pack automatically when it empties.</p>
                  </div>
                  <Switch checked={offer.autoRenewEnabled} disabled={disabled} onCheckedChange={(checked) => updatePackOffer(offer.id, { autoRenewEnabled: checked })} />
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {locations.length > 0 ? (
        <Card className="border-0 shadow-sm">
          <CardHeader>
            <CardTitle>Location Pricing</CardTitle>
            <CardDescription>
              Set exact prices per location and currency. Leave a field blank to inherit the studio default price above.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {locations.map((location) => {
              const override = getLocationOverride(location)
              const currency = (location.currency || defaultCurrency).toUpperCase()
              const introOffers = override?.introOffers && override.introOffers.length > 0
                ? override.introOffers
                : value.normal.introOffers
              const singleOffers = override?.singleOffers && override.singleOffers.length > 0
                ? override.singleOffers
                : value.normal.singleOffers
              const subscriptionOffers = override?.subscriptionOffers && override.subscriptionOffers.length > 0
                ? override.subscriptionOffers
                : value.normal.subscriptionOffers
              const packOffers = override?.packOffers && override.packOffers.length > 0
                ? override.packOffers
                : value.normal.packOffers

              return (
                <div key={location.id} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                  <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{location.name}</p>
                      <p className="text-xs text-gray-500">Prices shown to clients who choose this location.</p>
                    </div>
                    <span className="w-fit rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-semibold text-gray-700">
                      {currency}
                    </span>
                  </div>

                  <div className="space-y-5">
                    {value.normal.introOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase text-gray-500">Intro offers</p>
                        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {value.normal.introOffers.map((offer) => {
                            const locationOffer = introOffers.find((entry) => entry.id === offer.id) || offer
                            return (
                              <div key={offer.id} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
                                <Label>{offer.label} ({currency})</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={moneyInputValue(locationOffer.fixedPrice)}
                                  disabled={disabled}
                                  placeholder="Use normal price"
                                  onChange={(event) => updateLocationIntroPrice(location, offer, event.target.value)}
                                />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {value.normal.singleOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase text-gray-500">Single sessions</p>
                        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {value.normal.singleOffers.map((offer) => {
                            const locationOffer = singleOffers.find((entry) => entry.id === offer.id) || offer
                            return (
                              <div key={offer.id} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
                                <Label>{offer.label}</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={moneyInputValue(locationOffer.fixedPrice)}
                                  disabled={disabled}
                                  placeholder="Use class price"
                                  onChange={(event) => updateLocationSinglePrice(location, offer, event.target.value)}
                                />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {value.normal.subscriptionOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase text-gray-500">Memberships</p>
                        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {value.normal.subscriptionOffers.map((offer) => {
                            const locationOffer = subscriptionOffers.find((entry) => entry.id === offer.id) || offer
                            return (
                              <div key={offer.id} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
                                <Label>{offer.label}</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={moneyInputValue(locationOffer.fixedPrice)}
                                  disabled={disabled}
                                  placeholder="Use normal price"
                                  onChange={(event) => updateLocationSubscriptionPrice(location, offer, event.target.value)}
                                />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {value.normal.packOffers.length > 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold uppercase text-gray-500">Class packs</p>
                        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {value.normal.packOffers.map((offer) => {
                            const locationOffer = packOffers.find((entry) => entry.id === offer.id) || offer
                            return (
                              <div key={offer.id} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
                                <Label>{offer.label}</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={moneyInputValue(locationOffer.fixedPrice)}
                                  disabled={disabled}
                                  placeholder="Use normal price"
                                  onChange={(event) => updateLocationPackPrice(location, offer, event.target.value)}
                                />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>
      ) : null}

      <Card className="border-0 shadow-sm">
        <CardHeader>
          <CardTitle>Vault / Course Embed</CardTitle>
          <CardDescription>Separate controls for the vault-style subscription and course embed.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start justify-between rounded-xl border border-gray-200 bg-gray-50 px-4 py-4">
            <div>
              <p className="text-sm font-semibold text-gray-900">Enable vault embed</p>
              <p className="mt-1 text-xs text-gray-500">When disabled, the vault embed stays available but prompts the studio to enable it before sharing.</p>
            </div>
            <Switch checked={value.vault.enabled} disabled={disabled} onCheckedChange={(checked) => setVault((vault) => ({ ...vault, enabled: checked }))} />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Headline</Label>
              <Input value={value.vault.headline} disabled={disabled} onChange={(e) => setVault((vault) => ({ ...vault, headline: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Subheadline</Label>
              <Input value={value.vault.subheadline} disabled={disabled} onChange={(e) => setVault((vault) => ({ ...vault, subheadline: e.target.value }))} />
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {([
              ["showSubscriptionPlans", "Subscription plans", "Surface vault memberships in the embed."],
              ["showBundles", "Bundles", "Let clients buy bundles directly from the vault embed."],
              ["showCourses", "Courses", "Expose course products alongside memberships."],
            ] as const).map(([key, title, subtitle]) => (
              <div key={key} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">{title}</p>
                    <p className="mt-1 text-xs text-gray-500">{subtitle}</p>
                  </div>
                  <Switch
                    checked={value.vault[key]}
                    disabled={disabled}
                    onCheckedChange={(checked) => setVault((vault) => ({ ...vault, [key]: checked }))}
                  />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
