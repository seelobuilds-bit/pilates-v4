"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { formatCurrency } from "@/lib/utils"
import { Loader2, Plus, ShoppingBag, ShoppingCart } from "lucide-react"

type StoreProductVariant = {
  variantId: string
  name: string
  price: number
  inStock: boolean
  stockQuantity?: number | null
}

type StoreProduct = {
  id: string
  productId: string
  name: string
  shortDescription: string | null
  price: number
  bookingEmbedLabel?: string | null
  category: string
  images: string[]
  inStock: boolean
  variants: StoreProductVariant[]
}

type StoreContext = {
  store: {
    name: string
    accentColor: string
    currency?: string | null
    showOnBookingEmbed?: boolean
  } | null
  products: StoreProduct[]
}

type CartItem = {
  studioProductId: string
  productId: string
  name: string
  image: string | null
  unitPrice: number
  quantity: number
  variantId?: string
  variantName?: string
  stockQuantity?: number | null
}

function getAddOnVariant(product: StoreProduct) {
  const availableVariants = product.variants.filter((variant) => variant.inStock)
  return availableVariants.length === 1 ? availableVariants[0] : null
}

function getAddOnPrice(product: StoreProduct) {
  return getAddOnVariant(product)?.price ?? product.price
}

function getCategoryLabel(category: string) {
  const labels: Record<string, string> = {
    ACCESSORIES: "Add-on",
    DRINKS: "Drink",
    EQUIPMENT: "Equipment",
    NUTRITION: "Nutrition",
    WELLNESS: "Wellness",
  }
  return labels[category] || "Add-on"
}

export function BookingAddOnsPanel({
  subdomain,
  currency,
  primaryColor,
}: {
  subdomain: string
  currency: string
  primaryColor: string
}) {
  const [loading, setLoading] = useState(true)
  const [context, setContext] = useState<StoreContext | null>(null)
  const [cartCount, setCartCount] = useState(0)
  const [addedId, setAddedId] = useState<string | null>(null)
  const cartKey = `store_cart_${subdomain}`

  const refreshCartCount = useCallback(() => {
    if (typeof window === "undefined") return
    const raw = window.localStorage.getItem(cartKey)
    const items: CartItem[] = raw ? JSON.parse(raw) : []
    setCartCount(items.reduce((sum, item) => sum + item.quantity, 0))
  }, [cartKey])

  useEffect(() => {
    async function fetchAddOns() {
      try {
        const response = await fetch(`/api/booking/${subdomain}/store?embed=true`, { cache: "no-store" })
        if (response.ok) {
          setContext(await response.json())
        }
      } catch (error) {
        console.error("Failed to load booking add-ons:", error)
      } finally {
        setLoading(false)
      }
    }

    void fetchAddOns()
  }, [subdomain])

  useEffect(() => {
    refreshCartCount()
    window.addEventListener("storage", refreshCartCount)
    return () => window.removeEventListener("storage", refreshCartCount)
  }, [refreshCartCount])

  const addOns = useMemo(() => {
    if (!context?.store?.showOnBookingEmbed) return []
    return (context.products || []).filter((product) => product.inStock).slice(0, 4)
  }, [context])

  function addToCart(product: StoreProduct) {
    if (typeof window === "undefined") return

    const variant = getAddOnVariant(product)
    if (product.variants.length > 1 && !variant) {
      window.location.assign(`/${subdomain}/store/${product.id}`)
      return
    }

    const raw = window.localStorage.getItem(cartKey)
    const existingItems: CartItem[] = raw ? JSON.parse(raw) : []
    const cartItem: CartItem = {
      studioProductId: product.id,
      productId: product.productId,
      name: product.name,
      image: product.images[0] || null,
      unitPrice: getAddOnPrice(product),
      quantity: 1,
      variantId: variant?.variantId,
      variantName: variant?.name,
      stockQuantity: variant?.stockQuantity ?? null,
    }

    const existingIndex = existingItems.findIndex(
      (item) =>
        item.studioProductId === cartItem.studioProductId &&
        (item.variantId || "") === (cartItem.variantId || "")
    )

    if (existingIndex >= 0) {
      const stockLimit = existingItems[existingIndex].stockQuantity
      const nextQuantity = existingItems[existingIndex].quantity + 1
      existingItems[existingIndex].quantity =
        stockLimit === null || stockLimit === undefined ? nextQuantity : Math.min(nextQuantity, stockLimit)
    } else {
      existingItems.push(cartItem)
    }

    window.localStorage.setItem(cartKey, JSON.stringify(existingItems))
    setAddedId(product.id)
    refreshCartCount()
  }

  if (loading) {
    return (
      <Card className="border-0 shadow-none bg-transparent">
        <CardContent className="p-4">
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading add-ons...
          </div>
        </CardContent>
      </Card>
    )
  }

  if (addOns.length === 0) return null

  return (
    <Card className="border-0 shadow-none bg-transparent">
      <CardContent className="p-4">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5" style={{ color: primaryColor }} />
            <div>
              <p className="font-medium text-gray-900">Add-ons</p>
              <p className="text-xs text-gray-500">Drinks and extras can be paid for after booking.</p>
            </div>
          </div>
          {cartCount > 0 ? (
            <Link href={`/${subdomain}/store/cart`}>
              <Button variant="outline" size="sm">
                <ShoppingCart className="mr-2 h-4 w-4" />
                Cart ({cartCount})
              </Button>
            </Link>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {addOns.map((product) => {
            const multipleVariants = product.variants.length > 1 && !getAddOnVariant(product)
            return (
              <div key={product.id} className="rounded-lg border bg-white p-3">
                <div className="flex gap-3">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-gray-100">
                    {product.images[0] ? (
                      <img src={product.images[0]} alt={product.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <ShoppingBag className="h-5 w-5 text-gray-300" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-gray-900">{product.name}</p>
                      <Badge variant="outline" className="shrink-0 rounded-full text-[10px]">
                        {product.bookingEmbedLabel || getCategoryLabel(product.category)}
                      </Badge>
                    </div>
                    {product.shortDescription ? (
                      <p className="line-clamp-2 text-xs text-gray-500">{product.shortDescription}</p>
                    ) : null}
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold" style={{ color: primaryColor }}>
                        {formatCurrency(getAddOnPrice(product), context?.store?.currency || currency)}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant={addedId === product.id ? "outline" : "default"}
                        onClick={() => addToCart(product)}
                        style={addedId === product.id ? { borderColor: primaryColor, color: primaryColor } : { backgroundColor: primaryColor }}
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" />
                        {multipleVariants ? "Choose" : addedId === product.id ? "Added" : "Add"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
