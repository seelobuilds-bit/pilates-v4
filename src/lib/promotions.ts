import { Prisma } from "@prisma/client"
import { db } from "./db"
import { normalizeCurrencyCode } from "./currency-minor-units"

export const PROMOTION_RESERVATION_MINUTES = 30
export const MIN_PROMOTION_PAYMENT_MINOR = 50
export const PROMOTION_PURCHASE_TYPES = ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] as const

export type PromotionPurchaseType = (typeof PROMOTION_PURCHASE_TYPES)[number]
export type PromotionDiscountType = "PERCENT_OFF" | "AMOUNT_OFF"

export type PromotionEligibilityInput = {
  studioId: string
  clientId: string
  bookingType: PromotionPurchaseType
  locationId: string
  classTypeId: string
  currency: string
  subtotalMinor: number
}

type PromotionRecord = {
  id: string
  studioId: string
  name: string
  code: string
  normalizedCode: string
  active: boolean
  discountType: PromotionDiscountType
  percentOff: number | null
  amountOffMinor: number | null
  currency: string | null
  minimumSubtotalMinor: number | null
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  newClientsOnly: boolean
  appliesTo: PromotionPurchaseType[]
  locationIds: string[]
  classTypeIds: string[]
}

export class PromotionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400
  ) {
    super(message)
  }
}

export function normalizePromotionCode(value: unknown) {
  if (typeof value !== "string") return ""
  return value.trim().toUpperCase()
}

export function validatePromotionCode(value: unknown) {
  const code = normalizePromotionCode(value)
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) {
    throw new PromotionError(
      "INVALID_CODE",
      "Discount codes must be 3-32 characters using letters, numbers, hyphens, or underscores."
    )
  }
  return code
}

export function promotionPurchaseTypeFromBookingType(value: unknown): PromotionPurchaseType {
  if (value === "single") return "SINGLE"
  if (value === "intro") return "INTRO"
  if (value === "pack") return "PACK"
  if (value === "recurring") return "MEMBERSHIP"
  throw new PromotionError("INVALID_PURCHASE_TYPE", "This purchase type cannot use a discount code.")
}

export function calculatePromotionDiscount(input: {
  subtotalMinor: number
  discountType: PromotionDiscountType
  percentOff: number | null
  amountOffMinor: number | null
}) {
  if (!Number.isSafeInteger(input.subtotalMinor) || input.subtotalMinor <= 1) {
    throw new PromotionError("INVALID_SUBTOTAL", "This checkout does not have an amount that can be discounted.")
  }

  const requested = input.discountType === "PERCENT_OFF"
    ? Math.round(input.subtotalMinor * Number(input.percentOff || 0) / 100)
    : Number(input.amountOffMinor || 0)
  if (!Number.isSafeInteger(requested) || requested <= 0) {
    throw new PromotionError("INVALID_DISCOUNT", "This discount code has an invalid value.")
  }

  const finalAmountMinor = input.subtotalMinor - requested
  if (finalAmountMinor < MIN_PROMOTION_PAYMENT_MINOR) {
    throw new PromotionError(
      "DISCOUNT_TOO_LARGE",
      "This code would reduce the checkout below the minimum card payment. Choose a smaller discount."
    )
  }
  return {
    discountAmountMinor: requested,
    finalAmountMinor,
  }
}

