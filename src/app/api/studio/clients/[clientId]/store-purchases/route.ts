import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { buildStockReservations, reserveVariantStock, restoreVariantStock } from "@/lib/store/inventory-reservations"
import { requireCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"

type CollectionMethod = "CARD_ON_FILE" | "TAP_TO_PAY"

function buildOrderNumber() {
  const now = new Date()
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate()
  ).padStart(2, "0")}`
  const random = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `ORD-${date}-${random}`
}

function normalizeCollectionMethod(value: unknown): CollectionMethod | null {
  const next = String(value || "").toUpperCase()
  return next === "CARD_ON_FILE" || next === "TAP_TO_PAY" ? (next as CollectionMethod) : null
}

function describeCollectionMethod(method: CollectionMethod) {
  return method === "CARD_ON_FILE" ? "Charge payment method on file" : "Take payment in store"
}

async function resolveAccess(clientId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || !session.user.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const
  }

  const studioId = session.user.studioId
  const userRole = session.user.role
  const teacherId = session.user.teacherId || null

  if (userRole !== "OWNER" && userRole !== "TEACHER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const
  }

  const disabledResponse = await requireStudioFeatureGate(studioId, "storeEnabled", "Store")
  if (disabledResponse) {
    return { error: disabledResponse } as const
  }

  const client = await db.client.findFirst({
    where: {
      id: clientId,
      studioId,
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      stripeCustomerId: true,
      studioId: true,
    },
  })

  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) } as const
  }

  if (userRole === "TEACHER") {
    const hasBooking = await db.booking.findFirst({
      where: {
        clientId,
        classSession: {
          teacherId: teacherId || undefined,
        },
      },
      select: { id: true },
    })

    if (!hasBooking) {
      return {
        error: NextResponse.json(
          { error: "You can only purchase for clients who have booked your classes" },
          { status: 403 }
        ),
      } as const
    }
  }

  const [studio, store] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        id: true,
        name: true,
        subdomain: true,
        country: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            label: true,
            stripeAccountId: true,
            currency: true,
            locationId: true,
            isDefault: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
            status: true,
          },
        },
      },
    }),
    db.studioStore.findUnique({
      where: { studioId },
      select: {
        id: true,
        isEnabled: true,
        storeName: true,
        storeDescription: true,
        accentColor: true,
        showOnBookingEmbed: true,
      },
    }),
  ])

  if (!studio) {
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 404 }) } as const
  }

  return { session, studio, store, client } as const
}

async function ensureStore(studioId: string, studioName: string) {
  let store = await db.studioStore.findUnique({
    where: { studioId },
  })

  if (!store) {
    store = await db.studioStore.create({
      data: {
        studioId,
        storeName: `${studioName} Shop`,
        isEnabled: false,
      },
    })
  }

  return store
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params
    const access = await resolveAccess(clientId)
    if ("error" in access) return access.error

    const store = await ensureStore(access.client.studioId, access.studio.name)

    const search = String(request.nextUrl.searchParams.get("search") || "").trim().toLowerCase()
    const products = await db.studioProduct.findMany({
      where: {
        storeId: store.id,
        isActive: true,
        ...(search
          ? {
              OR: [
                { customTitle: { contains: search, mode: "insensitive" } },
                { customDescription: { contains: search, mode: "insensitive" } },
                { product: { name: { contains: search, mode: "insensitive" } } },
                { product: { brandName: { contains: search, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        price: true,
        compareAtPrice: true,
        hasCustomLogo: true,
        logoUrl: true,
        logoPlacement: true,
        customTitle: true,
        customDescription: true,
        showOnBookingEmbed: true,
        bookingEmbedLabel: true,
        isActive: true,
        displayOrder: true,
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
            shortDescription: true,
            category: true,
            brandName: true,
            isThirdPartyBrand: true,
            images: true,
            inStock: true,
          },
        },
        variants: {
          where: { isActive: true },
          select: {
            id: true,
            price: true,
            isActive: true,
            variant: {
              select: {
                id: true,
                name: true,
                sku: true,
                size: true,
                color: true,
                colorHex: true,
                inStock: true,
                stockQuantity: true,
              },
            },
          },
          orderBy: {
            variant: {
              name: "asc",
            },
          },
        },
      },
      orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
      take: 100,
    })

    const recentOrders = await db.merchOrder.findMany({
      where: {
        storeId: store.id,
        clientId,
      },
      select: {
        id: true,
        orderNumber: true,
        paymentStatus: true,
        paymentMethod: true,
        paymentId: true,
        status: true,
        total: true,
        createdAt: true,
        initiatedByUser: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 8,
    })

    return NextResponse.json({
      store: {
        id: store.id,
        isEnabled: store.isEnabled,
        storeName: store.storeName || `${access.studio.name} Shop`,
        storeDescription: store.storeDescription,
        accentColor: store.accentColor,
        showOnBookingEmbed: store.showOnBookingEmbed,
      },
      products: products.map((product) => ({
        id: product.id,
        price: product.price,
        compareAtPrice: product.compareAtPrice,
        hasCustomLogo: product.hasCustomLogo,
        logoUrl: product.logoUrl,
        logoPlacement: product.logoPlacement,
        customTitle: product.customTitle,
        customDescription: product.customDescription,
        showOnBookingEmbed: product.showOnBookingEmbed,
        bookingEmbedLabel: product.bookingEmbedLabel,
        isActive: product.isActive,
        displayOrder: product.displayOrder,
        product: {
          id: product.product.id,
          name: product.product.name,
          slug: product.product.slug,
          description: product.product.description,
          shortDescription: product.product.shortDescription,
          category: product.product.category,
          brandName: product.product.brandName,
          isThirdPartyBrand: product.product.isThirdPartyBrand,
          images: product.product.images || [],
          inStock: product.product.inStock,
        },
        variants: product.variants.map((variant) => ({
          id: variant.id,
          price: variant.price,
          isActive: variant.isActive,
          variant: {
            id: variant.variant.id,
            name: variant.variant.name,
            sku: variant.variant.sku,
            size: variant.variant.size,
            color: variant.variant.color,
            colorHex: variant.variant.colorHex,
            inStock: variant.variant.inStock,
            stockQuantity: variant.variant.stockQuantity,
          },
        })),
      })),
      recentOrders,
    })
  } catch (error) {
    console.error("Failed to load client store purchases:", error)
    return NextResponse.json({ error: "Failed to load store purchases" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params
    const access = await resolveAccess(clientId)
    if ("error" in access) return access.error

    const body = await request.json()
    const studioProductId = String(body?.studioProductId || "").trim()
    const variantId = typeof body?.variantId === "string" ? body.variantId.trim() : ""
    const quantity = Number(body?.quantity || 1)
    const collectionMethod = normalizeCollectionMethod(body?.collectionMethod)
    const note = String(body?.note || "").trim()
    const locationId = typeof body?.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null

    if (!studioProductId) {
      return NextResponse.json({ error: "Select a product" }, { status: 400 })
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 25) {
      return NextResponse.json({ error: "Quantity must be between 1 and 25" }, { status: 400 })
    }
    if (!collectionMethod) {
      return NextResponse.json({ error: "Select how to collect payment" }, { status: 400 })
    }

    const store = await ensureStore(access.client.studioId, access.studio.name)
    const storeProduct = await db.studioProduct.findFirst({
      where: {
        id: studioProductId,
        storeId: store.id,
        isActive: true,
      },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            inStock: true,
          },
        },
        variants: {
          where: { isActive: true },
          include: {
            variant: {
              select: {
                id: true,
                productId: true,
                name: true,
                inStock: true,
                stockQuantity: true,
              },
            },
          },
        },
      },
    })

    if (!storeProduct) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 })
    }

    if (!storeProduct.product.inStock) {
      return NextResponse.json({ error: "Selected product is out of stock" }, { status: 400 })
    }

    let selectedVariant: (typeof storeProduct.variants)[number] | null = null
    if (variantId) {
      selectedVariant = storeProduct.variants.find((variant) => variant.variant.id === variantId) || null
      if (!selectedVariant || !selectedVariant.variant.inStock) {
        return NextResponse.json({ error: "Selected variant is unavailable" }, { status: 400 })
      }
      if (selectedVariant.variant.stockQuantity !== null && quantity > selectedVariant.variant.stockQuantity) {
        return NextResponse.json(
          { error: `Only ${selectedVariant.variant.stockQuantity} ${selectedVariant.variant.name} available` },
          { status: 400 }
        )
      }
    } else if (storeProduct.variants.length > 0) {
      return NextResponse.json({ error: "Select a product option before checkout" }, { status: 400 })
    }

    const price = selectedVariant?.price ?? storeProduct.price
    const subtotal = price * quantity
    const shippingCost = 0
    const taxAmount = 0
    const discount = 0
    const total = subtotal + shippingCost + taxAmount - discount
    const paymentRoute = resolveStripePaymentRoute(access.studio, {
      locationId,
      currency: access.studio.stripeCurrency,
    })
    const currency = paymentRoute.currency || (access.studio.stripeCurrency || "usd").toLowerCase()
    const totalInCents = toMinorCurrencyAmount(total, currency)
    const orderNumber = buildOrderNumber()
    const orderPaymentStatus = collectionMethod === "CARD_ON_FILE" ? "processing" : "pending"
    const orderStatus = collectionMethod === "CARD_ON_FILE" ? "PROCESSING" : "PENDING"
    const stockReservations = buildStockReservations(
      selectedVariant
        ? [
            {
              variantId: selectedVariant.variant.id,
              productId: selectedVariant.variant.productId || storeProduct.product.id,
              variantName: selectedVariant.variant.name,
              quantity,
              stockQuantity: selectedVariant.variant.stockQuantity,
            },
          ]
        : []
    )

    if (collectionMethod === "CARD_ON_FILE") {
      try {
        await verifyStripePaymentRouteCanCharge(paymentRoute)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Studio is not connected to Stripe" },
          { status: 400 }
        )
      }
    }

    const orderResult = await db.$transaction(async (tx) => {
      await reserveVariantStock(tx, stockReservations)

      const createdOrder = await tx.merchOrder.create({
        data: {
          orderNumber,
          storeId: store.id,
          clientId: access.client.id,
          customerEmail: access.client.email,
          customerName: `${access.client.firstName} ${access.client.lastName}`.trim(),
          customerPhone: access.client.phone,
          shippingName: `${access.client.firstName} ${access.client.lastName}`.trim(),
          shippingAddress: `In-studio purchase at ${access.studio.name}`,
          shippingAddress2: note || null,
          shippingCity: access.studio.name,
          shippingState: access.studio.country,
          shippingZip: "IN-STUDIO",
          shippingCountry: access.studio.country,
          subtotal,
          shippingCost,
          taxAmount,
          discount,
          total,
          paymentStatus: orderPaymentStatus,
          paymentMethod: collectionMethod,
          status: orderStatus as "PENDING" | "PROCESSING",
          fulfillmentMethod: "IN_STUDIO",
          notes: note || "Created from client profile purchase",
          initiatedByUserId: access.session.user.id,
          items: {
            create: [
              {
                studioProductId: storeProduct.id,
                variantId: selectedVariant?.variant.id || null,
                productName: storeProduct.customTitle || storeProduct.product.name,
                variantName: selectedVariant?.variant.name || null,
                quantity,
                unitPrice: price,
                totalPrice: subtotal,
                hasCustomLogo: storeProduct.hasCustomLogo,
                logoUrl: storeProduct.logoUrl || null,
              },
            ],
          },
        },
        include: {
          items: true,
        },
      })

      const payment = await tx.payment.create({
        data: {
          studioId: access.studio.id,
          clientId: access.client.id,
          initiatedByUserId: access.session.user.id,
          amount: totalInCents,
          currency,
          status: collectionMethod === "CARD_ON_FILE" ? "PROCESSING" : "PENDING",
          description: `${describeCollectionMethod(collectionMethod)} for ${storeProduct.customTitle || storeProduct.product.name}`.trim(),
          origin: "STORE",
          collectionMethod,
          cardPresent: false,
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
        },
      })

      await tx.merchOrder.update({
        where: { id: createdOrder.id },
        data: { paymentId: payment.id },
      })

      return { createdOrder, payment }
    })

    const currentOrder = orderResult.createdOrder

    if (collectionMethod === "CARD_ON_FILE") {
      try {
        const runtime = getStripeRuntimeForRoute(paymentRoute)
        const accountScopeId = paymentRoute.accountScopeId
        if (!accountScopeId) {
          throw new Error("Studio is not connected to Stripe")
        }
        const customerId = await ensureStripeCustomerForRuntime({
          runtime,
          legacyStudioStripeAccountId: access.studio.stripeAccountId,
          client: access.client,
        })
        const paymentMethodId = await requireCustomerCardOnFilePaymentMethodForRuntime({
          runtime,
          customerId,
        })

        const intent = await runtime.stripe.paymentIntents.create(
          {
            amount: totalInCents,
            currency,
            customer: customerId,
            payment_method: paymentMethodId,
            description: `${describeCollectionMethod(collectionMethod)} for ${storeProduct.customTitle || storeProduct.product.name}`.trim(),
            confirm: true,
            off_session: true,
            automatic_payment_methods: {
              enabled: true,
            },
            metadata: {
              paymentId: orderResult.payment.id,
              orderId: currentOrder.id,
              studioId: access.studio.id,
              clientId: access.client.id,
              source: "client_profile_store_purchase",
              ...getStripeMetadata(paymentRoute.processor),
            },
            expand: ["latest_charge"],
          },
          getStripeRequestOptions(runtime, {
            idempotencyKey: `client-store-purchase:${orderResult.payment.id}`,
          })
        )

        const latestCharge =
          typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

        const updatedPayment = await db.payment.update({
          where: { id: orderResult.payment.id },
          data: {
            status: intent.status === "succeeded" ? "SUCCEEDED" : "PROCESSING",
            stripePaymentIntentId: intent.id,
            stripeConnectedAccountId: accountScopeId,
            stripeProcessor: paymentRoute.processor,
            stripeChargeId: latestCharge?.id || null,
            receiptUrl: latestCharge?.receipt_url || null,
            failureMessage: intent.last_payment_error?.message || null,
          },
        })

        const updatedOrder = await db.merchOrder.update({
          where: { id: currentOrder.id },
          data: {
            paymentStatus: intent.status === "succeeded" ? "paid" : "processing",
            paidAt: intent.status === "succeeded" ? new Date() : null,
            status: intent.status === "succeeded" ? "PROCESSING" : "PENDING",
          },
        })

        return NextResponse.json({
          ok: true,
          order: {
            id: updatedOrder.id,
            orderNumber: updatedOrder.orderNumber,
            total: updatedOrder.total,
            paymentStatus: updatedOrder.paymentStatus,
            paymentMethod: updatedOrder.paymentMethod,
            status: updatedOrder.status,
            paidAt: updatedOrder.paidAt?.toISOString() || null,
          },
          payment: {
            id: updatedPayment.id,
            status: updatedPayment.status,
            collectionMethod: updatedPayment.collectionMethod,
            amount: toMajorCurrencyAmount(updatedPayment.amount, updatedPayment.currency),
            receiptUrl: updatedPayment.receiptUrl,
          },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to charge client account"
        if (stockReservations.length > 0) {
          await restoreVariantStock(db, stockReservations)
        }
        await db.payment.update({
          where: { id: orderResult.payment.id },
          data: {
            status: "FAILED",
            failureMessage: message,
          },
        })
        await db.merchOrder.update({
          where: { id: currentOrder.id },
          data: {
            paymentStatus: "failed",
            status: "PENDING",
          },
        })
        return NextResponse.json({ error: message }, { status: 400 })
      }
    }

    return NextResponse.json({
      ok: true,
      order: {
        id: currentOrder.id,
        orderNumber: currentOrder.orderNumber,
        total: currentOrder.total,
        paymentStatus: currentOrder.paymentStatus,
        paymentMethod: currentOrder.paymentMethod,
        paymentId: currentOrder.paymentId,
        status: currentOrder.status,
        paidAt: currentOrder.paidAt?.toISOString() || null,
      },
      payment: {
        id: orderResult.payment.id,
        status: orderResult.payment.status,
        collectionMethod: orderResult.payment.collectionMethod,
        amount: toMajorCurrencyAmount(orderResult.payment.amount, orderResult.payment.currency),
        origin: orderResult.payment.origin,
      },
    })
  } catch (error) {
    console.error("Failed to create client store purchase:", error)
    if (error instanceof Error && error.message.startsWith("Only ")) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create purchase" }, { status: 500 })
  }
}
