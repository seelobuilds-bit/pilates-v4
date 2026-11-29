"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"
import { normalizeStockQuantityInput } from "@/lib/store/inventory"
import { formatCurrency } from "@/lib/utils"
import {
  ShoppingBag,
  Truck,
  DollarSign,
  Plus,
  Settings,
  Eye,
  Edit,
  Trash2,
  Image as ImageIcon,
  Check,
  Loader2,
  Store,
  ShoppingCart,
  Box,
  Palette,
  ExternalLink,
  Coffee,
  Link2,
  Copy,
  Users
} from "lucide-react"
import { describeStatus, friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDate } from "@/lib/date-locale"

interface Product {
  id: string
  name: string
  slug: string
  description: string
  shortDescription: string | null
  category: string
  subcategory: string | null
  brandName?: string | null
  isThirdPartyBrand?: boolean
  createdByStudioId?: string | null
  baseCost: number
  suggestedRetail: number
  images: string[]
  canAddLogo: boolean
  logoPlacement: string[]
  inStock: boolean
  leadTimeDays: number
  isFeatured: boolean
  variants: ProductVariant[]
  _count: { studioProducts: number }
}

interface ProductVariant {
  id: string
  sku: string
  name: string
  size: string | null
  color: string | null
  colorHex: string | null
  priceAdjustment: number
  inStock: boolean
  stockQuantity: number | null
}

interface StudioProduct {
  id: string
  price: number
  compareAtPrice: number | null
  hasCustomLogo: boolean
  logoUrl: string | null
  logoPlacement: string | null
  customTitle: string | null
  customDescription: string | null
  showOnBookingEmbed?: boolean
  bookingEmbedLabel?: string | null
  isActive: boolean
  displayOrder: number
  product: Product
  variants: Array<{
    id: string
    price: number | null
    isActive: boolean
    variant: ProductVariant
  }>
}

interface StudioStore {
  id: string
  isEnabled: boolean
  showOnBookingEmbed?: boolean
  storeName: string | null
  storeDescription: string | null
  logoUrl: string | null
  bannerUrl: string | null
  accentColor: string | null
  freeShippingThreshold: number | null
  flatShippingRate: number | null
  returnPolicy: string | null
  shippingInfo: string | null
  products: StudioProduct[]
  connections?: Array<{
    id: string
    platform: string
    status: string
    displayName: string | null
    externalAccountId: string | null
    metadata?: { shopHandle?: string | null; shopUrl?: string | null } | null
  }>
  affiliateLinks?: Array<{
    id: string
    title: string | null
    affiliateCode: string | null
    destinationUrl: string
    isActive: boolean
    teacher?: {
      user?: {
        firstName: string
        lastName: string
      }
    }
    studioProduct?: {
      customTitle: string | null
      product: {
        name: string
      }
    } | null
  }>
  sampleOrders: SampleOrder[]
  orders: MerchOrder[]
}

interface SampleOrder {
  id: string
  status: string
  total: number
  createdAt: string
}

interface MerchOrder {
  id: string
  orderNumber: string
  status: string
  total: number
  customerName: string
  clientId: string | null
  paymentStatus: string
  paymentMethod: string | null
  paymentId: string | null
  initiatedByUser: {
    firstName: string
    lastName: string
  } | null
  createdAt: string
}