function assertPromotionEligibility(
  promotion: PromotionRecord,
  input: PromotionEligibilityInput,
  now: Date
) {
  if (!promotion.active) {
    throw new PromotionError("INACTIVE", "This discount code is no longer active.")
  }
  if (promotion.startsAt && promotion.startsAt > now) {
    throw new PromotionError("NOT_STARTED", "This discount code is not active yet.")
  }
  if (promotion.endsAt && promotion.endsAt <= now) {
    throw new PromotionError("EXPIRED", "This discount code has expired.")
  }
  if (!promotion.appliesTo.includes(input.bookingType)) {
    throw new PromotionError("NOT_APPLICABLE", "This discount code does not apply to the selected purchase.")
  }
  if (promotion.locationIds.length > 0 && !promotion.locationIds.includes(input.locationId)) {
    throw new PromotionError("LOCATION_RESTRICTED", "This discount code is not available at the selected location.")
  }
  if (promotion.classTypeIds.length > 0 && !promotion.classTypeIds.includes(input.classTypeId)) {
    throw new PromotionError("CLASS_RESTRICTED", "This discount code does not apply to the selected class type.")
  }
  const currency = normalizeCurrencyCode(input.currency)
  if (promotion.discountType === "AMOUNT_OFF" && normalizeCurrencyCode(promotion.currency) !== currency) {
    throw new PromotionError("CURRENCY_MISMATCH", "This fixed discount is for a different currency.")
  }
  if (promotion.minimumSubtotalMinor && input.subtotalMinor < promotion.minimumSubtotalMinor) {
    throw new PromotionError("MINIMUM_NOT_MET", "This checkout does not meet the discount code minimum spend.")
  }
}

type ClientOpenCheckoutHold =
  // A provider checkout (payment operation) still waiting for the client.
  | { redemptionId: string; operationId: string; paymentId?: undefined }
  // The older direct Stripe card form: an unpaid PaymentIntent.
  | { redemptionId: string; paymentId: string; operationId?: undefined }

// Holds this client has on checkouts that are still waiting for them to pay,
// such as a payment page they refreshed, went back from or closed. Starting a
// new checkout replaces those, so they should not stop the client using the
// code again. Oldest first.
async function findClientOpenCheckoutHolds(
  client: Prisma.TransactionClient | typeof db,
  input: {
    promotionId: string
    clientId: string
    now: Date
    exceptReservationKey?: string
  }
): Promise<ClientOpenCheckoutHold[]> {
  const holds = await client.promotionRedemption.findMany({
    where: {
      promotionId: input.promotionId,
      clientId: input.clientId,
      status: "RESERVED",
      reservationExpiresAt: { gt: input.now },
      paymentId: { not: null },
      ...(input.exceptReservationKey
        ? { reservationKey: { not: input.exceptReservationKey } }
        : {}),
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, paymentId: true },
  })
  if (holds.length === 0) return []
  const paymentIds = holds.map((hold) => hold.paymentId as string)
  const [operations, payments] = await Promise.all([
    client.paymentOperation.findMany({
      where: { type: "CREATE_PAYMENT", paymentId: { in: paymentIds } },
      select: { id: true, paymentId: true, status: true },
    }),
    client.payment.findMany({
      where: { id: { in: paymentIds } },
      select: { id: true, status: true, stripePaymentIntentId: true },
    }),
  ])
  const operationByPaymentId = new Map(operations.map((operation) => [operation.paymentId, operation]))
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]))
  return holds.flatMap((hold): ClientOpenCheckoutHold[] => {
    const paymentId = hold.paymentId as string
    const operation = operationByPaymentId.get(paymentId)
    if (operation) {
      return operation.status === "REQUIRES_ACTION"
        ? [{ redemptionId: hold.id, operationId: operation.id }]
        : []
    }
    // A declined card leaves the PaymentIntent open for another attempt, so
    // FAILED is still an unfinished checkout here; closing it cancels it with
    // Stripe first.
    const payment = paymentById.get(paymentId)
    return payment?.stripePaymentIntentId && (payment.status === "PENDING" || payment.status === "FAILED")
      ? [{ redemptionId: hold.id, paymentId }]
      : []
  })
}

type StripeCardPayment = {
  stripePaymentIntentId: string
  stripeProcessor: string
  stripeConnectedAccountId: string | null
  studio: { stripeAccountId: string | null }
}

