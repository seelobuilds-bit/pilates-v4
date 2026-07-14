import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import {
  resolveConfiguredStoreCurrency,
  storePaymentRoutingStudioSelect,
  tryResolveStorePaymentRoute,
} from "@/lib/store-payment-routing"

// GET - Fetch public store data for customers
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const embedMode = request.nextUrl.searchParams.get("embed") === "true"

    // Find studio by subdomain
    const studio = await db.studio.findFirst({
      where: { subdomain },
      select: {
        ...storePaymentRoutingStudioSelect,
        name: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const disabledResponse = await requireStudioFeatureGate(studio.id, "storeEnabled", "Store")
    if (disabledResponse) {
      return NextResponse.json({
        store: null,
        message: "Store is not available",
      })
    }

    // Get the store with active products
    const store = await db.studioStore.findUnique({
      where: { studioId: studio.id },
      include: {
        products: {
          where: {
            isActive: true,
            ...(embedMode ? { showOnBookingEmbed: true } : {}),
          },
          orderBy: { displayOrder: "asc" },
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                description: true,
                shortDescription: true,
                category: true,
                subcategory: true,
                brandName: true,
                isThirdPartyBrand: true,
                images: true,
                canAddLogo: true,
                inStock: true,
                materials: true,
                careInstructions: true
              }
            },
            variants: {
              where: { isActive: true },
              include: {
                variant: {
                  select: {
                    id: true,
                    name: true,
                    size: true,
                    color: true,
                    colorHex: true,
                    inStock: true,
                    stockQuantity: true
                  }
                }
              }
            }
          }
        }
      }
    })

    // If no store or store not enabled
    if (!store || !store.isEnabled) {
      return NextResponse.json({ 
        store: null,
        message: "Store is not available"
      })
    }

    // Format products for public view
    const products = store.products.map(sp => ({
      id: sp.id,
      productId: sp.product.id,
      name: sp.customTitle || sp.product.name,
      description: sp.customDescription || sp.product.description,
      shortDescription: sp.product.shortDescription,
      price: sp.price,
      compareAtPrice: sp.compareAtPrice,
      bookingEmbedLabel: sp.bookingEmbedLabel,
      category: sp.product.category,
      subcategory: sp.product.subcategory,
      brandName: sp.product.brandName,
      isThirdPartyBrand: sp.product.isThirdPartyBrand,
      images: sp.product.images,
      hasCustomLogo: sp.hasCustomLogo,
      inStock: sp.product.inStock,
      materials: sp.product.materials,
      careInstructions: sp.product.careInstructions,
      variants: sp.variants.map(v => ({
        id: v.id,
        variantId: v.variant.id,
        name: v.variant.name,
        size: v.variant.size,
        color: v.variant.color,
        colorHex: v.variant.colorHex,
        price: v.price || sp.price,
        inStock: v.variant.inStock,
        stockQuantity: v.variant.stockQuantity
      }))
    }))

    // Group products by category
    const categories = [...new Set(products.map(p => p.category))]
    // The public store has no location selector, so checkout always uses the
    // studio's default provider route. Resolve that same route here so the
    // price customers see is denominated in the currency they will be charged.
    const paymentRouting = await tryResolveStorePaymentRoute(studio)
    const currency =
      paymentRouting.route?.summary.currency || resolveConfiguredStoreCurrency(studio)

    return NextResponse.json({
      store: {
        name: store.storeName || `${studio.name} Store`,
        description: store.storeDescription,
        logoUrl: store.logoUrl,
        bannerUrl: store.bannerUrl,
        accentColor: store.accentColor || "#e3120b",
        currency,
        paymentProvider: paymentRouting.route?.provider || studio.paymentProvider,
        paymentsReady: paymentRouting.route?.summary.chargesEnabled === true,
        paymentRoutingError: paymentRouting.error,
        showOnBookingEmbed: store.showOnBookingEmbed,
        freeShippingThreshold: store.freeShippingThreshold,
        flatShippingRate: store.flatShippingRate,
        returnPolicy: store.returnPolicy,
        shippingInfo: store.shippingInfo
      },
      products,
      categories,
      studioName: studio.name
    })
  } catch (error) {
    console.error("Failed to fetch public store:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}









