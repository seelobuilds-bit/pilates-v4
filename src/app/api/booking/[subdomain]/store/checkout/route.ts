import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { verifyClientToken } from "@/lib/client-auth"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import { buildStockReservations, reserveVariantStock, restoreVariantStock } from "@/lib/store/inventory-reservations"

type CheckoutItemInput = {
  studioProductId: string
  variantId?: string | null
  quantity: number
}

type CheckoutCustomerInput = {
  email: string
  name: string
  phone?: string
  shippingName: string
  shippingAddress: string
  shippingAddress2?: string
  shippingCity: string
  shippingState: string
  shippingZip: string
  shippingCountry?: string
}

function buildOrderNumber() {
  const now = new Date()
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate()
  ).padStart(2, "0")}`
  const random = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `ORD-${date}-${random}`
}

function parseCustomerName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const firstName = parts[0] || "Store"
  const lastName = parts.slice(1).join(" ") || "Customer"
  return { firstName, lastName }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const items = Array.isArray(body?.items) ? (body.items as CheckoutItemInput[]) : []
    const customer = (body?.customer || {}) as Partial<CheckoutCustomerInput>

    if (items.length === 0) {
      return NextResponse.json({ error: "Cart is empty" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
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
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const disabledResponse = await requireStudioFeatureGate(studio.id, "storeEnabled", "Store")
    if (disabledResponse) {
      return NextResponse.json({ error: "Store is not available" }, { status: 400 })
    }

    const store = await db.studioStore.findUnique({
      where: { studioId: studio.id },
      select: {
        id: true,
        isEnabled: true,
        freeShippingThreshold: true,
        flatShippingRate: true,
      },
    })

    if (!store || !store.isEnabled) {
      return NextResponse.json({ error: "Store is not available" }, { status: 400 })
    }

    const decoded = await verifyClientToken(subdomain)
    const client =
      decoded && decoded.studioId === studio.id
        ? await db.client.findUnique({ where: { id: decoded.clientId } })
        : null

    const resolvedCustomer: CheckoutCustomerInput = {
      email: (customer.email || client?.email || "").trim(),
      name: (customer.name || `${client?.firstName || ""} ${client?.lastName || ""}`.trim()).trim(),
      phone: (customer.phone || client?.phone || "").trim() || undefined,
      shippingName: (customer.shippingName || customer.name || "").trim(),
      shippingAddress: (customer.shippingAddress || "").trim(),
      shippingAddress2: (customer.shippingAddress2 || "").trim() || undefined,
      shippingCity: (customer.shippingCity || "").trim(),
      shippingState: (customer.shippingState || "").trim(),
      shippingZip: (customer.shippingZip || "").trim(),
      shippingCountry: (customer.shippingCountry || "US").trim().toUpperCase(),
    }

    if (
      !resolvedCustomer.email ||
      !resolvedCustomer.name ||
      !resolvedCustomer.shippingName ||
      !resolvedCustomer.shippingAddress ||
      !resolvedCustomer.shippingCity ||
      !resolvedCustomer.shippingState ||
      !resolvedCustomer.shippingZip
    ) {
      return NextResponse.json({ error: "Missing required checkout details" }, { status: 400 })
    }

    for (const item of items) {
      if (!item.studioProductId || !Number.isInteger(item.quantity) || item.quantity <= 0 || item.quantity > 25) {
        return NextResponse.json({ error: "Invalid cart items" }, { status: 400 })
      }
    }

    const productIds = [...new Set(items.map((item) => item.studioProductId))]
    const studioProducts = await db.studioProduct.findMany({
      where: {
        id: { in: productIds },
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

    const studioProductMap = new Map(studioProducts.map((sp) => [sp.id, sp]))
    const normalizedItems: Array<{
      studioProductId: string
      variantId?: string
      productName: string
      variantName?: string
      stockQuantity?: number | null
      stockProductId?: string | null
      quantity: number
      unitPrice: number
      totalPrice: number
      hasCustomLogo: boolean
      logoUrl?: string | null
    }> = []

    const requestedByVariant = new Map<string, number>()
    for (const item of items) {
      const product = studioProductMap.get(item.studioProductId)
      if (!product) {
        return NextResponse.json({ error: "One or more products are no longer available" }, { status: 400 })
      }

      if (!product.product.inStock) {
        return NextResponse.json({ error: `${product.customTitle || product.product.name} is out of stock` }, { status: 400 })
      }

      let unitPrice = product.price
      let variantName: string | undefined
      let variantId: string | undefined
      let stockQuantity: number | null | undefined
      let stockProductId: string | null | undefined

      if (item.variantId) {
        const variant = product.variants.find((v) => v.variantId === item.variantId)
        if (!variant || !variant.variant.inStock) {
          return NextResponse.json({ error: "Selected variant is unavailable" }, { status: 400 })
        }
        if (variant.variant.stockQuantity !== null) {
          const nextRequested = (requestedByVariant.get(variant.variantId) || 0) + item.quantity
          requestedByVariant.set(variant.variantId, nextRequested)
          if (nextRequested > variant.variant.stockQuantity) {
            return NextResponse.json(
              { error: `Only ${variant.variant.stockQuantity} ${variant.variant.name} available` },
              { status: 400 }
            )
          }
        }
        unitPrice = variant.price ?? product.price
        variantName = variant.variant.name
        variantId = variant.variantId
        stockQuantity = variant.variant.stockQuantity
        stockProductId = variant.variant.productId
      } else if (product.variants.length > 0) {
        return NextResponse.json({ error: "Select a product option before checkout" }, { status: 400 })
      }

      normalizedItems.push({
        studioProductId: product.id,
        variantId,
        productName: product.customTitle || product.product.name,
        variantName,
        stockQuantity,
        stockProductId: stockProductId || product.product.id,
        quantity: item.quantity,
        unitPrice,
        totalPrice: unitPrice * item.quantity,
        hasCustomLogo: product.hasCustomLogo,
        logoUrl: product.logoUrl,
      })
    }

    const subtotal = normalizedItems.reduce((sum, item) => sum + item.totalPrice, 0)
    const freeShippingThreshold = store.freeShippingThreshold ?? null
    const shippingCost =
      freeShippingThreshold !== null && subtotal >= freeShippingThreshold
        ? 0
        : store.flatShippingRate ?? 0
    const taxAmount = 0
    const discount = 0
    const total = subtotal + shippingCost + taxAmount - discount
    if (total <= 0) {
      return NextResponse.json({ error: "Order total must be greater than zero" }, { status: 400 })
    }

    const paymentRoute = resolveStripePaymentRoute(studio, { currency: studio.stripeCurrency })
    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Studio is not connected to Stripe" },
        { status: 400 }
      )
    }

    const runtime = getStripeRuntimeForRoute(paymentRoute)
    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    const totalMinor = toMinorCurrencyAmount(total, currency)
    const stockReservations = buildStockReservations(
      normalizedItems.map((item) => ({
        variantId: item.variantId,
        productId: item.stockProductId,
        variantName: item.variantName,
        quantity: item.quantity,
        stockQuantity: item.stockQuantity,
      }))
    )

    let orderResult: {
      order: {
        id: string
        orderNumber: string
        total: number
        status: string
        _count: {
          items: number
        }
      }
      payment: {
        id: string
      }
    } | null = null
    let attempts = 0
    while (!orderResult && attempts < 5) {
      attempts += 1
      try {
        orderResult = await db.$transaction(async (tx) => {
          await reserveVariantStock(tx, stockReservations)

          const linkedClient =
            client ||
            (await tx.client.upsert({
              where: {
                email_studioId: {
                  email: resolvedCustomer.email.toLowerCase(),
                  studioId: studio.id,
                },
              },
              create: {
                email: resolvedCustomer.email.toLowerCase(),
                ...parseCustomerName(resolvedCustomer.name),
                phone: resolvedCustomer.phone || null,
                studioId: studio.id,
              },
              update: {
                firstName: parseCustomerName(resolvedCustomer.name).firstName,
                lastName: parseCustomerName(resolvedCustomer.name).lastName,
                phone: resolvedCustomer.phone || undefined,
                isActive: true,
              },
            }))

          const createdOrder = await tx.merchOrder.create({
            data: {
              orderNumber: buildOrderNumber(),
              storeId: store.id,
              clientId: linkedClient.id,
              customerEmail: resolvedCustomer.email,
              customerName: resolvedCustomer.name,
              customerPhone: resolvedCustomer.phone,
              shippingName: resolvedCustomer.shippingName,
              shippingAddress: resolvedCustomer.shippingAddress,
              shippingAddress2: resolvedCustomer.shippingAddress2,
              shippingCity: resolvedCustomer.shippingCity,
              shippingState: resolvedCustomer.shippingState,
              shippingZip: resolvedCustomer.shippingZip,
              shippingCountry: resolvedCustomer.shippingCountry || "US",
              subtotal,
              shippingCost,
              taxAmount,
              discount,
              total,
              paymentStatus: "pending",
              paymentMethod: "ONLINE",
              status: "PENDING",
              notes: stockReservations.length > 0
                ? "Created from customer storefront checkout; awaiting Stripe checkout; inventory reserved"
                : "Created from customer storefront checkout; awaiting Stripe checkout",
              items: {
                create: normalizedItems.map((item) => ({
                  studioProductId: item.studioProductId,
                  variantId: item.variantId,
                  productName: item.productName,
                  variantName: item.variantName,
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                  totalPrice: item.totalPrice,
                  hasCustomLogo: item.hasCustomLogo,
                  logoUrl: item.logoUrl || null,
                })),
              },
            },
            include: {
              _count: {
                select: {
                  items: true,
                },
              },
            },
          })

          const payment = await tx.payment.create({
            data: {
              studioId: studio.id,
              clientId: linkedClient.id,
              amount: totalMinor,
              currency,
              status: "PENDING",
              description: `Store order ${createdOrder.orderNumber}`,
              origin: "STORE",
              collectionMethod: "ONLINE",
              stripeConnectedAccountId: paymentRoute.accountScopeId,
              stripeProcessor: paymentRoute.processor,
            },
            select: { id: true },
          })

          await tx.merchOrder.update({
            where: { id: createdOrder.id },
            data: { paymentId: payment.id },
          })

          return { order: createdOrder, payment }
        })
      } catch (createError) {
        const message = createError instanceof Error ? createError.message : "Unknown error"
        if (!message.includes("Unique constraint")) {
          throw createError
        }
      }
    }

    if (!orderResult) {
      return NextResponse.json({ error: "Failed to create order. Please retry." }, { status: 500 })
    }

    try {
      const stripe = runtime.stripe
      const origin = request.nextUrl.origin
      const checkoutSession = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
          customer_email: resolvedCustomer.email,
          line_items: [
            ...normalizedItems.map((item) => ({
              quantity: item.quantity,
              price_data: {
                currency,
                unit_amount: toMinorCurrencyAmount(item.unitPrice, currency),
                product_data: {
                  name: item.variantName ? `${item.productName} - ${item.variantName}` : item.productName,
                  metadata: {
                    studioProductId: item.studioProductId,
                    variantId: item.variantId || "",
                  },
                },
              },
            })),
            ...(shippingCost > 0
              ? [
                  {
                    quantity: 1,
                    price_data: {
                      currency,
                      unit_amount: toMinorCurrencyAmount(shippingCost, currency),
                      product_data: { name: "Shipping" },
                    },
                  },
                ]
              : []),
          ],
          metadata: {
            source: "public_store_checkout",
            orderId: orderResult.order.id,
            paymentId: orderResult.payment.id,
            studioId: studio.id,
            subdomain,
            ...getStripeMetadata(paymentRoute.processor),
          },
          payment_intent_data: {
            metadata: {
              source: "public_store_checkout",
              orderId: orderResult.order.id,
              paymentId: orderResult.payment.id,
              studioId: studio.id,
              subdomain,
              ...getStripeMetadata(paymentRoute.processor),
            },
          },
          success_url: `${origin}/${subdomain}/account?storeOrder=${encodeURIComponent(orderResult.order.orderNumber)}`,
          cancel_url: `${origin}/${subdomain}/store/cart?checkout=cancelled`,
        },
        getStripeRequestOptions(runtime)
      )

      await db.payment.update({
        where: { id: orderResult.payment.id },
        data: { stripeCheckoutSessionId: checkoutSession.id },
      })

      return NextResponse.json({
        success: true,
        checkoutUrl: checkoutSession.url,
        connectedAccountId: runtime.connectedAccountId,
        publishableKey: runtime.publishableKey,
        order: {
          id: orderResult.order.id,
          orderNumber: orderResult.order.orderNumber,
          total: orderResult.order.total,
          totalMinor,
          currency,
          itemCount: orderResult.order._count.items,
          status: orderResult.order.status,
          paymentStatus: "pending",
          paymentId: orderResult.payment.id,
        },
      })
    } catch (stripeError) {
      const message = stripeError instanceof Error ? stripeError.message : "Failed to initialize checkout"
      if (stockReservations.length > 0) {
        await restoreVariantStock(db, stockReservations)
      }
      await db.payment.update({
        where: { id: orderResult.payment.id },
        data: { status: "FAILED", failureMessage: message },
      })
      await db.merchOrder.update({
        where: { id: orderResult.order.id },
        data: {
          paymentStatus: "failed",
          status: "PENDING",
          notes: `Stripe checkout initialization failed; inventory restored. ${message}`,
        },
      })

      return NextResponse.json({ error: "Failed to initialize payment" }, { status: 500 })
    }
  } catch (error) {
    console.error("Failed to checkout store order:", error)
    if (error instanceof Error && (error.message.startsWith("Only ") || error.message.includes("Inventory reservation"))) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to place order" }, { status: 500 })
  }
}