// Asks Stripe to cancel the PaymentIntent and returns its status afterwards
// ("canceled" when it can no longer be paid), or null if Stripe can't say.
async function cancelStripePaymentIntent(payment: StripeCardPayment): Promise<string | null> {
  const { getStripeRequestOptions, getStripeRuntime } = await import("./stripe-payment-processor")
  const runtime = getStripeRuntime(
    payment.stripeProcessor,
    payment.stripeConnectedAccountId || payment.studio.stripeAccountId
  )
  const requestOptions = getStripeRequestOptions(runtime)
  try {
    return (await runtime.stripe.paymentIntents.cancel(payment.stripePaymentIntentId, {}, requestOptions)).status
  } catch {
    return runtime.stripe.paymentIntents
      .retrieve(payment.stripePaymentIntentId, {}, requestOptions)
      .then((intent) => intent.status)
      .catch(() => null)
  }
}

// Cancels the unpaid PaymentIntent with Stripe, and only once Stripe confirms
// it can no longer be paid gives the code back. A PaymentIntent that went
// through (or may be going through) keeps its hold.
async function closeStripeCardCheckout(
  hold: { redemptionId: string; paymentId: string },
  cancelIntent: (payment: StripeCardPayment) => Promise<string | null>
) {
  const payment = await db.payment.findUnique({
    where: { id: hold.paymentId },
    select: {
      id: true,
      status: true,
      stripePaymentIntentId: true,
      stripeProcessor: true,
      stripeConnectedAccountId: true,
      studio: { select: { stripeAccountId: true } },
    },
  })
  if (!payment?.stripePaymentIntentId || (payment.status !== "PENDING" && payment.status !== "FAILED")) return
  const intentStatus = await cancelIntent({ ...payment, stripePaymentIntentId: payment.stripePaymentIntentId })
  if (intentStatus !== "canceled") return
  const now = new Date()
  await db.$transaction([
    db.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: { status: "FAILED", failureMessage: "The customer started a new checkout before paying this one." },
    }),
    db.promotionRedemption.updateMany({
      where: { id: hold.redemptionId, status: "RESERVED" },
      data: { status: "RELEASED", releasedAt: now },
    }),
  ])
}

async function assertUsageEligibility(
  tx: Prisma.TransactionClient,
  promotion: PromotionRecord,
  input: PromotionEligibilityInput,
  now: Date,
  ignoredRedemptionIds: string[] = []
) {
  const activeReservationWhere = {
    OR: [
      { status: "REDEEMED" as const },
      { status: "RESERVED" as const, reservationExpiresAt: { gt: now } },
    ],
    ...(ignoredRedemptionIds.length > 0 ? { id: { notIn: ignoredRedemptionIds } } : {}),
  }
  const [totalUsage, clientUsage, priorBookings] = await Promise.all([
    tx.promotionRedemption.count({
      where: { promotionId: promotion.id, ...activeReservationWhere },
    }),
    tx.promotionRedemption.count({
      where: { promotionId: promotion.id, clientId: input.clientId, ...activeReservationWhere },
    }),
    promotion.newClientsOnly
      ? tx.booking.count({
          where: {
            studioId: input.studioId,
            clientId: input.clientId,
            status: { not: "CANCELLED" },
          },
        })
      : Promise.resolve(0),
  ])

  if (promotion.maxRedemptions !== null && totalUsage >= promotion.maxRedemptions) {
    throw new PromotionError("LIMIT_REACHED", "This discount code has reached its redemption limit.")
  }
  if (clientUsage >= promotion.maxRedemptionsPerClient) {
    throw new PromotionError("CLIENT_LIMIT_REACHED", "You have already used this discount code.")
  }
  if (promotion.newClientsOnly && priorBookings > 0) {
    throw new PromotionError("NEW_CLIENTS_ONLY", "This discount code is only available before your first booking.")
  }
}

function promotionResult(promotion: PromotionRecord, subtotalMinor: number) {
  const pricing = calculatePromotionDiscount({
    subtotalMinor,
    discountType: promotion.discountType,
    percentOff: promotion.percentOff,
    amountOffMinor: promotion.amountOffMinor,
  })
  return {
    promotionId: promotion.id,
    name: promotion.name,
    code: promotion.code,
    discountType: promotion.discountType,
    ...pricing,
  }
}

