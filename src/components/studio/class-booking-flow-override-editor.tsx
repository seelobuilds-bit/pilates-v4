"use client"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  type BookingFlowLocationOverride,
  type BookingFlowMode,
  type ClassBookingFlowOverride,
  type StudioBookingFlowConfig,
} from "@/lib/booking-flow-config"

type LocationPriceOption = {
  id: string
  name: string
  currency?: string | null
}

function cloneStudioDefaults(flow: StudioBookingFlowConfig): ClassBookingFlowOverride {
  return {
    enabledModes: [...flow.normal.enabledModes],
    defaultMode: flow.normal.defaultMode,
    introOffers: [...flow.normal.introOffers],
    subscriptionDiscountPercent: flow.normal.subscriptionDiscountPercent,
    subscriptionLabel: flow.normal.subscriptionLabel,
    subscriptionDescription: flow.normal.subscriptionDescription,
    packSizes: [...flow.normal.packSizes],
    packDiscountPercentBySize: { ...flow.normal.packDiscountPercentBySize },
    autoRenewPackEnabled: flow.normal.autoRenewPackEnabled,
    locationOverrides: [],
  }
}

export function ClassBookingFlowOverrideEditor(props: {
  studioFlow: StudioBookingFlowConfig
  useOverride: boolean
  value: ClassBookingFlowOverride | null
  disabled?: boolean
  locations?: LocationPriceOption[]
  basePrice?: number
  defaultCurrency?: string
  onUseOverrideChange: (enabled: boolean, nextValue: ClassBookingFlowOverride | null) => void
  onChange: (nextValue: ClassBookingFlowOverride) => void
}) {
  const { studioFlow, useOverride, value, disabled, locations = [], basePrice, defaultCurrency = "usd", onUseOverrideChange, onChange } = props
  const current = value ?? cloneStudioDefaults(studioFlow)
  const enabledModes =
    current.enabledModes && current.enabledModes.length > 0
      ? current.enabledModes
      : studioFlow.normal.enabledModes
  const packSizes =
    current.packSizes && current.packSizes.length > 0 ? current.packSizes : studioFlow.normal.packSizes
  const defaultMode =
    current.defaultMode && enabledModes.includes(current.defaultMode)
      ? current.defaultMode
      : enabledModes[0] || studioFlow.normal.defaultMode

  const update = (nextPatch: Partial<ClassBookingFlowOverride>) => {
    onChange({
      ...current,
      ...nextPatch,
    })
  }

  const getLocationOverride = (locationId: string) =>
    current.locationOverrides?.find((override) => override.locationId === locationId) || null

  const getLocationSingleFixedPrice = (locationId: string) => {
    const override = getLocationOverride(locationId)
    const offer = override?.singleOffers?.[0]
    return offer?.pricingMode === "fixedPrice" && typeof offer.fixedPrice === "number"
      ? String(offer.fixedPrice)
      : ""
  }

  const updateLocationSinglePrice = (location: LocationPriceOption, rawValue: string) => {
    const cleanedValue = rawValue.trim()
    const existingOverrides = current.locationOverrides ?? []
    const remainingOverrides = existingOverrides.filter((override) => override.locationId !== location.id)
    const existing = getLocationOverride(location.id)

    if (!cleanedValue) {
      if (existing?.subscriptionOffers?.length || existing?.packOffers?.length) {
        update({
          locationOverrides: [
            ...remainingOverrides,
            {
              ...existing,
              singleOffers: null,
            },
          ],
        })
        return
      }
      update({ locationOverrides: remainingOverrides })
      return
    }

    const parsedPrice = Number(cleanedValue)
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) return

    const nextOverride: BookingFlowLocationOverride = {
      ...existing,
      locationId: location.id,
      locationName: location.name,
      singleOffers: [
        {
          id: "single-drop-in",
          label: "Single Session",
          description: `Book one class at ${location.name}.`,
          pricingMode: "fixedPrice",
          fixedPrice: Math.round(parsedPrice * 100) / 100,
          discountPercent: null,
        },
      ],
    }

    update({ locationOverrides: [...remainingOverrides, nextOverride] })
  }

  const toggleMode = (mode: BookingFlowMode, enabled: boolean) => {
    const nextModes = enabled
      ? Array.from(new Set([...(current.enabledModes ?? studioFlow.normal.enabledModes), mode]))
      : (current.enabledModes ?? studioFlow.normal.enabledModes).filter((entry) => entry !== mode)
    const safeModes = nextModes.length > 0 ? nextModes : [mode]
    update({
      enabledModes: safeModes,
      defaultMode: safeModes.includes(defaultMode) ? defaultMode : safeModes[0],
    })
  }

  const handlePackSizesChange = (rawValue: string) => {
    const nextSizes = Array.from(
      new Set(
        rawValue
          .split(",")
          .map((entry) => Number(entry.trim()))
          .filter((entry) => Number.isFinite(entry) && entry > 0)
          .map((entry) => Math.round(entry))
      )
    ).sort((left, right) => left - right)

    if (nextSizes.length === 0) return

    update({
      packSizes: nextSizes,
      packDiscountPercentBySize: Object.fromEntries(
        nextSizes.map((size) => [
          String(size),
          current.packDiscountPercentBySize?.[String(size)] ??
            studioFlow.normal.packDiscountPercentBySize[String(size)] ??
            0,
        ])
      ),
    })
  }

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">This class has its own prices</h3>
          <p className="mt-1 text-xs text-gray-500">
            Off: it follows your studio&apos;s products and prices. On: set which ways to buy show for this class, and its own prices.
          </p>
        </div>
        <Switch
          checked={useOverride}
          disabled={disabled}
          onCheckedChange={(checked) =>
            onUseOverrideChange(checked, checked ? current : null)
          }
        />
      </div>

      {!useOverride ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white px-4 py-3 text-sm text-gray-500">
          This class follows your studio&apos;s products and prices.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            {([
              ["intro", "Intro offer", "First-booking starter credits"],
              ["single", "Single session", "One-off drop-ins"],
              ["recurring", "Membership", "Recurring credit allowance"],
              ["pack", "Class packs", "Buy credits in bulk"],
            ] as const).map(([mode, title, subtitle]) => (
              <div key={mode} className="rounded-lg border border-gray-200 bg-white p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{title}</p>
                    <p className="mt-1 text-xs text-gray-500">{subtitle}</p>
                  </div>
                  <Switch
                    checked={enabledModes.includes(mode)}
                    disabled={disabled}
                    onCheckedChange={(checked) => toggleMode(mode, checked)}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Default mode</Label>
              <Select
                value={defaultMode}
                onValueChange={(value) => update({ defaultMode: value as BookingFlowMode })}
                disabled={disabled}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a default mode" />
                </SelectTrigger>
                <SelectContent>
                  {enabledModes.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {mode === "intro" ? "Intro offer" : mode === "single" ? "Single session" : mode === "recurring" ? "Membership" : "Class pack"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Pack sizes</Label>
              <Input
                value={packSizes.join(", ")}
                onChange={(e) => handlePackSizesChange(e.target.value)}
                disabled={disabled}
                placeholder="5, 10, 20"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Membership label</Label>
              <Input
                value={current.subscriptionLabel ?? studioFlow.normal.subscriptionLabel}
                onChange={(e) => update({ subscriptionLabel: e.target.value })}
                disabled={disabled}
              />
            </div>
            <div className="space-y-2">
              <Label>Membership discount (%)</Label>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={current.subscriptionDiscountPercent ?? studioFlow.normal.subscriptionDiscountPercent}
                onChange={(e) => update({ subscriptionDiscountPercent: Number(e.target.value || 0) })}
                disabled={disabled}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Membership description</Label>
            <Input
              value={current.subscriptionDescription ?? studioFlow.normal.subscriptionDescription}
              onChange={(e) => update({ subscriptionDescription: e.target.value })}
              disabled={disabled}
            />
          </div>

          {locations.length > 0 ? (
            <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Location drop-in prices</p>
                <p className="mt-1 text-xs text-gray-500">
                  Optional fixed single-class prices for multi-currency locations. Blank locations inherit the normal class price
                  {typeof basePrice === "number" ? ` (${basePrice})` : ""}.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {locations.map((location) => {
                  const currency = (location.currency || defaultCurrency).toUpperCase()
                  return (
                    <div key={location.id} className="space-y-2">
                      <Label htmlFor={`location-drop-in-price-${location.id}`}>
                        {location.name} ({currency})
                      </Label>
                      <Input
                        id={`location-drop-in-price-${location.id}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={getLocationSingleFixedPrice(location.id)}
                        onChange={(event) => updateLocationSinglePrice(location, event.target.value)}
                        disabled={disabled}
                        placeholder={typeof basePrice === "number" ? String(basePrice) : "Inherit"}
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}

          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Auto-renew class packs</p>
                <p className="text-xs text-gray-500">Allow clients to refill this class pack automatically when it empties.</p>
              </div>
              <Switch
                checked={current.autoRenewPackEnabled ?? studioFlow.normal.autoRenewPackEnabled}
                disabled={disabled}
                onCheckedChange={(checked) => update({ autoRenewPackEnabled: checked })}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              {packSizes.map((size) => (
                <div key={size} className="rounded-lg border border-gray-200 bg-white p-3">
                  <Label htmlFor={`class-pack-discount-${size}`}>{size} classes</Label>
                  <Input
                    id={`class-pack-discount-${size}`}
                    className="mt-2"
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={
                      current.packDiscountPercentBySize?.[String(size)] ??
                      studioFlow.normal.packDiscountPercentBySize[String(size)] ??
                      0
                    }
                    onChange={(e) =>
                      update({
                        packDiscountPercentBySize: {
                          ...(current.packDiscountPercentBySize ?? {}),
                          [String(size)]: Number(e.target.value || 0),
                        },
                      })
                    }
                    disabled={disabled}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
