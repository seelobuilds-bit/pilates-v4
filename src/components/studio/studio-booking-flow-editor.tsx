"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  BOOKING_FLOW_MODES,
  type BookingFlowMode,
  type BookingFlowPackOffer,
  type BookingFlowSingleOffer,
  type BookingFlowSubscriptionOffer,
  type StudioBookingFlowConfig,
  parseStudioBookingFlowConfig,
} from "@/lib/booking-flow-config"
import { Plus, Trash2 } from "lucide-react"

function createId(prefix: string) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

function modeLabel(mode: BookingFlowMode) {
  if (mode === "single") return "Single session"
  if (mode === "recurring") return "Subscription"
  return "Class pack"
}

function commitFlow(next: StudioBookingFlowConfig, onChange: (value: StudioBookingFlowConfig) => void) {
  onChange(parseStudioBookingFlowConfig(next))
}

export function StudioBookingFlowEditor(props: {
  value: StudioBookingFlowConfig
  disabled?: boolean
  accentColor?: string
  onChange: (value: StudioBookingFlowConfig) => void
}) {
  const { value, disabled, accentColor = "#e3120b", onChange } = props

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
        defaultMode === "single"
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
      }
    })
  }

  const updateSingleOffer = (offerId: string, patch: Partial<BookingFlowSingleOffer>) => {
    setNormal((normal) => ({
      ...normal,
      singleOffers: normal.singleOffers.map((offer) => (offer.id === offerId ? { ...offer, ...patch } : offer)),
    }))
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

  const removeOffer = (mode: BookingFlowMode, offerId: string) => {
    setNormal((normal) => {
      const nextSingleOffers = mode === "single" ? normal.singleOffers.filter((offer) => offer.id !== offerId) : normal.singleOffers
      const nextSubscriptionOffers = mode === "recurring" ? normal.subscriptionOffers.filter((offer) => offer.id !== offerId) : normal.subscriptionOffers
      const nextPackOffers = mode === "pack" ? normal.packOffers.filter((offer) => offer.id !== offerId) : normal.packOffers
      const nextDefaultMode =
        normal.defaultSelection.mode === mode && normal.defaultSelection.offerId === offerId
          ? (mode === "single" && nextSingleOffers[0]
              ? "single"
              : mode === "recurring" && nextSubscriptionOffers[0]
                ? "recurring"
                : mode === "pack" && nextPackOffers[0]
                  ? "pack"
                  : BOOKING_FLOW_MODES.find((entry) => {
                      if (entry === "single") return nextSingleOffers.length > 0
                      if (entry === "recurring") return nextSubscriptionOffers.length > 0
                      return nextPackOffers.length > 0
                    }) || "single")
          : normal.defaultSelection.mode

      const nextDefaultOfferId =
        nextDefaultMode === "single"
          ? nextSingleOffers[0]?.id ?? null
          : nextDefaultMode === "recurring"
            ? nextSubscriptionOffers[0]?.id ?? null
            : nextPackOffers[0]?.id ?? null

      return {
        ...normal,
        enabledModes: normal.enabledModes.filter((entry) => {
          if (entry === "single") return nextSingleOffers.length > 0
          if (entry === "recurring") return nextSubscriptionOffers.length > 0
          if (entry === "pack") return nextPackOffers.length > 0
          return true
        }),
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

  const addSubscriptionOffer = () => {
    setNormal((normal) => ({
      ...normal,
      enabledModes: Array.from(new Set([...normal.enabledModes, "recurring"])),
      subscriptionOffers: [
        ...normal.subscriptionOffers,
        {
          id: createId("subscription"),
          label: `Subscription ${normal.subscriptionOffers.length + 1}`,
          description: "Recurring access to this class.",
          billingInterval: "week",
          intervalCount: 1,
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
        },
      ],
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
                    {mode === "single"
                      ? "Drop-ins, intro offers, one-off passes."
                      : mode === "recurring"
                        ? "Recurring plans tied to the chosen class."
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
                  mode === "single"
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
            <CardTitle>Single Session Offers</CardTitle>
            <CardDescription>Add one-off checkout options like drop-ins or intro passes.</CardDescription>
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
                    <Input type="number" min={0} step="0.01" value={offer.fixedPrice ?? 0} disabled={disabled} onChange={(e) => updateSingleOffer(offer.id, { fixedPrice: Number(e.target.value || 0) })} />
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
            <CardTitle>Subscription Plans</CardTitle>
            <CardDescription>Add as many class-linked recurring plans as you need.</CardDescription>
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
                  <p className="mt-1 text-xs text-gray-500">Recurring plan shown in class checkout.</p>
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
                <div className="space-y-2 md:col-span-2 xl:col-span-3">
                  <Label>Description</Label>
                  <Input value={offer.description} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { description: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Discount (%)</Label>
                  <Input type="number" min={0} max={100} step="0.5" value={offer.discountPercent} disabled={disabled} onChange={(e) => updateSubscriptionOffer(offer.id, { discountPercent: Number(e.target.value || 0) })} />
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