export async function previewPromotionForCheckout(
  codeValue: unknown,
  input: PromotionEligibilityInput
) {
  const normalizedCode = validatePromotionCode(codeValue)
  return db.$transaction(async (tx) => {
    const promotion = await tx.promotion.findUnique({
      where: { studioId_normalizedCode: { studioId: input.studioId, normalizedCode } },
    }) as PromotionRecord | null
    if (!promotion) throw new PromotionError("NOT_FOUND", "Discount code not found.", 404)
    const now = new Date()
    assertPromotionEligibility(promotion, input, now)
    const openCheckoutHolds = await findClientOpenCheckoutHolds(tx, {
      promotionId: promotion.id,
      clientId: input.clientId,
      now,
    })
    await assertUsageEligibility(
      tx,
      promotion,
      input,
      now,
      openCheckoutHolds.map((hold) => hold.redemptionId)
    )
    return promotionResult(promotion, input.subtotalMinor)
  })
}

/**
 * Before a client starts a new checkout with a code, close their own
 * unfinished checkouts that hold the same code, as many as it takes for the
 * new checkout to fit the code's limits. Closing only happens while the
 * checkout is still waiting for the client; one the client has already paid
 * (or may be paying) is kept and still counts.
 */
export async function releaseClientOpenCheckoutsForPromotion(
  input: {
    studioId: string
    clientId: string
    code: unknown
    reservationKey: string
  },
  // Tests replace the Stripe call; the app always uses the real one.
  options: { cancelStripePaymentIntent?: (payment: StripeCardPayment) => Promise<string | null> } = {}
) {
  const normalizedCode = normalizePromotionCode(input.code)
  if (!normalizedCode) return
  const promotion = await db.promotion.findUnique({
    where: { studioId_normalizedCode: { studioId: input.studioId, normalizedCode } },
    select: { id: true, maxRedemptions: true, maxRedemptionsPerClient: true },
  })
  if (!promotion) return
  const now = new Date()
  const openCheckoutHolds = await findClientOpenCheckoutHolds(db, {
    promotionId: promotion.id,
    clientId: input.clientId,
    now,
    exceptReservationKey: input.reservationKey,
  })
  if (openCheckoutHolds.length === 0) return

  const activeReservationWhere = {
    promotionId: promotion.id,
    reservationKey: { not: input.reservationKey },
    OR: [
      { status: "REDEEMED" as const },
      { status: "RESERVED" as const, reservationExpiresAt: { gt: now } },
    ],
  }
  const [totalUsage, clientUsage] = await Promise.all([
    db.promotionRedemption.count({ where: activeReservationWhere }),
    db.promotionRedemption.count({
      where: { ...activeReservationWhere, clientId: input.clientId },
    }),
  ])
  const needed = Math.max(
    clientUsage - promotion.maxRedemptionsPerClient + 1,
    promotion.maxRedemptions === null ? 0 : totalUsage - promotion.maxRedemptions + 1,
    0
  )
  if (needed === 0) return
  // Loaded here so the pricing helpers above stay free of the payments
  // module (and its import aliases) for scripts and settlement code.
  const { abandonProviderCheckoutOperation } = await import("./payments/payment-operation-service")
  for (const hold of openCheckoutHolds.slice(0, needed)) {
    // Tidying an old checkout must never stop the new one: if it can't be
    // closed, its hold stays and the code limit decides as before.
    try {
      if (hold.paymentId === undefined) {
        await abandonProviderCheckoutOperation({ operationId: hold.operationId })
      } else {
        await closeStripeCardCheckout(hold, options.cancelStripePaymentIntent ?? cancelStripePaymentIntent)
      }
    } catch (error) {
      console.error("Could not close an unfinished checkout holding a discount code:", error)
    }
  }
}

