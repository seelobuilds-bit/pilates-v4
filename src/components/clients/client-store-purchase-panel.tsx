"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, ShoppingBag, CreditCard, Store as StoreIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn, formatCurrency } from "@/lib/utils"

type StoreProduct = {
  id: string
  price: number
  compareAtPrice: number | null
  customTitle: string | null
  customDescription: string | null
  product: {
    id: string
    name: string
    category: string
    brandName: string | null
    images: string[]
    inStock: boolean
  }
  variants: Array<{
    id: string
    price: number | null
    variant: {
      id: string
      name: string
      size: string | null
      color: string | null
      inStock: boolean
      stockQuantity: number | null
    }
  }>
}

type RecentOrder = {
  id: string
  orderNumber: string
  paymentStatus: string
  paymentMethod: string | null
  paymentId: string | null
  status: string
  total: number
  currency: string | null
  locationId: string | null
  locationName: string | null
  createdAt: string
  initiatedByUser: {
    firstName: string
    lastName: string
  } | null
}

type StorePaymentRouteSummary = {
  provider: "STRIPE" | "RYFT"
  accountScopeId: string | null
  accountLabel: string
  currency: string
  chargesEnabled: boolean
  requestedLocationId: string | null
  routedLocationId: string | null
}

type StorePaymentRouting = {
  provider: "STRIPE" | "RYFT" | null
  defaultRoute: StorePaymentRouteSummary | null
  defaultRouteError: string | null
  locations: Array<{
    id: string
    name: string
    route: StorePaymentRouteSummary | null
    error: string | null
  }>
}

type StorePurchaseResponse = {
  store: {
    id: string
    isEnabled: boolean
    storeName: string
    storeDescription: string | null
    accentColor: string | null
    showOnBookingEmbed: boolean | null
  }
  products: StoreProduct[]
  recentOrders: RecentOrder[]
  paymentRouting?: StorePaymentRouting
}