export default function StudioStorePage() {
  const [loading, setLoading] = useState(true)
  const [store, setStore] = useState<StudioStore | null>(null)
  const [subdomain, setSubdomain] = useState<string | null>(null)
  const [studioPrimaryColor, setStudioPrimaryColor] = useState<string | null>(null)
  const [currency, setCurrency] = useState("usd")
  const [stats, setStats] = useState({ totalProducts: 0, activeProducts: 0, pendingOrders: 0, totalRevenue: 0 })
  
  // Modals
  const [showSettings, setShowSettings] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [showCustomProduct, setShowCustomProduct] = useState(false)
  const [savingCustomProduct, setSavingCustomProduct] = useState(false)
  const [savingEmbedProductId, setSavingEmbedProductId] = useState<string | null>(null)
  const [savingInventoryProductId, setSavingInventoryProductId] = useState<string | null>(null)
  const [savingOrderId, setSavingOrderId] = useState<string | null>(null)
  
  // Settings form
  const [storeSettings, setStoreSettings] = useState({
    isEnabled: false,
    showOnBookingEmbed: false,
    storeName: "",
    storeDescription: "",
    logoUrl: "",
    bannerUrl: "",
    accentColor: "",
    freeShippingThreshold: 100,
    flatShippingRate: 10,
    returnPolicy: "",
    shippingInfo: ""
  })
  const [connectionForm, setConnectionForm] = useState({
    displayName: "",
    externalAccountId: "",
    shopHandle: "",
    shopUrl: "",
  })
  const [customProductForm, setCustomProductForm] = useState({
    name: "",
    description: "",
    category: "DRINKS",
    brandName: "",
    isThirdPartyBrand: false,
    imageUrl: "",
    price: 0,
    compareAtPrice: "",
    inStock: true,
    stockQuantity: "",
    showOnBookingEmbed: true,
    bookingEmbedLabel: "Add for after class",
  })
  const [savingConnection, setSavingConnection] = useState(false)

  // Sample order form
  const [showSampleOrder, setShowSampleOrder] = useState(false)
  const [sampleCatalog, setSampleCatalog] = useState<Array<{ id: string; name: string; baseCost: number }>>([])
  const [sampleItems, setSampleItems] = useState<Array<{ productId: string; variantId?: string; quantity: number; includeLogoSample: boolean }>>([])
  const [sampleShipping, setSampleShipping] = useState({
    shippingName: "",
    shippingAddress: "",
    shippingCity: "",
    shippingState: "",
    shippingZip: "",
    shippingCountry: "US"
  })
  const [orderingSample, setOrderingSample] = useState(false)

  useEffect(() => {
    fetchData()
  }, [])

  async function fetchData() {
    try {
      const storeRes = await fetch("/api/store")

      if (storeRes.ok) {
        const data = await storeRes.json()
        setStore(data.store)
        setStats(data.stats)
        setSubdomain(data.subdomain)
        setStudioPrimaryColor(typeof data.studioPrimaryColor === "string" ? data.studioPrimaryColor : null)
        setCurrency(data.currency || "usd")
        if (data.store) {
          setStoreSettings({
            isEnabled: data.store.isEnabled,
            showOnBookingEmbed: Boolean(data.store.showOnBookingEmbed),
            storeName: data.store.storeName || "",
            storeDescription: data.store.storeDescription || "",
            logoUrl: data.store.logoUrl || "",
            bannerUrl: data.store.bannerUrl || "",
            accentColor: data.store.accentColor || "",
            freeShippingThreshold: data.store.freeShippingThreshold || 100,
            flatShippingRate: data.store.flatShippingRate || 10,
            returnPolicy: data.store.returnPolicy || "",
            shippingInfo: data.store.shippingInfo || ""
          })
          const tiktokConnection = data.store.connections?.find(
            (connection: { platform: string }) => connection.platform === "TIKTOK_SHOP"
          )
          setConnectionForm({
            displayName: tiktokConnection?.displayName || "",
            externalAccountId: tiktokConnection?.externalAccountId || "",
            shopHandle:
              typeof tiktokConnection?.metadata === "object" && tiktokConnection?.metadata
                ? String(tiktokConnection.metadata.shopHandle || "")
                : "",
            shopUrl:
              typeof tiktokConnection?.metadata === "object" && tiktokConnection?.metadata
                ? String(tiktokConnection.metadata.shopUrl || "")
                : "",
          })
        }
      }
    } catch (err) {
      console.error("Failed to fetch data:", err)
    }
    setLoading(false)
  }

  async function saveSettings() {
    setSavingSettings(true)
    try {
      const res = await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...storeSettings,
          accentColor: storeSettings.accentColor || null,
        })
      })

      if (res.ok) {
        await res.json()
        await fetchData()
        setShowSettings(false)
      }
    } catch (err) {
      console.error("Failed to save settings:", err)
    }
    setSavingSettings(false)
  }

  async function saveCustomProduct() {
    setSavingCustomProduct(true)
    try {
      const normalizedStockQuantity = normalizeStockQuantityInput(customProductForm.stockQuantity)
      if (!normalizedStockQuantity.ok) {
        throw new Error(normalizedStockQuantity.error)
      }

      const res = await fetch("/api/store/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          createCustomProduct: true,
          name: customProductForm.name,
          description: customProductForm.description,
          category: customProductForm.category,
          brandName: customProductForm.brandName || null,
          isThirdPartyBrand: customProductForm.isThirdPartyBrand,
          images: customProductForm.imageUrl ? [customProductForm.imageUrl] : [],
          price: Number(customProductForm.price) || 0,
          compareAtPrice: customProductForm.compareAtPrice ? Number(customProductForm.compareAtPrice) : null,
          inStock: customProductForm.inStock,
          stockQuantity: normalizedStockQuantity.quantity,
          showOnBookingEmbed: customProductForm.showOnBookingEmbed,
          bookingEmbedLabel: customProductForm.bookingEmbedLabel || null,
          customTitle: customProductForm.name,
          customDescription: customProductForm.description,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to create custom product")
      }

      setShowCustomProduct(false)
      setCustomProductForm({
        name: "",
        description: "",
        category: "DRINKS",
        brandName: "",
        isThirdPartyBrand: false,
        imageUrl: "",
        price: 0,
        compareAtPrice: "",
        inStock: true,
        stockQuantity: "",
        showOnBookingEmbed: true,
        bookingEmbedLabel: "Add for after class",
      })
      await fetchData()
    } catch (err) {
      console.error("Failed to create custom product:", err)
      alert(friendlyErrorMessage(err, "Failed to create custom product"))
    }
    setSavingCustomProduct(false)
  }

  async function saveEmbedProduct(studioProductId: string, changes: { showOnBookingEmbed?: boolean; bookingEmbedLabel?: string | null }) {
    setSavingEmbedProductId(studioProductId)
    try {
      const res = await fetch("/api/store/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioProductId,
          ...changes,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to update booking add-on")
      }

      const updated = await res.json()
      setStore((prev) =>
        prev
          ? {
              ...prev,
              products: prev.products.map((product) => (product.id === studioProductId ? updated : product)),
            }
          : prev
      )
    } catch (err) {
      console.error("Failed to update embed product:", err)
      alert(friendlyErrorMessage(err, "Failed to update booking add-on"))
    }
    setSavingEmbedProductId(null)
  }

  function updateInventoryDraft(studioProductId: string, variantId: string, stockQuantity: string) {
    const normalizedStockQuantity = normalizeStockQuantityInput(stockQuantity)
    if (!normalizedStockQuantity.ok) return

    setStore((prev) =>
      prev
        ? {
            ...prev,
            products: prev.products.map((product) =>
              product.id === studioProductId
                ? {
                    ...product,
                    variants: product.variants.map((studioVariant) =>
                      studioVariant.variant.id === variantId
                        ? {
                            ...studioVariant,
                            variant: {
                              ...studioVariant.variant,
                              stockQuantity: normalizedStockQuantity.quantity,
                              inStock:
                                normalizedStockQuantity.quantity === null
                                  ? studioVariant.variant.inStock
                                  : normalizedStockQuantity.quantity > 0,
                            },
                          }
                        : studioVariant
                    ),
                    product: {
                      ...product.product,
                      inStock: product.variants.some((studioVariant) =>
                        studioVariant.variant.id === variantId
                          ? normalizedStockQuantity.quantity === null
                            ? studioVariant.variant.inStock
                            : normalizedStockQuantity.quantity > 0
                          : studioVariant.variant.inStock
                      ),
                    },
                  }
                : product
            ),
          }
        : prev
    )
  }

  async function saveInventoryProduct(studioProductId: string, variantId: string, stockQuantity: string) {
    const normalizedStockQuantity = normalizeStockQuantityInput(stockQuantity)
    if (!normalizedStockQuantity.ok) {
      alert(normalizedStockQuantity.error)
      await fetchData()
      return
    }

    setSavingInventoryProductId(studioProductId)
    try {
      const res = await fetch("/api/store/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioProductId,
          variantInventory: [
            {
              variantId,
              stockQuantity: normalizedStockQuantity.quantity,
            },
          ],
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to update inventory")
      }

      const updated = await res.json()
      setStore((prev) =>
        prev
          ? {
              ...prev,
              products: prev.products.map((product) => (product.id === studioProductId ? updated : product)),
            }
          : prev
      )
    } catch (err) {
      console.error("Failed to update inventory:", err)
      alert(friendlyErrorMessage(err, "Failed to update inventory"))
      await fetchData()
    }
    setSavingInventoryProductId(null)
  }

  async function saveTiktokConnection() {
    setSavingConnection(true)
    try {
      const res = await fetch("/api/store/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform: "TIKTOK_SHOP",
          status: "connected",
          ...connectionForm,
        }),
      })

      if (res.ok) {
        await fetchData()
      }
    } catch (err) {
      console.error("Failed to save TikTok Shop connection:", err)
    }
    setSavingConnection(false)
  }

  async function disconnectTiktokConnection() {
    setSavingConnection(true)
    try {
      const res = await fetch("/api/store/connections?platform=TIKTOK_SHOP", {
        method: "DELETE",
      })
      if (res.ok) {
        setConnectionForm({
          displayName: "",
          externalAccountId: "",
          shopHandle: "",
          shopUrl: "",
        })
        await fetchData()
      }
    } catch (err) {
      console.error("Failed to disconnect TikTok Shop:", err)
    }
    setSavingConnection(false)
  }

  async function removeProduct(studioProductId: string) {
    if (!confirm("Remove this product from your store?")) return
    
    try {
      const res = await fetch(`/api/store/products?id=${studioProductId}`, {
        method: "DELETE"
      })

      if (res.ok) {
        setStore(prev => prev ? {
          ...prev,
          products: prev.products.filter(p => p.id !== studioProductId)
        } : null)
      }
    } catch (err) {
      console.error("Failed to remove product:", err)
    }
  }

  async function toggleProductActive(studioProductId: string, isActive: boolean) {
    try {
      const res = await fetch("/api/store/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studioProductId, isActive: !isActive })
      })

      if (res.ok) {
        setStore(prev => prev ? {
          ...prev,
          products: prev.products.map(p => 
            p.id === studioProductId ? { ...p, isActive: !isActive } : p
          )
        } : null)
      }
    } catch (err) {
      console.error("Failed to toggle product:", err)
    }
  }

  async function updateOrderStatus(orderId: string, status: string) {
    setSavingOrderId(orderId)
    try {
      const res = await fetch("/api/store/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, status }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "Failed to update fulfillment status")
      }

      const data = await res.json()
      setStore((prev) =>
        prev
          ? {
              ...prev,
              orders: prev.orders.map((order) => (order.id === orderId ? { ...order, ...data.order } : order)),
            }
          : prev
      )
    } catch (err) {
      console.error("Failed to update order status:", err)
      alert(friendlyErrorMessage(err, "Failed to update fulfillment status"))
    }
    setSavingOrderId(null)
  }

  async function openSampleOrder() {
    setShowSampleOrder(true)
    // Fetch catalog for sample selection
    try {
      const res = await fetch("/api/store/catalog")
      if (res.ok) {
        const data = await res.json()
        setSampleCatalog(data.products.slice(0, 20).map((p: { id: string; name: string; baseCost: number }) => ({
          id: p.id,
          name: p.name,
          baseCost: p.baseCost
        })))
      }
    } catch (err) {
      console.error("Failed to fetch catalog:", err)
    }
  }

  async function orderSamples() {
    if (sampleItems.length === 0) {
      alert("Please add items to your sample order")
      return
    }
    
    setOrderingSample(true)
    try {
      const res = await fetch("/api/store/samples", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: sampleItems,
          ...sampleShipping
        })
      })

      if (res.ok) {
        alert("Sample order submitted!")
        setShowSampleOrder(false)
        setSampleItems([])
        fetchData()
      }
    } catch (err) {
      console.error("Failed to order samples:", err)
    }
    setOrderingSample(false)
  }

  const getCategoryLabel = (cat: string) => {
    const labels: Record<string, string> = {
      APPAREL: "Apparel",
      EQUIPMENT: "Equipment",
      ACCESSORIES: "Accessories",
      DRINKS: "Drinks & Matcha",
      NUTRITION: "Nutrition",
      WELLNESS: "Wellness"
    }
    return labels[cat] || cat
  }

  const bookingAddOnCount = store?.products.filter((product) => product.isActive && product.showOnBookingEmbed).length || 0
  const drinksCount = store?.products.filter((product) => product.product.category === "DRINKS").length || 0
  const thirdPartyCount =
    store?.products.filter((product) => product.product.isThirdPartyBrand).length || 0
  const tiktokConnection = store?.connections?.find((connection) => connection.platform === "TIKTOK_SHOP")
  const resolvedBrandColor = resolveStudioPrimaryColor(storeSettings.accentColor || store?.accentColor || studioPrimaryColor)
  const brandShades = buildShades(resolvedBrandColor)
  const solidBrandStyle = {
    backgroundColor: brandShades[600],
    borderColor: brandShades[600],
    color: "#ffffff",
  }
  const softBrandStyle = {
    backgroundColor: brandShades[100],
    color: brandShades[700],
  }
  const brandLinkStyle = {
    color: brandShades[700],
  }

  if (loading) {
    return (
      <div className="h-[calc(100vh-4rem)] flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" style={brandLinkStyle} />
      </div>
    )
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-8 flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Store</h1>
          <p className="text-gray-500 mt-1">Manage your merchandise store and products</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end xl:w-auto">
          {subdomain && store?.isEnabled && (
            <a href={`/${subdomain}/store`} target="_blank" rel="noopener noreferrer">
              <Button variant="outline" className="w-full sm:w-auto">
                <ExternalLink className="h-4 w-4 mr-2" />
                View Store
              </Button>
            </a>
          )}
          <Button variant="outline" onClick={openSampleOrder} className="w-full sm:w-auto">
            <Box className="h-4 w-4 mr-2" />
            Order Samples
          </Button>
          <Button variant="outline" onClick={() => setShowSettings(true)} className="w-full sm:w-auto">
            <Settings className="h-4 w-4 mr-2" />
            Store Settings
          </Button>
          <Button variant="outline" onClick={() => setShowCustomProduct(true)} className="w-full sm:w-auto">
            <Plus className="h-4 w-4 mr-2" />
            Add Custom Product
          </Button>
          <Link href="/studio/store/catalog">
            <Button className="w-full hover:opacity-95 sm:w-auto" style={solidBrandStyle}>
              <ShoppingBag className="h-4 w-4 mr-2" />
              Browse Catalog
            </Button>
          </Link>
        </div>
      </div>

      {/* Stats */}
      <div className="mb-8 grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-6">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={softBrandStyle}>
                <ShoppingBag className="h-6 w-6" style={brandLinkStyle} />
              </div>
              <div>
                <p className="text-3xl font-bold text-gray-900">{stats.totalProducts}</p>
                <p className="text-sm text-gray-500">Products</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-100 flex items-center justify-center">
                <Coffee className="h-6 w-6 text-emerald-600" />
              </div>
              <div>
                <p className="text-3xl font-bold text-gray-900">{bookingAddOnCount}</p>
                <p className="text-sm text-gray-500">Booking Add-ons</p>
                <p className="text-xs text-gray-400">{drinksCount} drink product{drinksCount === 1 ? "" : "s"}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center">
                <Users className="h-6 w-6 text-slate-600" />
              </div>
              <div>
                <p className="text-3xl font-bold text-gray-900">{thirdPartyCount}</p>
                <p className="text-sm text-gray-500">Partner Brands</p>
                <p className="text-xs text-gray-400">Vendor-managed stock</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-green-100 rounded-xl flex items-center justify-center">
                <Check className="h-6 w-6 text-green-600" />
              </div>
              <div>
                <p className="text-3xl font-bold text-gray-900">{stats.activeProducts}</p>
                <p className="text-sm text-gray-500">Active</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-amber-100 rounded-xl flex items-center justify-center">
                <Truck className="h-6 w-6 text-amber-600" />
              </div>
              <div>
                <p className="text-3xl font-bold text-gray-900">{stats.pendingOrders}</p>
                <p className="text-sm text-gray-500">Pending Orders</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center">
                <DollarSign className="h-6 w-6 text-blue-600" />
              </div>
              <div>
                <p className="text-3xl font-bold text-gray-900">{formatCurrency(stats.totalRevenue, currency)}</p>
                <p className="text-sm text-gray-500">Revenue</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Store Status Banner */}
      {store?.isEnabled && subdomain ? (
        <Card className="border-0 shadow-sm mb-6 bg-green-50 border-green-200">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 sm:items-center">
              <Store className="h-5 w-5 text-green-600" />
              <div>
                <p className="font-medium text-green-800">Your store is live!</p>
                <p className="text-sm text-green-600">
                  Customers can visit: <span className="font-mono bg-green-100 px-2 py-0.5 rounded">/{subdomain}/store</span>
                </p>
              </div>
            </div>
            <a href={`/${subdomain}/store`} target="_blank" rel="noopener noreferrer">
              <Button className="w-full bg-green-600 hover:bg-green-700 sm:w-auto">
                <ExternalLink className="h-4 w-4 mr-2" />
                View Store
              </Button>
            </a>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-0 shadow-sm mb-6 bg-amber-50 border-amber-200">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 sm:items-center">
              <Store className="h-5 w-5 text-amber-600" />
              <div>
                <p className="font-medium text-amber-800">Your store is not live yet</p>
                <p className="text-sm text-amber-600">Enable your store in settings to start selling</p>
              </div>
            </div>
            <Button onClick={() => setShowSettings(true)} variant="outline" className="w-full border-amber-300 text-amber-700 hover:bg-amber-100 sm:w-auto">
              Enable Store
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Main Content */}
      <Tabs defaultValue="products" className="space-y-6">
        <TabsList className="h-auto w-fit max-w-full justify-start gap-1 overflow-x-auto border bg-white p-1">
          <TabsTrigger value="products" className="shrink-0">
            <ShoppingBag className="h-4 w-4 mr-2" />
            My Products
          </TabsTrigger>
          <TabsTrigger value="orders" className="shrink-0">
            <ShoppingCart className="h-4 w-4 mr-2" />
            Orders
          </TabsTrigger>
          <TabsTrigger value="samples" className="shrink-0">
            <Box className="h-4 w-4 mr-2" />
            Sample Orders
          </TabsTrigger>
          <TabsTrigger value="commerce" className="shrink-0">
            <Link2 className="h-4 w-4 mr-2" />
            Commerce
          </TabsTrigger>
        </TabsList>

        {/* My Products Tab */}
        <TabsContent value="products">
          {store?.products.length === 0 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-12 text-center">
                <ShoppingBag className="h-16 w-16 mx-auto mb-4 text-gray-200" />
                <h3 className="text-lg font-medium text-gray-900 mb-2">No products in your store</h3>
                <p className="text-gray-500 mb-4">Browse our catalog and add products to start selling</p>
                <Link href="/studio/store/catalog">
                  <Button className="hover:opacity-95" style={solidBrandStyle}>
                    <Plus className="h-4 w-4 mr-2" />
                    Browse Product Catalog
                  </Button>
                </Link>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
              {store?.products.map(sp => (
                <Card key={sp.id} className="border-0 shadow-sm overflow-hidden">
                  <Link href={`/studio/store/catalog/${sp.product.id}`}>
                    <div className="aspect-square bg-gray-100 relative cursor-pointer hover:opacity-90 transition-opacity">
                      {sp.product.images[0] ? (
                        <img 
                          src={sp.product.images[0]} 
                          alt={sp.product.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <ImageIcon className="h-12 w-12 text-gray-300" />
                        </div>
                      )}
                      {sp.hasCustomLogo && (
                        <Badge className="absolute top-2 left-2" style={solidBrandStyle}>
                          <Palette className="h-3 w-3 mr-1" />
                          Custom Logo
                        </Badge>
                      )}
                      {sp.product.category === "DRINKS" && (
                        <Badge className="absolute top-2 right-2 bg-emerald-600">
                          Drinks
                        </Badge>
                      )}
                      {!sp.isActive && (
                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                          <Badge variant="secondary" className="text-lg py-2 px-4">Inactive</Badge>
                        </div>
                      )}
                    </div>
                  </Link>
                  <CardContent className="p-4">
                    <Link href={`/studio/store/catalog/${sp.product.id}`}>
                      <h3 className="font-semibold text-gray-900 mb-1 cursor-pointer" style={brandLinkStyle}>
                        {sp.customTitle || sp.product.name}
                      </h3>
                    </Link>
                    <p className="text-sm text-gray-500 mb-2">{getCategoryLabel(sp.product.category)}</p>
                    {sp.product.brandName && (
                      <p className="text-xs text-gray-500 mb-2">
                        {sp.product.isThirdPartyBrand ? "Third-party brand" : "Studio brand"}: {sp.product.brandName}
                      </p>
                    )}
                    
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-lg font-bold text-gray-900">{formatCurrency(sp.price, currency)}</span>
                      {sp.compareAtPrice && (
                        <span className="text-sm text-gray-400 line-through">{formatCurrency(sp.compareAtPrice, currency)}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-sm text-gray-500 mb-4">
                      <span>{sp.variants.length} variants</span>
                      <span>•</span>
                      <span>{sp.product.inStock ? "In Stock" : "Out of Stock"}</span>
                      {sp.variants.length === 1 && sp.variants[0]?.variant.stockQuantity !== null && (
                        <>
                          <span>•</span>
                          <span>{sp.variants[0].variant.stockQuantity} left</span>
                        </>
                      )}
                    </div>

                    {sp.product.createdByStudioId ? (
                      <div className="mb-4 rounded-xl border border-slate-200 bg-white p-3">
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium text-slate-900">Inventory</p>
                            <p className="text-xs text-slate-500">Leave blank for manual/unlimited stock.</p>
                          </div>
                          {savingInventoryProductId === sp.id && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                        </div>
                        <div className="space-y-2">
                          {sp.variants.map((studioVariant) => (
                            <div key={studioVariant.variant.id} className="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-3">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-medium text-slate-700">{studioVariant.variant.name}</p>
                                <p className="text-xs text-slate-500">
                                  {studioVariant.variant.inStock ? "Available" : "Out of stock"}
                                </p>
                              </div>
                              <Input
                                type="number"
                                min={0}
                                step={1}
                                value={studioVariant.variant.stockQuantity ?? ""}
                                onChange={(event) => updateInventoryDraft(sp.id, studioVariant.variant.id, event.target.value)}
                                onBlur={(event) => void saveInventoryProduct(sp.id, studioVariant.variant.id, event.target.value)}
                                disabled={savingInventoryProductId === sp.id}
                                aria-label={`Stock for ${studioVariant.variant.name}`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : sp.product.isThirdPartyBrand ? (
                      <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <div className="mb-2 flex items-start gap-2">
                          <Users className="mt-0.5 h-4 w-4 text-slate-500" />
                          <div>
                            <p className="text-sm font-medium text-slate-900">Vendor-managed inventory</p>
                            <p className="text-xs text-slate-500">
                              {sp.product.brandName || "The partner brand"} controls stock availability for this catalog product.
                            </p>
                          </div>
                        </div>
                        <div className="grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
                          <span>Status: {sp.product.inStock ? "Available from vendor" : "Out of stock at vendor"}</span>
                          <span>Lead time: {sp.product.leadTimeDays || 7} day{(sp.product.leadTimeDays || 7) === 1 ? "" : "s"}</span>
                        </div>
                      </div>
                    ) : null}

                    <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-slate-900">Booking add-on</p>
                          <p className="text-xs text-slate-500">
                            Use this for coffee, matcha, or simple extras clients can add during booking.
                          </p>
                        </div>
                        <Switch
                          checked={Boolean(sp.showOnBookingEmbed)}
                          disabled={savingEmbedProductId === sp.id}
                          onCheckedChange={(checked) =>
                            void saveEmbedProduct(sp.id, { showOnBookingEmbed: checked })
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs text-slate-600">Booking text</Label>
                        <Input
                          value={sp.bookingEmbedLabel || ""}
                          placeholder="Add a coffee ready for after class"
                          onChange={(event) =>
                            setStore((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    products: prev.products.map((product) =>
                                      product.id === sp.id
                                        ? { ...product, bookingEmbedLabel: event.target.value }
                                        : product
                                    ),
                                  }
                                : prev
                            )
                          }
                          onBlur={(event) =>
                            void saveEmbedProduct(sp.id, { bookingEmbedLabel: event.target.value || null })
                          }
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Link href={`/studio/store/catalog/${sp.product.id}`} className="flex-1">
                        <Button variant="outline" size="sm" className="w-full">
                          <Edit className="h-4 w-4 mr-1" />
                          Edit
                        </Button>
                      </Link>
                      <Button 
                        variant="outline" 
                        size="sm"
                        onClick={() => toggleProductActive(sp.id, sp.isActive)}
                      >
                        {sp.isActive ? <Eye className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                      </Button>
                      <Button 
                        variant="outline" 
                        size="sm"
                        onClick={() => removeProduct(sp.id)}
                        className="text-red-600 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Orders Tab */}
        <TabsContent value="orders">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              {store?.orders.length === 0 ? (
                <div className="text-center py-8">
                  <ShoppingCart className="h-12 w-12 mx-auto mb-3 text-gray-300" />
                  <p className="text-gray-500">No orders yet</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {store?.orders.map(order => (
                    <div key={order.id} className="flex flex-col gap-3 rounded-lg bg-gray-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-medium text-gray-900">Order #{order.orderNumber}</p>
                        <p className="text-sm text-gray-500">{order.customerName}</p>
                        <div className="mt-2 flex flex-wrap gap-2 text-xs">
                          {order.paymentMethod && (
                            <Badge variant="outline" className="bg-white text-gray-600">
                              {order.paymentMethod === "CARD_ON_FILE"
                                ? "Charged on file"
                                : order.paymentMethod === "TAP_TO_PAY"
                                  ? "Paid in store"
                                  : order.paymentMethod}
                            </Badge>
                          )}
                          {order.initiatedByUser && (
                            <Badge variant="outline" className="bg-white text-gray-600">
                              Added by {order.initiatedByUser.firstName} {order.initiatedByUser.lastName}
                            </Badge>
                          )}
                          {order.paymentId && (
                            <Badge variant="outline" className="bg-white text-gray-600">
                              Linked payment
                            </Badge>
                          )}
                        </div>
                      </div>
                      <div className="text-left sm:text-right">
                        <p className="font-medium">{formatCurrency(order.total, currency)}</p>
                        <Badge className={`w-fit ${
                          order.status === "DELIVERED" ? "bg-green-100 text-green-700" :
                          order.status === "SHIPPED" ? "bg-blue-100 text-blue-700" :
                          order.status === "PROCESSING" ? "bg-amber-100 text-amber-700" :
                          "bg-gray-100 text-gray-700"
                        }`}>
                          {describeStatus("order", order.status)}
                        </Badge>
                        <p className="mt-2 text-xs text-gray-500">
                          Payment: {describeStatus("payment", order.paymentStatus).toLowerCase()}
                        </p>
                        <div className="mt-3 w-full sm:w-40">
                          <Select
                            value={order.status}
                            onValueChange={(value) => updateOrderStatus(order.id, value)}
                            disabled={savingOrderId === order.id}
                          >
                            <SelectTrigger className="h-8 bg-white text-xs">
                              <SelectValue placeholder="Fulfillment" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="PROCESSING">Processing</SelectItem>
                              <SelectItem value="SHIPPED">Shipped</SelectItem>
                              <SelectItem value="DELIVERED">Delivered</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {order.clientId && (
                          <Link href={`/studio/clients/${order.clientId}`} className="mt-2 inline-block text-xs font-medium" style={brandLinkStyle}>
                            View client profile
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Sample Orders Tab */}
        <TabsContent value="samples">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              {store?.sampleOrders.length === 0 ? (
                <div className="text-center py-8">
                  <Box className="h-12 w-12 mx-auto mb-3 text-gray-300" />
                  <p className="text-gray-500 mb-4">No sample orders yet</p>
                  <Button onClick={() => setShowSampleOrder(true)} variant="outline">
                    Order Samples
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {store?.sampleOrders.map(order => (
                    <div key={order.id} className="flex flex-col gap-3 rounded-lg bg-gray-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-medium text-gray-900">Sample Order</p>
                        <p className="text-sm text-gray-500">
                          {formatLocalDate(new Date(order.createdAt))}
                        </p>
                      </div>
                      <div className="text-left sm:text-right">
                        <p className="font-medium">{formatCurrency(order.total, currency)}</p>
                        <Badge className={`w-fit ${
                          order.status === "DELIVERED" ? "bg-green-100 text-green-700" :
                          order.status === "SHIPPED" ? "bg-blue-100 text-blue-700" :
                          "bg-amber-100 text-amber-700"
                        }`}>
                          {describeStatus("order", order.status)}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="commerce">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm uppercase tracking-[0.2em] text-gray-500">TikTok Shop</p>
                    <h3 className="text-lg font-semibold text-gray-900 mt-2">Module connection</h3>
                    <p className="text-sm text-gray-500 mt-2">
                      Connect your TikTok Shop details so the store can track commerce handoffs, affiliate links, and embed availability.
                    </p>
                  </div>
                  <Badge className={tiktokConnection?.status === "connected" ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-700"}>
                    {tiktokConnection?.status || "disconnected"}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Display name</Label>
                    <Input
                      value={connectionForm.displayName}
                      onChange={(e) => setConnectionForm({ ...connectionForm, displayName: e.target.value })}
                      placeholder="Current Shop"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>External account ID</Label>
                    <Input
                      value={connectionForm.externalAccountId}
                      onChange={(e) => setConnectionForm({ ...connectionForm, externalAccountId: e.target.value })}
                      placeholder="ttshop_123"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Shop handle</Label>
                    <Input
                      value={connectionForm.shopHandle}
                      onChange={(e) => setConnectionForm({ ...connectionForm, shopHandle: e.target.value })}
                      placeholder="@currentshop"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Shop URL</Label>
                    <Input
                      value={connectionForm.shopUrl}
                      onChange={(e) => setConnectionForm({ ...connectionForm, shopUrl: e.target.value })}
                      placeholder="https://www.tiktok.com/@currentshop"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-3">
                  <Button onClick={saveTiktokConnection} disabled={savingConnection} className="hover:opacity-95" style={solidBrandStyle}>
                    {savingConnection ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Link2 className="h-4 w-4 mr-2" />}
                    Save TikTok Shop
                  </Button>
                  {tiktokConnection && (
                    <Button variant="outline" onClick={disconnectTiktokConnection} disabled={savingConnection}>
                      Disconnect
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            <div className="space-y-6">
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm uppercase tracking-[0.2em] text-gray-500">Affiliate links</p>
                      <h3 className="text-lg font-semibold text-gray-900 mt-2">Teacher TikTok Shop links</h3>
                    </div>
                    <Badge variant="secondary">{store?.affiliateLinks?.length || 0}</Badge>
                  </div>
                  {store?.affiliateLinks?.length ? (
                    <div className="space-y-3">
                      {store.affiliateLinks.slice(0, 6).map((link) => (
                        <div key={link.id} className="rounded-xl border p-3 bg-gray-50">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-medium text-gray-900">{link.title || link.studioProduct?.customTitle || link.studioProduct?.product.name || "TikTok Shop Link"}</p>
                              <p className="text-sm text-gray-500">
                                {link.teacher?.user ? `${link.teacher.user.firstName} ${link.teacher.user.lastName}` : "Teacher affiliate"}
                              </p>
                              <p className="text-xs text-gray-500 mt-1 break-all">{link.destinationUrl}</p>
                            </div>
                            <Badge className={link.isActive ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-700"}>
                              {link.isActive ? "Live" : "Paused"}
                            </Badge>
                          </div>
                          {link.affiliateCode && (
                            <button
                              type="button"
                              className="mt-3 inline-flex items-center text-xs font-medium"
                              style={brandLinkStyle}
                              onClick={() => navigator.clipboard.writeText(link.affiliateCode || "")}
                            >
                              <Copy className="h-3 w-3 mr-1" />
                              Copy code {link.affiliateCode}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">
                      Teacher affiliate links will appear here as teachers connect TikTok Shop links from the store surfaces.
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card className="border-0 shadow-sm">
                <CardContent className="p-6 space-y-3">
                  <p className="text-sm uppercase tracking-[0.2em] text-gray-500">Embed availability</p>
                  <h3 className="text-lg font-semibold text-gray-900">Booking embed store toggle</h3>
                  <p className="text-sm text-gray-500">
                    {store?.showOnBookingEmbed
                      ? "Products and drinks are allowed to show in embed experiences."
                      : "Keep this off until you want products to surface inside the booking embed."}
                  </p>
                  {subdomain && (
                    <a href={`/${subdomain}/store?embed=true`} target="_blank" rel="noopener noreferrer">
                      <Button variant="outline" className="w-full sm:w-auto">
                        <ExternalLink className="h-4 w-4 mr-2" />
                        Preview embedded store
                      </Button>
                    </a>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Store Settings Modal */}
      <Dialog open={showSettings} onOpenChange={setShowSettings}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Store Settings</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium">Enable Store</p>
                <p className="text-sm text-gray-500">Make your store visible to customers</p>
              </div>
              <Switch
                checked={storeSettings.isEnabled}
                onCheckedChange={(v) => setStoreSettings({ ...storeSettings, isEnabled: v })}
              />
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium">Allow booking add-ons</p>
                <p className="text-sm text-gray-500">Turn this on before selecting individual products to appear during booking.</p>
              </div>
              <Switch
                checked={storeSettings.showOnBookingEmbed}
                onCheckedChange={(v) => setStoreSettings({ ...storeSettings, showOnBookingEmbed: v })}
              />
            </div>

            <div className="space-y-2">
              <Label>Store Name</Label>
              <Input
                value={storeSettings.storeName}
                onChange={(e) => setStoreSettings({ ...storeSettings, storeName: e.target.value })}
                placeholder="My Pilates Shop"
              />
            </div>

            <div className="space-y-2">
              <Label>Store Description</Label>
              <Textarea
                value={storeSettings.storeDescription}
                onChange={(e) => setStoreSettings({ ...storeSettings, storeDescription: e.target.value })}
                placeholder="Describe your store..."
                rows={3}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Free Shipping Threshold ({currency.toUpperCase()})</Label>
                <Input
                  type="number"
                  value={storeSettings.freeShippingThreshold}
                  onChange={(e) => setStoreSettings({ ...storeSettings, freeShippingThreshold: parseFloat(e.target.value) || 0 })}
                />
              </div>
              <div className="space-y-2">
                <Label>Flat Shipping Rate ({currency.toUpperCase()})</Label>
                <Input
                  type="number"
                  value={storeSettings.flatShippingRate}
                  onChange={(e) => setStoreSettings({ ...storeSettings, flatShippingRate: parseFloat(e.target.value) || 0 })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Return Policy</Label>
              <Textarea
                value={storeSettings.returnPolicy}
                onChange={(e) => setStoreSettings({ ...storeSettings, returnPolicy: e.target.value })}
                placeholder="Describe your return policy..."
                rows={3}
              />
            </div>

            <div className="space-y-2">
              <Label>Shipping Information</Label>
              <Textarea
                value={storeSettings.shippingInfo}
                onChange={(e) => setStoreSettings({ ...storeSettings, shippingInfo: e.target.value })}
                placeholder="Shipping timings, local collection details, and drinks fulfilment notes..."
                rows={3}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSettings(false)}>
              Cancel
            </Button>
            <Button onClick={saveSettings} disabled={savingSettings} className="hover:opacity-95" style={solidBrandStyle}>
              {savingSettings ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Save Settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showCustomProduct} onOpenChange={setShowCustomProduct}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add Custom Product</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Product Name</Label>
                <Input
                  value={customProductForm.name}
                  onChange={(e) => setCustomProductForm({ ...customProductForm, name: e.target.value })}
                  placeholder="Matcha latte"
                />
              </div>
              <div className="space-y-2">
                <Label>Category</Label>
                <Select
                  value={customProductForm.category}
                  onValueChange={(value) => setCustomProductForm({ ...customProductForm, category: value })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DRINKS">Drinks & Matcha</SelectItem>
                    <SelectItem value="ACCESSORIES">Accessories</SelectItem>
                    <SelectItem value="WELLNESS">Wellness</SelectItem>
                    <SelectItem value="NUTRITION">Nutrition</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Brand Name</Label>
                <Input
                  value={customProductForm.brandName}
                  onChange={(e) => setCustomProductForm({ ...customProductForm, brandName: e.target.value })}
                  placeholder={customProductForm.isThirdPartyBrand ? "Oatly, Minor Figures, Bala..." : "House blend"}
                />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-white p-3 sm:col-span-2">
                <div>
                  <p className="text-sm font-medium text-gray-900">Third-party brand</p>
                  <p className="text-xs text-gray-500">Use when this product is supplied by an outside brand, not your studio.</p>
                </div>
                <Switch
                  checked={customProductForm.isThirdPartyBrand}
                  onCheckedChange={(checked) =>
                    setCustomProductForm({ ...customProductForm, isThirdPartyBrand: checked })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Price</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={customProductForm.price}
                  onChange={(e) => setCustomProductForm({ ...customProductForm, price: parseFloat(e.target.value) || 0 })}
                />
              </div>
              <div className="space-y-2">
                <Label>Compare At Price</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={customProductForm.compareAtPrice}
                  onChange={(e) => setCustomProductForm({ ...customProductForm, compareAtPrice: e.target.value })}
                  placeholder="Optional"
                />
              </div>
              <div className="space-y-2">
                <Label>Stock Quantity</Label>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={customProductForm.stockQuantity}
                  onChange={(e) => {
                    const nextStockQuantity = e.target.value
                    setCustomProductForm({
                      ...customProductForm,
                      stockQuantity: nextStockQuantity,
                      inStock: nextStockQuantity === "" ? customProductForm.inStock : Number(nextStockQuantity) > 0,
                    })
                  }}
                  placeholder="Leave blank for unlimited/manual stock"
                />
                <p className="text-xs text-gray-500">Set 0 to mark this product out of stock.</p>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                value={customProductForm.description}
                onChange={(e) => setCustomProductForm({ ...customProductForm, description: e.target.value })}
                placeholder="What this product is and when clients would add it."
                rows={3}
              />
            </div>

            <div className="space-y-2">
              <Label>Image URL</Label>
              <Input
                value={customProductForm.imageUrl}
                onChange={(e) => setCustomProductForm({ ...customProductForm, imageUrl: e.target.value })}
                placeholder="https://..."
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium text-slate-900">Show during booking</p>
                  <p className="text-sm text-slate-500">Perfect for coffee, matcha, towels, or simple add-ons.</p>
                </div>
                <Switch
                  checked={customProductForm.showOnBookingEmbed}
                  onCheckedChange={(checked) => setCustomProductForm({ ...customProductForm, showOnBookingEmbed: checked })}
                />
              </div>
              <div className="space-y-2">
                <Label>Booking text</Label>
                <Input
                  value={customProductForm.bookingEmbedLabel}
                  onChange={(e) => setCustomProductForm({ ...customProductForm, bookingEmbedLabel: e.target.value })}
                  placeholder="Add a coffee ready for after class"
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCustomProduct(false)}>
              Cancel
            </Button>
            <Button onClick={saveCustomProduct} disabled={savingCustomProduct} className="hover:opacity-95" style={solidBrandStyle}>
              {savingCustomProduct ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Plus className="h-4 w-4 mr-2" />}
              Save Product
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sample Order Modal */}
      <Dialog open={showSampleOrder} onOpenChange={setShowSampleOrder}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Order Samples</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <p className="text-sm text-gray-500">
              Order samples to try products before adding them to your store. 
              Samples are available at 50% of wholesale cost.
            </p>

            <div className="space-y-2">
              <Label>Select Products</Label>
              <div className="grid max-h-48 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                {sampleCatalog.map(product => (
                  <div 
                    key={product.id}
                    className={`p-2 border rounded-lg cursor-pointer text-sm ${
                      sampleItems.some(i => i.productId === product.id)
                        ? ""
                        : "hover:bg-gray-50"
                    }`}
                    style={
                      sampleItems.some(i => i.productId === product.id)
                        ? { borderColor: brandShades[600], backgroundColor: brandShades[50] }
                        : undefined
                    }
                    onClick={() => {
                      if (sampleItems.some(i => i.productId === product.id)) {
                        setSampleItems(sampleItems.filter(i => i.productId !== product.id))
                      } else {
                        setSampleItems([...sampleItems, { productId: product.id, quantity: 1, includeLogoSample: false }])
                      }
                    }}
                  >
                    <p className="font-medium truncate">{product.name}</p>
                    <p className="text-gray-500">{formatCurrency(product.baseCost * 0.5, currency)}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Shipping Address</Label>
              <Input
                placeholder="Full Name"
                value={sampleShipping.shippingName}
                onChange={(e) => setSampleShipping({ ...sampleShipping, shippingName: e.target.value })}
              />
              <Input
                placeholder="Street Address"
                value={sampleShipping.shippingAddress}
                onChange={(e) => setSampleShipping({ ...sampleShipping, shippingAddress: e.target.value })}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input
                  placeholder="City"
                  value={sampleShipping.shippingCity}
                  onChange={(e) => setSampleShipping({ ...sampleShipping, shippingCity: e.target.value })}
                />
                <Input
                  placeholder="State"
                  value={sampleShipping.shippingState}
                  onChange={(e) => setSampleShipping({ ...sampleShipping, shippingState: e.target.value })}
                />
                <Input
                  placeholder="ZIP"
                  value={sampleShipping.shippingZip}
                  onChange={(e) => setSampleShipping({ ...sampleShipping, shippingZip: e.target.value })}
                />
              </div>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg">
              <div className="flex justify-between text-sm mb-2">
                <span>Items ({sampleItems.length})</span>
                <span>{formatCurrency(sampleItems.reduce((sum, item) => {
                  const product = sampleCatalog.find(p => p.id === item.productId)
                  return sum + (product ? product.baseCost * 0.5 * item.quantity : 0)
                }, 0), currency)}</span>
              </div>
              <div className="flex justify-between text-sm mb-2">
                <span>Shipping</span>
                <span>{formatCurrency(15, currency)}</span>
              </div>
              <div className="flex justify-between font-semibold border-t pt-2">
                <span>Total</span>
                <span>{formatCurrency(sampleItems.reduce((sum, item) => {
                  const product = sampleCatalog.find(p => p.id === item.productId)
                  return sum + (product ? product.baseCost * 0.5 * item.quantity : 0)
                }, 0) + 15, currency)}</span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSampleOrder(false)}>
              Cancel
            </Button>
            <Button onClick={orderSamples} disabled={sampleItems.length === 0 || orderingSample} className="hover:opacity-95" style={solidBrandStyle}>
              {orderingSample ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Truck className="h-4 w-4 mr-2" />}
              Order Samples
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
