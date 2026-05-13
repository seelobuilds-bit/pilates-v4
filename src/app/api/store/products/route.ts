import { ProductCategory } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { normalizeStockQuantityInput, resolveInStockFromQuantity } from "@/lib/store/inventory"

type ProductWithVariants = {
  id: string
  suggestedRetail: number
  variants: Array<{
    id: string
    priceAdjustment: number
  }>
}

function normalizeFiniteStockQuantity(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const quantity = Number(value)
  return Number.isInteger(quantity) && quantity >= 0 ? quantity : null
}

// POST - Add product to studio store
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  try {
    const body = await request.json()
    const {
      productId,
      createCustomProduct,
      name,
      description,
      category,
      brandName,
      isThirdPartyBrand,
      images,
      inStock,
      stockQuantity,
      price,
      compareAtPrice,
      hasCustomLogo,
      logoUrl,
      logoPlacement,
      customTitle,
      customDescription,
      showOnBookingEmbed,
      bookingEmbedLabel,
    } = body

    // Get or create store
    let store = await db.studioStore.findUnique({
      where: { studioId: session.user.studioId }
    })

    if (!store) {
      store = await db.studioStore.create({
        data: {
          studioId: session.user.studioId,
          isEnabled: false
        }
      })
    }

    let targetProductId = typeof productId === "string" ? productId : ""
    let product: ProductWithVariants | null = null

    if (createCustomProduct) {
      const normalizedName = typeof name === "string" ? name.trim() : ""
      const normalizedDescription = typeof description === "string" ? description.trim() : ""
      const normalizedCategory =
        typeof category === "string" && Object.values(ProductCategory).includes(category as ProductCategory)
          ? (category as ProductCategory)
          : null
      const normalizedStockQuantity = normalizeFiniteStockQuantity(stockQuantity)
      const normalizedInStock =
        normalizedStockQuantity !== null ? normalizedStockQuantity > 0 : inStock === undefined ? true : Boolean(inStock)

      if (!normalizedName || !normalizedDescription || !normalizedCategory) {
        return NextResponse.json(
          { error: "Name, description, and category are required for a custom product" },
          { status: 400 }
        )
      }

      const baseSlug = normalizedName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")
      let slug = `${session.user.studioId.slice(0, 6)}-${baseSlug}`
      let counter = 1
      while (await db.product.findUnique({ where: { slug } })) {
        slug = `${session.user.studioId.slice(0, 6)}-${baseSlug}-${counter}`
        counter++
      }

      product = await db.product.create({
        data: {
          name: normalizedName,
          slug,
          description: normalizedDescription,
          shortDescription: null,
          category: normalizedCategory,
          brandName: typeof brandName === "string" ? brandName.trim() || null : null,
          isThirdPartyBrand: Boolean(isThirdPartyBrand),
          baseCost: typeof price === "number" && price >= 0 ? price : 0,
          suggestedRetail: typeof price === "number" && price >= 0 ? price : 0,
          images: Array.isArray(images)
            ? images.filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
            : [],
          canAddLogo: false,
          logoPlacement: [],
          inStock: normalizedInStock,
          createdByStudioId: session.user.studioId,
          variants: {
            create: [
              {
                sku: `${slug}-default`,
                name: "Default",
                priceAdjustment: 0,
                inStock: normalizedInStock,
                stockQuantity: normalizedStockQuantity,
                images: [],
              },
            ],
          },
        },
        include: { variants: true },
      })
      targetProductId = product.id
    } else {
      product = await db.product.findFirst({
        where: {
          id: targetProductId,
          OR: [
            { createdByStudioId: null },
            { createdByStudioId: session.user.studioId },
          ],
        },
        include: { variants: true }
      }) as ProductWithVariants | null

      if (!product) {
        return NextResponse.json({ error: "Product not found" }, { status: 404 })
      }
    }

    // Check if already added
    const existing = await db.studioProduct.findUnique({
      where: {
        storeId_productId: {
          storeId: store.id,
          productId: targetProductId
        }
      }
    })

    if (existing) {
      return NextResponse.json({ error: "Product already in store" }, { status: 400 })
    }

    // Create studio product
    const studioProduct = await db.studioProduct.create({
      data: {
        storeId: store.id,
        productId: targetProductId,
        price: price || product.suggestedRetail,
        compareAtPrice,
        hasCustomLogo: hasCustomLogo ?? false,
        logoUrl,
        logoPlacement,
        customTitle,
        customDescription,
        // Create variants for each product variant
        variants: {
          create: product.variants.map(v => ({
            variantId: v.id,
            price: v.priceAdjustment ? (price || product.suggestedRetail) + v.priceAdjustment : null,
            isActive: true
          }))
        }
      },
      include: {
        product: {
          include: { variants: true }
        },
        variants: {
          include: { variant: true }
        }
      }
    })

    if (showOnBookingEmbed !== undefined || bookingEmbedLabel !== undefined) {
      await db.studioProduct.update({
        where: { id: studioProduct.id },
        data: {
          ...(showOnBookingEmbed !== undefined && { showOnBookingEmbed: Boolean(showOnBookingEmbed) }),
          ...(bookingEmbedLabel !== undefined && {
            bookingEmbedLabel: typeof bookingEmbedLabel === "string" ? bookingEmbedLabel.trim() || null : null,
          }),
        },
      })
    }

    return NextResponse.json(studioProduct)
  } catch (error) {
    console.error("Failed to add product:", error)
    return NextResponse.json({ error: "Failed to add product" }, { status: 500 })
  }
}