export function ClientStorePurchasePanel({
  endpointBase,
  clientName,
  mode,
  currency: fallbackCurrency = "usd",
  requireLocationSelection = false,
  className,
  onPurchaseCreated,
}: {
  endpointBase: string
  clientName: string
  mode: "owner" | "teacher"
  currency?: string
  requireLocationSelection?: boolean
  className?: string
  onPurchaseCreated?: () => void | Promise<void>
}) {
  const brandSolidStyle = {
    backgroundColor: "var(--studio-600, #e3120b)",
    borderColor: "var(--studio-600, #e3120b)",
    color: "#ffffff",
  }

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [products, setProducts] = useState<StoreProduct[]>([])
  const [recentOrders, setRecentOrders] = useState<RecentOrder[]>([])
  const [paymentRouting, setPaymentRouting] = useState<StorePaymentRouting | null>(null)
  const [selectedLocationId, setSelectedLocationId] = useState("")
  const [selectedProductId, setSelectedProductId] = useState<string>("")
  const [selectedVariantId, setSelectedVariantId] = useState<string>("__none__")
  const [quantity, setQuantity] = useState("1")
  const [collectionMethod, setCollectionMethod] = useState<"CARD_ON_FILE" | "TAP_TO_PAY">("CARD_ON_FILE")
  const [note, setNote] = useState("")
  const [purchaseRequestId, setPurchaseRequestId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(endpointBase)
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        throw new Error(payload?.error || "Failed to load store purchases")
      }
      const data = (await response.json()) as StorePurchaseResponse
      setProducts(data.products || [])
      setRecentOrders(data.recentOrders || [])
      const nextPaymentRouting = data.paymentRouting || null
      setPaymentRouting(nextPaymentRouting)
      setSelectedLocationId((current) => {
        if (!nextPaymentRouting || nextPaymentRouting.locations.length === 0) return ""
        if (
          current &&
          nextPaymentRouting.locations.some(
            (location) => location.id === current && location.route !== null
          )
        ) {
          return current
        }
        if (
          requireLocationSelection &&
          nextPaymentRouting.locations.length === 1 &&
          nextPaymentRouting.locations[0].route
        ) {
          return nextPaymentRouting.locations[0].id
        }
        return ""
      })
      setSelectedProductId((current) => current || data.products?.[0]?.id || "")
    } catch (fetchError) {
      console.error("Failed to load client store purchases:", fetchError)
      setError(fetchError instanceof Error ? fetchError.message : "Failed to load store purchases")
    } finally {
      setLoading(false)
    }
  }, [endpointBase, requireLocationSelection])

  useEffect(() => {
    void load()
  }, [load])

  const selectedProduct = useMemo(
    () => products.find((product) => product.id === selectedProductId) || null,
    [products, selectedProductId]
  )

  const selectedVariant = useMemo(() => {
    if (!selectedProduct || selectedVariantId === "__none__") return null
    return selectedProduct.variants.find((variant) => variant.variant.id === selectedVariantId) || null
  }, [selectedProduct, selectedVariantId])

  const productRequiresVariant = Boolean(selectedProduct?.variants.length)
  const unitPrice = selectedVariant?.price ?? selectedProduct?.price ?? 0
  const maxQuantity = selectedVariant?.variant.stockQuantity ?? 25
  const quantityValue = maxQuantity <= 0 ? 0 : Math.min(maxQuantity, Math.max(1, parseInt(quantity, 10) || 1))
  const estimatedTotal = unitPrice * quantityValue
  const selectedPaymentLocation = paymentRouting?.locations.find(
    (location) => location.id === selectedLocationId
  ) || null
  const locationSelectionIsRequired = Boolean(
    requireLocationSelection && paymentRouting && paymentRouting.locations.length > 0
  )
  const activePaymentRoute =
    selectedPaymentLocation?.route ||
    (!locationSelectionIsRequired ? paymentRouting?.defaultRoute || null : null)
  const displayCurrency = activePaymentRoute?.currency || fallbackCurrency
  const paymentRouteIsReady = paymentRouting
    ? Boolean(
        activePaymentRoute &&
          (collectionMethod !== "CARD_ON_FILE" || activePaymentRoute.chargesEnabled)
      )
    : !requireLocationSelection

  async function handleCreatePurchase() {
    if (!selectedProduct) {
      setError("Select a product first.")
      return
    }
    if (!paymentRouteIsReady) {
      setError(
        locationSelectionIsRequired
          ? "Select a location with an active payment account before creating the purchase."
          : paymentRouting?.defaultRouteError || "The studio payment account is not ready."
      )
      return
    }

    setSaving(true)
    setError(null)
    setSuccess(null)
    const requestId = purchaseRequestId || crypto.randomUUID()
    setPurchaseRequestId(requestId)
    try {
      const response = await fetch(endpointBase, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": requestId,
        },
        body: JSON.stringify({
          requestId,
          studioProductId: selectedProduct.id,
          variantId: selectedVariant?.variant.id || null,
          quantity: quantityValue,
          collectionMethod,
          note,
          locationId: activePaymentRoute?.requestedLocationId || null,
          ...(activePaymentRoute
            ? {
                paymentRoute: {
                  provider: activePaymentRoute.provider,
                  accountScopeId: activePaymentRoute.accountScopeId,
                  currency: activePaymentRoute.currency,
                  chargesEnabled: activePaymentRoute.chargesEnabled,
                  requestedLocationId: activePaymentRoute.requestedLocationId,
                  routedLocationId: activePaymentRoute.routedLocationId,
                },
              }
            : {}),
        }),
      })

      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        if (payload?.retryableWithNewRequest === true) setPurchaseRequestId(null)
        if (payload?.paymentRouting && payload?.retryableWithNewRequest === true) {
          await load()
        }
        if (payload?.pending === true || payload?.order?.orderNumber) {
          setError(
            payload?.error ||
              `Order ${payload?.order?.orderNumber || ""} is being reconciled. Do not create another order.`
          )
          await load()
          return
        }
        setPurchaseRequestId(null)
        throw new Error(payload?.error || "Failed to create purchase")
      }

      setSuccess(`${payload.order?.orderNumber ? `Order ${payload.order.orderNumber}` : "Purchase"} saved to ${clientName}.`)
      setPurchaseRequestId(null)
      setNote("")
      setQuantity("1")
      setSelectedVariantId("__none__")
      await load()
      await onPurchaseCreated?.()
    } catch (saveError) {
      console.error("Failed to create client store purchase:", saveError)
      setError(saveError instanceof Error ? saveError.message : "Failed to create purchase")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className={cn("border-0 shadow-sm", className)}>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShoppingBag className="h-4 w-4" />
              Client Store Purchase
            </CardTitle>
            <p className="mt-1 text-sm text-gray-500">
              Add a studio product to {clientName} and either charge the saved payment method or create a pending in-store collection record.
            </p>
          </div>
          <Badge variant="secondary" className="w-fit bg-slate-100 text-slate-700">
            {mode === "owner" ? "Studio admin" : "Teacher"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : null}
        {success ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{success}</p> : null}

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading store products...
          </div>
        ) : products.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-sm text-slate-600">
            No active studio products are available yet. Add products in the store module first.
          </div>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2 md:col-span-2">
                <Label>Product</Label>
                <Select
                  value={selectedProductId}
                  disabled={purchaseRequestId !== null}
                  onValueChange={(value) => {
                    setSelectedProductId(value)
                    setSelectedVariantId("__none__")
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a product" />
                  </SelectTrigger>
                  <SelectContent>
                    {products.map((product) => (
                      <SelectItem key={product.id} value={product.id}>
                        {product.customTitle || product.product.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {paymentRouting && paymentRouting.locations.length > 0 ? (
                <div className="space-y-2 md:col-span-2">
                  <Label>Sale location</Label>
                  <Select
                    value={selectedLocationId || undefined}
                    disabled={purchaseRequestId !== null}
                    onValueChange={(value) => {
                      setSelectedLocationId(value)
                      setPurchaseRequestId(null)
                      setError(null)
                      setSuccess(null)
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select the studio location" />
                    </SelectTrigger>
                    <SelectContent>
                      {paymentRouting.locations.map((location) => (
                        <SelectItem
                          key={location.id}
                          value={location.id}
                          disabled={!location.route}
                        >
                          {location.name}
                          {location.route
                            ? ` • ${location.route.currency.toUpperCase()} • ${location.route.accountLabel}`
                            : " • Payments unavailable"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-slate-500">
                    The location selects the exact {paymentRouting.provider || "payment"} account and currency used for this sale.
                  </p>
                  {!activePaymentRoute && locationSelectionIsRequired ? (
                    <p className="text-xs font-medium text-amber-700">
                      Select a location before reviewing or submitting the amount.
                    </p>
                  ) : null}
                  {activePaymentRoute &&
                  collectionMethod === "CARD_ON_FILE" &&
                  !activePaymentRoute.chargesEnabled ? (
                    <p className="text-xs font-medium text-amber-700">
                      This account cannot take a saved-card charge. Choose in-store collection or finish payment onboarding.
                    </p>
                  ) : null}
                </div>
              ) : paymentRouting ? (
                <div className="rounded-xl border border-slate-200 bg-white px-3 py-3 md:col-span-2">
                  {activePaymentRoute ? (
                    <p className="text-sm text-slate-700">
                      {activePaymentRoute.provider} account: {activePaymentRoute.accountLabel} • {activePaymentRoute.currency.toUpperCase()}
                    </p>
                  ) : (
                    <p className="text-sm font-medium text-amber-700">
                      {paymentRouting.defaultRouteError || "The studio payment account is not ready."}
                    </p>
                  )}
                </div>
              ) : null}

              {selectedProduct?.variants.length ? (
                <div className="space-y-2">
                  <Label>Variant</Label>
                  <Select value={selectedVariantId} onValueChange={setSelectedVariantId} disabled={purchaseRequestId !== null}>
                    <SelectTrigger>
                      <SelectValue placeholder="Default product" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Select product option</SelectItem>
                      {selectedProduct.variants.map((variant) => (
                        <SelectItem key={variant.id} value={variant.variant.id}>
                          {variant.variant.name}
                          {variant.variant.size ? ` • ${variant.variant.size}` : ""}
                          {variant.variant.color ? ` • ${variant.variant.color}` : ""}
                          {variant.variant.stockQuantity !== null ? ` • ${variant.variant.stockQuantity} left` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              <div className="space-y-2">
                <Label>Quantity</Label>
                <Input
                  type="number"
                  min="1"
                  max={Math.max(maxQuantity, 1)}
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  disabled={maxQuantity <= 0 || purchaseRequestId !== null}
                />
                {selectedVariant?.variant.stockQuantity !== null &&
                  selectedVariant?.variant.stockQuantity !== undefined && (
                    <p className="text-xs text-slate-500">{selectedVariant.variant.stockQuantity} available</p>
                  )}
              </div>

              <div className="space-y-2">
                <Label>Payment collection</Label>
                <Select value={collectionMethod} onValueChange={(value) => setCollectionMethod(value as "CARD_ON_FILE" | "TAP_TO_PAY")} disabled={purchaseRequestId !== null}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CARD_ON_FILE">Charge payment method on file</SelectItem>
                    <SelectItem value="TAP_TO_PAY">Create in-store collection</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label>Internal note</Label>
                <Textarea
                  rows={3}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  disabled={purchaseRequestId !== null}
                  placeholder="Optional note for fulfilment or payment handoff"
                />
              </div>
            </div>

            {selectedProduct ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{selectedProduct.customTitle || selectedProduct.product.name}</p>
                    <p className="mt-1 text-sm text-slate-600">
                      {productRequiresVariant && !selectedVariant
                        ? "Select a product option to calculate stock and checkout."
                        : selectedProduct.customDescription || selectedProduct.product.brandName || selectedProduct.product.category}
                    </p>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-xs uppercase tracking-wide text-slate-400">Estimated total</p>
                    <p className="text-lg font-semibold text-slate-900">
                      {paymentRouting && !activePaymentRoute
                        ? "Select a location"
                        : formatCurrency(estimatedTotal, displayCurrency)}
                    </p>
                    {activePaymentRoute ? (
                      <p className="mt-1 text-xs text-slate-500">
                        {activePaymentRoute.provider} • {activePaymentRoute.accountLabel}
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                {collectionMethod === "CARD_ON_FILE" ? (
                  <>
                    <CreditCard className="h-4 w-4" />
                    Charges the client profile&apos;s saved payment method immediately.
                  </>
                ) : (
                  <>
                    <StoreIcon className="h-4 w-4" />
                    Creates the order and a pending in-store payment record for the team to collect.
                  </>
                )}
              </div>
              <Button
                className="hover:opacity-95"
                style={brandSolidStyle}
                disabled={saving || purchaseRequestId !== null || !selectedProduct || (productRequiresVariant && !selectedVariant) || maxQuantity <= 0 || !selectedProduct.product.inStock || !paymentRouteIsReady}
                onClick={() => void handleCreatePurchase()}
              >
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShoppingBag className="mr-2 h-4 w-4" />}
                {purchaseRequestId ? "Payment reconciliation pending" : "Add purchase to profile"}
              </Button>
            </div>

            <div className="space-y-3">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">Recent profile purchases</h4>
                <p className="text-sm text-slate-500">Recent store orders already linked to this client.</p>
              </div>
              {recentOrders.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600">
                  No linked store purchases yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {recentOrders.map((order) => (
                    <div key={order.id} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="text-sm font-medium text-slate-900">Order #{order.orderNumber}</p>
                          <p className="text-xs text-slate-500">
                            {new Date(order.createdAt).toLocaleString()} • {order.paymentMethod || "Store"}
                          </p>
                          {order.locationName ? (
                            <p className="mt-1 text-xs text-slate-500">{order.locationName}</p>
                          ) : null}
                          <div className="mt-2 flex flex-wrap gap-2">
                            <Badge variant="outline" className="bg-slate-50 text-slate-600">
                              {order.paymentMethod === "CARD_ON_FILE"
                                ? "Charged on file"
                                : order.paymentMethod === "TAP_TO_PAY"
                                  ? "Pending in-store collection"
                                  : "Uncollected"}
                            </Badge>
                            {order.initiatedByUser && (
                              <Badge variant="outline" className="bg-slate-50 text-slate-600">
                                Added by {order.initiatedByUser.firstName} {order.initiatedByUser.lastName}
                              </Badge>
                            )}
                            {order.paymentId && (
                              <Badge variant="outline" className="bg-slate-50 text-slate-600">
                                Linked payment
                              </Badge>
                            )}
                          </div>
                        </div>
                        <div className="text-left sm:text-right">
                          <p className="text-sm font-semibold text-slate-900">
                            {formatCurrency(order.total, order.currency || displayCurrency)}
                          </p>
                          <p className="text-xs text-slate-500">{order.paymentStatus} • {order.status}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
