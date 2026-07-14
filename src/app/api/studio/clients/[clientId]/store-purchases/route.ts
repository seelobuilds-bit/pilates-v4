import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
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
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { resolveRyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftStoredPaymentOperationReservation,
  chargeRyftStoredPaymentMethod,
} from "@/lib/provider-off-session-payments"
import { fulfilStorePayment } from "@/lib/commerce-payment-fulfillment"
import {
  buildProviderManualChargePaymentId,
  validateManualChargeRequestId,
} from "@/lib/payments/manual-charge"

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
        paymentProvider: true,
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
    const requestId = String(
      body?.requestId || request.headers.get("idempotency-key") || ""
    ).trim()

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

    let paymentProvider: "STRIPE" | "RYFT"
    try {
      paymentProvider = resolvePaymentProviderForStudio(access.studio)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Payment provider is not ready" },
        { status: 400 }
      )
    }
    if (paymentProvider === "RYFT" && collectionMethod === "TAP_TO_PAY") {
      return NextResponse.json(
        {
          error:
            "Ryft Tap to Pay is not configured in this build. Use an authorized saved card or record an external collection outside this flow.",
        },
        { status: 400 }
      )
    }
    if (paymentProvider === "RYFT") {
      try {
        validateManualChargeRequestId(requestId)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Invalid requestId" },
          { status: 400 }
        )
      }
    }

    const price = selectedVariant?.price ?? storeProduct.price
    const subtotal = price * quantity
    const shippingCost = 0
    const taxAmount = 0
    const discount = 0
    const total = subtotal + shippingCost + taxAmount - discount
    let stripePaymentRoute: ReturnType<typeof resolveStripePaymentRoute> | null = null
    let ryftPaymentRoute: Awaited<ReturnType<typeof resolveRyftPaymentRoute>> | null = null
    try {
      if (paymentProvider === "RYFT") {
        ryftPaymentRoute = await resolveRyftPaymentRoute({
          studioId: access.studio.id,
          locationId,
          currency: access.studio.stripeCurrency,
        })
      } else {
        stripePaymentRoute = resolveStripePaymentRoute(access.studio, {
          locationId,
          currency: access.studio.stripeCurrency,
        })
      }
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Payment account is not ready" },
        { status: 400 }
      )
    }
    const currency = normalizeCurrencyCode(
      ryftPaymentRoute?.currency ||
        stripePaymentRoute?.currency ||
        access.studio.stripeCurrency ||
        "usd"
    )
    const totalInCents = toMinorCurrencyAmount(total, currency)
    if (paymentProvider === "RYFT" && totalInCents < 30) {
      return NextResponse.json(
        { error: "Ryft store charges must be at least 30 minor currency units" },
        { status: 400 }
      )
    }
    const reservedRyftPaymentId =
      paymentProvider === "RYFT"
        ? buildProviderManualChargePaymentId({
            studioId: access.studio.id,
            clientId: access.client.id,
            requestId,
            purpose: "client-store-purchase",
          })
        : null
    const preexistingRyftPayment = reservedRyftPaymentId
      ? await db.payment.findUnique({ where: { id: reservedRyftPaymentId } })
      : null
    const preexistingContext =
      preexistingRyftPayment?.checkoutContext &&
      typeof preexistingRyftPayment.checkoutContext === "object" &&
      !Array.isArray(preexistingRyftPayment.checkoutContext)
        ? preexistingRyftPayment.checkoutContext
        : null
    const preexistingInitialPaymentId =
      preexistingContext &&
      typeof preexistingContext.initialProviderPaymentId === "string"
        ? preexistingContext.initialProviderPaymentId
        : null
    const orderNumber = reservedRyftPaymentId
      ? `ORD-RYFT-${reservedRyftPaymentId.slice(-12).toUpperCase()}`
      : buildOrderNumber()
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
      if (stripePaymentRoute) {
        try {
          await verifyStripePaymentRouteCanCharge(stripePaymentRoute)
        } catch (error) {
          return NextResponse.json(
            { error: error instanceof Error ? error.message : "Studio is not connected to Stripe" },
            { status: 400 }
          )
        }
      }
    }

    const ryftStoredMethod =
      collectionMethod === "CARD_ON_FILE" && paymentProvider === "RYFT"
        ? await db.paymentMethodReference.findFirst({
            where: {
              studioId: access.studio.id,
              clientId: access.client.id,
              provider: "RYFT",
              accountScopeId: ryftPaymentRoute!.accountScopeId,
              ...(preexistingRyftPayment?.providerPaymentMethodId
                ? {
                    providerPaymentMethodId:
                      preexistingRyftPayment.providerPaymentMethodId,
                  }
                : {}),
              status: "ACTIVE",
              reusable: true,
              consents: {
                some: {
                  usage: "UNSCHEDULED",
                  status: "ACTIVE",
                  revokedAt: null,
                  ...(preexistingInitialPaymentId
                    ? { initialProviderPaymentId: preexistingInitialPaymentId }
                    : {}),
                },
              },
            },
            include: {
              consents: {
                where: {
                  usage: "UNSCHEDULED",
                  status: "ACTIVE",
                  revokedAt: null,
                  ...(preexistingInitialPaymentId
                    ? { initialProviderPaymentId: preexistingInitialPaymentId }
                    : {}),
                },
                orderBy: { consentVersion: "desc" },
                take: 1,
              },
            },
            orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
          })
        : null
    const ryftConsent = ryftStoredMethod?.consents[0]
    if (
      collectionMethod === "CARD_ON_FILE" &&
      paymentProvider === "RYFT" &&
      (!ryftStoredMethod || !ryftConsent) &&
      !preexistingRyftPayment
    ) {
      return NextResponse.json(
        {
          error:
            "The client has not authorized a reusable Ryft card for store purchases",
        },
        { status: 400 }
      )
    }

    const buildRyftStoreChargeInput = (paymentId: string, orderId: string) => ({
      paymentId,
      operationKey: `client-store-purchase:${requestId}`,
      studioId: access.studio.id,
      clientId: access.client.id,
      accountScopeId: ryftPaymentRoute!.accountScopeId,
      providerCustomerId: ryftStoredMethod!.providerCustomerId,
      providerPaymentMethodId: ryftStoredMethod!.providerPaymentMethodId,
      initialProviderPaymentId: ryftConsent!.initialProviderPaymentId,
      usage: "UNSCHEDULED" as const,
      amountMinor: totalInCents,
      currency,
      description: `${describeCollectionMethod(collectionMethod)} for ${storeProduct.customTitle || storeProduct.product.name}`.trim(),
      checkoutContext: {
        kind: "store_order",
        orderId,
        studioId: access.studio.id,
        clientId: access.client.id,
        requestId,
        initialProviderPaymentId: ryftConsent!.initialProviderPaymentId,
        storedCredentialUsage: "UNSCHEDULED",
        consentSource: "client_profile_store_purchase",
      },
    })

    const orderResult = await db.$transaction(async (tx) => {
      if (reservedRyftPaymentId) {
        const existingPayment = await tx.payment.findUnique({
          where: { id: reservedRyftPaymentId },
          include: { merchOrder: { include: { items: true } } },
        })
        if (existingPayment) {
          const existingOrder = existingPayment.merchOrder
          const existingItem = existingOrder?.items[0]
          if (
            existingPayment.provider !== "RYFT" ||
            existingPayment.studioId !== access.studio.id ||
            existingPayment.clientId !== access.client.id ||
            existingPayment.providerAccountScopeId !== ryftPaymentRoute!.accountScopeId ||
            (ryftStoredMethod &&
              existingPayment.providerPaymentMethodId !==
                ryftStoredMethod.providerPaymentMethodId) ||
            Math.trunc(existingPayment.amount) !== totalInCents ||
            normalizeCurrencyCode(existingPayment.currency) !== currency ||
            !existingOrder ||
            existingOrder.orderNumber !== orderNumber ||
            existingItem?.studioProductId !== storeProduct.id ||
            (existingItem.variantId || "") !== (selectedVariant?.variant.id || "") ||
            existingItem.quantity !== quantity
          ) {
            throw new Error("STORE_REQUEST_REPLAY_MISMATCH")
          }
          return {
            createdOrder: existingOrder,
            payment: existingPayment,
            replayed: true,
          }
        }
      }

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
          ...(reservedRyftPaymentId ? { id: reservedRyftPaymentId } : {}),
          studioId: access.studio.id,
          clientId: access.client.id,
          initiatedByUserId: access.session.user.id,
          amount: totalInCents,
          currency,
          status:
            collectionMethod === "CARD_ON_FILE"
              ? paymentProvider === "RYFT"
                ? "PENDING"
                : "PROCESSING"
              : "PENDING",
          description: `${describeCollectionMethod(collectionMethod)} for ${storeProduct.customTitle || storeProduct.product.name}`.trim(),
          origin: "STORE",
          collectionMethod,
          cardPresent: false,
          ...(paymentProvider === "RYFT"
            ? {
                provider: "RYFT" as const,
                providerAccountScopeId: ryftPaymentRoute!.accountScopeId,
                providerCustomerId: ryftStoredMethod!.providerCustomerId,
                providerPaymentMethodId: ryftStoredMethod!.providerPaymentMethodId,
                checkoutContext: buildRyftStoreChargeInput(
                  reservedRyftPaymentId!,
                  createdOrder.id
                ).checkoutContext,
              }
            : {
                provider: "STRIPE" as const,
                stripeConnectedAccountId: stripePaymentRoute!.accountScopeId,
                stripeProcessor: stripePaymentRoute!.processor,
              }),
        },
      })

      await tx.merchOrder.update({
        where: { id: createdOrder.id },
        data: { paymentId: payment.id },
      })

      if (paymentProvider === "RYFT" && collectionMethod === "CARD_ON_FILE") {
        await tx.paymentOperation.create({
          data: buildRyftStoredPaymentOperationReservation(
            buildRyftStoreChargeInput(payment.id, createdOrder.id)
          ),
        })
      }

      return { createdOrder, payment, replayed: false }
    })

    const currentOrder = orderResult.createdOrder

    if (collectionMethod === "CARD_ON_FILE") {
      if (paymentProvider === "RYFT") {
        if (orderResult.payment.status === "FAILED") {
          return NextResponse.json(
            {
              error: orderResult.payment.failureMessage || "The Ryft charge failed",
              orderNumber: currentOrder.orderNumber,
              paymentId: orderResult.payment.id,
              retryableWithNewRequest: true,
            },
            { status: 400 }
          )
        }
        try {
          if (orderResult.payment.status === "SUCCEEDED") {
            const fulfilled = await fulfilStorePayment(orderResult.payment.id)
            return NextResponse.json({ ok: true, replayed: true, order: fulfilled })
          }
          if (!ryftStoredMethod || !ryftConsent) {
            return NextResponse.json(
              {
                error:
                  "The existing Ryft charge is still pending reconciliation. Inventory remains reserved; do not create another order.",
                pending: true,
                order: {
                  id: currentOrder.id,
                  orderNumber: currentOrder.orderNumber,
                  paymentStatus: "processing",
                },
                paymentId: orderResult.payment.id,
              },
              { status: 409 }
            )
          }
          const charge = await chargeRyftStoredPaymentMethod(
            buildRyftStoreChargeInput(orderResult.payment.id, currentOrder.id)
          )
          if (charge.state !== "SUCCEEDED") {
            return NextResponse.json(
              {
                error:
                  "The Ryft charge is still being reconciled. Inventory remains reserved; do not create another order.",
                pending: true,
                order: {
                  id: currentOrder.id,
                  orderNumber: currentOrder.orderNumber,
                  paymentStatus: "processing",
                },
                paymentId: orderResult.payment.id,
              },
              { status: 409 }
            )
          }
          const fulfilled = await fulfilStorePayment(orderResult.payment.id)
          return NextResponse.json({ ok: true, replayed: orderResult.replayed, order: fulfilled })
        } catch (error) {
          const currentPayment = await db.payment.findUnique({
            where: { id: orderResult.payment.id },
            select: { status: true, failureMessage: true },
          })
          if (currentPayment?.status === "PROCESSING" || currentPayment?.status === "SUCCEEDED") {
            await db.merchOrder.update({
              where: { id: currentOrder.id },
              data: { paymentStatus: "processing", status: "PROCESSING" },
            })
            return NextResponse.json(
              {
                error:
                  "The Ryft charge outcome is still being reconciled. Inventory remains reserved; do not create another order.",
                pending: true,
                order: {
                  id: currentOrder.id,
                  orderNumber: currentOrder.orderNumber,
                  paymentStatus: "processing",
                },
                paymentId: orderResult.payment.id,
              },
              { status: 409 }
            )
          }

          const message =
            currentPayment?.failureMessage ||
            (error instanceof Error ? error.message : "Failed to charge client account")
          await db.$transaction(async (tx) => {
            if (currentOrder.paymentStatus !== "failed") {
              await restoreVariantStock(tx, stockReservations)
            }
            await tx.payment.update({
              where: { id: orderResult.payment.id },
              data: { status: "FAILED", failureMessage: message },
            })
            await tx.merchOrder.update({
              where: { id: currentOrder.id },
              data: { paymentStatus: "failed", status: "PENDING" },
            })
          })
          return NextResponse.json(
            {
              error: message,
              orderNumber: currentOrder.orderNumber,
              paymentId: orderResult.payment.id,
              retryableWithNewRequest: true,
            },
            { status: 400 }
          )
        }
      }

      const paymentRoute = stripePaymentRoute!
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
    if (error instanceof Error && error.message === "STORE_REQUEST_REPLAY_MISMATCH") {
      return NextResponse.json(
        { error: "requestId was already used for different immutable purchase details" },
        { status: 409 }
      )
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2002"
    ) {
      return NextResponse.json(
        {
          error:
            "This purchase request is already being processed. Refresh recent purchases and do not submit a second order.",
          pending: true,
        },
        { status: 409 }
      )
    }
    return NextResponse.json({ error: "Failed to create purchase" }, { status: 500 })
  }
}