// PATCH - Update studio product settings
export async function PATCH(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  try {
    const body = await request.json()
    const {
      studioProductId,
      price,
      compareAtPrice,
      hasCustomLogo,
      logoUrl,
      logoPlacement,
      customTitle,
      customDescription,
      showOnBookingEmbed,
      bookingEmbedLabel,
      isActive,
      displayOrder,
      stockQuantity,
      inStock,
      variantInventory,
    } = body

    // Verify ownership
    const studioProduct = await db.studioProduct.findFirst({
      where: {
        id: studioProductId,
        store: { studioId: session.user.studioId }
      },
      include: {
        product: {
          select: {
            id: true,
            createdByStudioId: true,
            inStock: true,
            variants: {
              select: {
                id: true,
                inStock: true,
                stockQuantity: true,
              },
            },
          },
        },
      },
    })

    if (!studioProduct) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 })
    }

    const inventoryUpdates = Array.isArray(variantInventory)
      ? variantInventory
          .map((item) => ({
            variantId: typeof item?.variantId === "string" ? item.variantId.trim() : "",
            stockQuantity: item?.stockQuantity,
            inStock: item?.inStock,
          }))
          .filter((item) => item.variantId)
      : stockQuantity !== undefined || inStock !== undefined
        ? [{
            variantId: studioProduct.product.variants[0]?.id || "",
            stockQuantity,
            inStock,
          }].filter((item) => item.variantId)
        : []

    if (inventoryUpdates.length > 0 && studioProduct.product.createdByStudioId !== session.user.studioId) {
      return NextResponse.json(
        { error: "Inventory can only be edited for products created by this studio" },
        { status: 403 }
      )
    }

    const variantById = new Map(studioProduct.product.variants.map((variant) => [variant.id, variant]))
    for (const update of inventoryUpdates) {
      if (!variantById.has(update.variantId)) {
        return NextResponse.json({ error: "Variant not found for this product" }, { status: 404 })
      }
      const normalizedStock = normalizeStockQuantityInput(update.stockQuantity)
      if (!normalizedStock.ok) {
        return NextResponse.json({ error: normalizedStock.error }, { status: 400 })
      }
    }

    const refreshed = await db.$transaction(async (tx) => {
      const updated = await tx.studioProduct.update({
        where: { id: studioProductId },
        data: {
          ...(price !== undefined && { price }),
          ...(compareAtPrice !== undefined && { compareAtPrice }),
          ...(hasCustomLogo !== undefined && { hasCustomLogo }),
          ...(logoUrl !== undefined && { logoUrl }),
          ...(logoPlacement !== undefined && { logoPlacement }),
          ...(customTitle !== undefined && { customTitle }),
          ...(customDescription !== undefined && { customDescription }),
          ...(showOnBookingEmbed !== undefined && { showOnBookingEmbed: Boolean(showOnBookingEmbed) }),
          ...(bookingEmbedLabel !== undefined && {
            bookingEmbedLabel: typeof bookingEmbedLabel === "string" ? bookingEmbedLabel.trim() || null : null,
          }),
          ...(isActive !== undefined && { isActive }),
          ...(displayOrder !== undefined && { displayOrder })
        },
        include: {
          product: {
            include: { variants: true }
          },
          variants: {
            include: { variant: true }
          }
        }
      })

      for (const update of inventoryUpdates) {
        const variant = variantById.get(update.variantId)!
        const normalizedStock = normalizeStockQuantityInput(update.stockQuantity)
        if (!normalizedStock.ok) continue
        await tx.productVariant.update({
          where: { id: update.variantId },
          data: {
            stockQuantity: normalizedStock.quantity,
            inStock: resolveInStockFromQuantity({
              quantity: normalizedStock.quantity,
              requestedInStock: update.inStock,
              currentInStock: variant.inStock,
            }),
          },
        })
      }

      if (inventoryUpdates.length === 0) return updated

      const variants = await tx.productVariant.findMany({
        where: { productId: studioProduct.product.id },
        select: { inStock: true },
      })
      await tx.product.update({
        where: { id: studioProduct.product.id },
        data: {
          inStock: variants.some((variant) => variant.inStock),
        },
      })

      return tx.studioProduct.findUnique({
        where: { id: studioProductId },
        include: {
          product: {
            include: { variants: true },
          },
          variants: {
            include: { variant: true },
          },
        },
      })
    })

    return NextResponse.json(refreshed)
  } catch (error) {
    console.error("Failed to update product:", error)
    return NextResponse.json({ error: "Failed to update product" }, { status: 500 })
  }
}

// DELETE - Archive product from store
export async function DELETE(request: NextRequest) {
  const session = await getSession()
  const { searchParams } = new URL(request.url)
  const studioProductId = searchParams.get("id")

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) return disabledResponse

  if (!studioProductId) {
    return NextResponse.json({ error: "Product ID required" }, { status: 400 })
  }

  try {
    // Verify ownership
    const studioProduct = await db.studioProduct.findFirst({
      where: {
        id: studioProductId,
        store: { studioId: session.user.studioId }
      }
    })

    if (!studioProduct) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 })
    }

    await db.studioProduct.update({
      where: { id: studioProductId },
      data: {
        isActive: false,
        showOnBookingEmbed: false,
        displayOrder: 0,
      },
    })

    return NextResponse.json({ success: true, archived: true })
  } catch (error) {
    console.error("Failed to archive product:", error)
    return NextResponse.json({ error: "Failed to archive product" }, { status: 500 })
  }
}