export async function reservePromotionForCheckout(input: PromotionEligibilityInput & {
  code: unknown
  reservationKey: string
  metadata?: Prisma.InputJsonValue
}) {
  const normalizedCode = validatePromotionCode(input.code)
  if (!/^[A-Za-z0-9:_-]{8,180}$/.test(input.reservationKey)) {
    throw new PromotionError("INVALID_RESERVATION", "The discount checkout attempt is invalid.")
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.promotionRedemption.findUnique({
      where: { reservationKey: input.reservationKey },
      include: { promotion: true },
    })
    if (existing) {
      if (
        existing.status !== "RESERVED" ||
        existing.reservationExpiresAt <= new Date() ||
        existing.studioId !== input.studioId ||
        existing.clientId !== input.clientId ||
        existing.codeSnapshot !== normalizedCode ||
        existing.bookingType !== input.bookingType ||
        existing.subtotalMinor !== input.subtotalMinor ||
        normalizeCurrencyCode(existing.currency) !== normalizeCurrencyCode(input.currency)
      ) {
        throw new PromotionError("RESERVATION_CONFLICT", "This checkout changed after the discount was applied. Apply the code again.", 409)
      }
      return {
        redemptionId: existing.id,
        ...promotionResult(existing.promotion as PromotionRecord, input.subtotalMinor),
      }
    }

    const promotion = await tx.promotion.findUnique({
      where: { studioId_normalizedCode: { studioId: input.studioId, normalizedCode } },
    }) as PromotionRecord | null
    if (!promotion) throw new PromotionError("NOT_FOUND", "Discount code not found.", 404)

    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Promotion" WHERE id = ${promotion.id} FOR UPDATE`)
    const lockedPromotion = await tx.promotion.findUnique({ where: { id: promotion.id } }) as PromotionRecord | null
    if (!lockedPromotion) throw new PromotionError("NOT_FOUND", "Discount code not found.", 404)

    const now = new Date()
    await tx.promotionRedemption.updateMany({
      where: {
        promotionId: lockedPromotion.id,
        status: "RESERVED",
        reservationExpiresAt: { lte: now },
      },
      data: { status: "EXPIRED", releasedAt: now },
    })
    assertPromotionEligibility(lockedPromotion, input, now)
    await assertUsageEligibility(tx, lockedPromotion, input, now)
    const calculated = promotionResult(lockedPromotion, input.subtotalMinor)
    const reservationExpiresAt = new Date(now.getTime() + PROMOTION_RESERVATION_MINUTES * 60_000)
    const redemption = await tx.promotionRedemption.create({
      data: {
        promotionId: lockedPromotion.id,
        studioId: input.studioId,
        clientId: input.clientId,
        reservationKey: input.reservationKey,
        codeSnapshot: lockedPromotion.code,
        nameSnapshot: lockedPromotion.name,
        bookingType: input.bookingType,
        subtotalMinor: input.subtotalMinor,
        discountAmountMinor: calculated.discountAmountMinor,
        currency: normalizeCurrencyCode(input.currency),
        reservationExpiresAt,
        metadata: input.metadata,
      },
    })
    return { redemptionId: redemption.id, ...calculated }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function releasePromotionReservation(redemptionId: string | null | undefined) {
  if (!redemptionId) return
  await db.promotionRedemption.updateMany({
    where: { id: redemptionId, status: "RESERVED", paymentId: null },
    data: { status: "RELEASED", releasedAt: new Date() },
  })
}

export async function redeemPromotionForPayment(
  tx: Prisma.TransactionClient,
  paymentId: string
) {
  await tx.promotionRedemption.updateMany({
    where: { paymentId, status: "RESERVED" },
    data: { status: "REDEEMED", redeemedAt: new Date() },
  })
}

export function promotionErrorResponse(error: unknown) {
  if (error instanceof PromotionError) {
    return { error: error.message, code: error.code, status: error.status }
  }
  return null
}
