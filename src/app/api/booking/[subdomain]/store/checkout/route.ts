import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import { buildStockReservations, reserveVariantStock, restoreVariantStock } from "@/lib/store/inventory-reservations"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import { resolveRyftPaymentRoute, type RyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftCreatePaymentOperationReservation,
  createRyftPaymentSessionForReservedPayment,
} from "@/lib/ryft-payment-service"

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
    const rawExpectedCurrency = body?.currency
    const expectedCurrency =
      typeof rawExpectedCurrency === "string" && /^[a-z]{3}$/i.test(rawExpectedCurrency.trim())
        ? normalizeCurrencyCode(rawExpectedCurrency)
        : null
    if (rawExpectedCurrency !== undefined && !expectedCurrency) {
      return NextResponse.json({ error: "Payment currency is invalid" }, { status: 400 })
    }

    if (items.length === 0) {
      return NextResponse.json({ error: "Cart is empty" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        paymentProvider: true,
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

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    const client =
      decoded && decoded.studioId === studio.id
        ? await db.client.findFirst({
            where: { id: decoded.clientId, studioId: studio.id, isActive: true },
          })
        : null
    if (!client) {
      return NextResponse.json(
        { error: "Please sign in before checking out" },
        { status: 401 }
      )
    }

    const resolvedCustomer: CheckoutCustomerInput = {
      // An authenticated identity always wins over public form fields. In
      // particular, a guest who knows an existing client's email must not be
      // able to rewrite that client's profile through storefront checkout.
      email: (client?.email || customer.email || "").trim(),
      name: (`${client?.firstName || ""} ${client?.lastName || ""}`.trim() || customer.name || "").trim(),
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

    const provider = resolvePaymentProviderForStudio(studio)
    let ryftRoute: RyftPaymentRoute | null = null
    let paymentRoute: ReturnType<typeof resolveStripePaymentRoute> | null = null
    if (provider === PAYMENT_PROVIDER_RYFT) {
      try {
        ryftRoute = await resolveRyftPaymentRoute({
          studioId: studio.id,
          ...(expectedCurrency ? { currency: expectedCurrency } : {}),
        })
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Studio is not connected to Ryft" },
          { status: 400 }
        )
      }
    } else {
      paymentRoute = resolveStripePaymentRoute(studio, { currency: studio.stripeCurrency })
      try {
        await verifyStripePaymentRouteCanCharge(paymentRoute)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Studio is not connected to Stripe" },
          { status: 400 }
        )
      }
    }

    const runtime = paymentRoute ? getStripeRuntimeForRoute(paymentRoute) : null
    const currency = normalizeCurrencyCode(
      ryftRoute?.currency || paymentRoute?.currency || studio.stripeCurrency
    )
    const totalMinor = toMinorCurrencyAmount(total, currency)
    if (provider === PAYMENT_PROVIDER_RYFT && totalMinor < 30) {
      return NextResponse.json(
        { error: "Ryft requires an order total of at least 30 minor currency units" },
        { status: 400 }
      )
    }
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
        clientId: string
      }
    } | null = null
    let attempts = 0
    while (!orderResult && attempts < 5) {
      attempts += 1
      try {
        orderResult = await db.$transaction(async (tx) => {
          // Stripe Checkout has a bounded provider-side expiry, so its legacy
          // flow keeps a short stock hold. Ryft PendingPayment sessions cannot
          // be safely expired/deleted; reserve Ryft stock only after capture so
          // an abandoned client secret cannot exhaust inventory.
          if (provider !== PAYMENT_PROVIDER_RYFT) {
            await reserveVariantStock(tx, stockReservations)
          }

          const linkedClient = client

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
              notes:
                provider === PAYMENT_PROVIDER_RYFT
                  ? "Created from customer storefront checkout; awaiting RYFT capture; inventory will be reserved atomically at fulfilment"
                  : stockReservations.length > 0
                    ? `Created from customer storefront checkout; awaiting ${provider} checkout; inventory reserved`
                    : `Created from customer storefront checkout; awaiting ${provider} checkout`,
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
              provider,
              providerAccountScopeId:
                ryftRoute?.accountScopeId || paymentRoute?.accountScopeId || null,
              checkoutContext: {
                kind: "store_order",
                orderId: createdOrder.id,
                studioId: studio.id,
                clientId: linkedClient.id,
                inventoryReservationMode:
                  provider === PAYMENT_PROVIDER_RYFT ? "CAPTURE" : "CHECKOUT",
              },
              stripeConnectedAccountId: paymentRoute?.accountScopeId || null,
              stripeProcessor: paymentRoute?.processor || "PRIMARY",
            },
            select: { id: true, clientId: true },
          })

          if (provider === PAYMENT_PROVIDER_RYFT && ryftRoute) {
            const checkoutContext = {
              kind: "store_order",
              orderId: createdOrder.id,
              studioId: studio.id,
              clientId: linkedClient.id,
              inventoryReservationMode: "CAPTURE" as const,
            }
            const reservation = buildRyftCreatePaymentOperationReservation({
              paymentId: payment.id,
              studioId: studio.id,
              clientId: linkedClient.id,
              accountScopeId: ryftRoute.accountScopeId,
              amountMinor: totalMinor,
              currency,
              paymentType: "Standard",
              checkoutContext,
            })
            await tx.paymentOperation.create({
              data: {
                provider: "RYFT",
                accountScopeId: ryftRoute.accountScopeId,
                operationKey: reservation.operationKey,
                type: "CREATE_PAYMENT",
                status: "RESERVED",
                requestFingerprint: reservation.requestFingerprint,
                requestMetadata: reservation.requestMetadata,
                amountMinor: totalMinor,
                currency,
                studioId: studio.id,
                paymentId: payment.id,
              },
            })
          }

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

    if (provider === PAYMENT_PROVIDER_RYFT && ryftRoute) {
      try {
        const origin = request.nextUrl.origin
        const ryftCheckout = await createRyftPaymentSessionForReservedPayment({
          paymentId: orderResult.payment.id,
          studioId: studio.id,
          client: {
            id: orderResult.payment.clientId,
            email: resolvedCustomer.email,
            firstName: parseCustomerName(resolvedCustomer.name).firstName,
            lastName: parseCustomerName(resolvedCustomer.name).lastName,
          },
          route: ryftRoute,
          amountMinor: totalMinor,
          currency,
          description: `Store order ${orderResult.order.orderNumber}`,
          checkoutContext: {
            kind: "store_order",
            orderId: orderResult.order.id,
            studioId: studio.id,
            clientId: orderResult.payment.clientId,
            inventoryReservationMode: "CAPTURE",
          },
          paymentType: "Standard",
          returnUrl: `${origin}/${subdomain}/store/cart`,
        })

        return NextResponse.json({
          success: true,
          provider: "RYFT",
          paymentType: ryftCheckout.paymentType,
          clientSecret: ryftCheckout.clientSecret,
          paymentSessionId: ryftCheckout.paymentSession.id,
          providerPaymentSessionId: ryftCheckout.paymentSession.id,
          paymentId: orderResult.payment.id,
          publicKey: ryftRoute.publicKey,
          accountId: ryftRoute.providerAccountId,
          merchantName: studio.name,
          merchantCountryCode: ryftRoute.country || undefined,
          currency,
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
      } catch (ryftError) {
        const message = ryftError instanceof Error ? ryftError.message : "Failed to initialize checkout"
        const operation = await db.paymentOperation.findFirst({
          where: {
            paymentId: orderResult.payment.id,
            provider: "RYFT",
            type: "CREATE_PAYMENT",
          },
          orderBy: { createdAt: "desc" },
          select: { status: true },
        })
        const ambiguous =
          operation?.status === "IN_PROGRESS" ||
          operation?.status === "RETRYABLE_FAILED" ||
          operation?.status === "SUCCEEDED"
        if (ambiguous) {
          await db.payment.update({
            where: { id: orderResult.payment.id },
            data: { status: "PROCESSING", failureMessage: message },
          })
          return NextResponse.json(
            {
              error: "Payment initialization is being reconciled. Do not submit another order.",
              paymentId: orderResult.payment.id,
              order: {
                id: orderResult.order.id,
                orderNumber: orderResult.order.orderNumber,
              },
            },
            { status: 503 }
          )
        }

        await db.$transaction([
          db.payment.update({
            where: { id: orderResult.payment.id },
            data: { status: "FAILED", failureMessage: message },
          }),
          db.merchOrder.update({
            where: { id: orderResult.order.id },
            data: {
              paymentStatus: "failed",
              status: "CANCELLED",
              notes: `Ryft checkout initialization failed; inventory restored. ${message}`,
            },
          }),
        ])
        return NextResponse.json({ error: "Failed to initialize payment" }, { status: 500 })
      }
    }

    try {
      if (!runtime || !paymentRoute) throw new Error("Stripe checkout route is unavailable")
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
