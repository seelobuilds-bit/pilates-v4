import { Prisma } from "@prisma/client"
import { db } from "./db"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "./currency-minor-units"

export const PROMOTION_RESERVATION_MINUTES = 30
export const MIN_PROMOTION_PAYMENT_MINOR = 50
export const PROMOTION_PURCHASE_TYPES = ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] as const
const PROMOTION_NOT_FOUND_MESSAGE = "We don't recognise that code. Check it and try again."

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
  // A code worth the whole price may make a class booking free (never a pack, membership or
  // credit purchase). Only the class booking checkout sets this.
  allowFreeClass?: boolean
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
  allowFree?: boolean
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

  // A voucher worth at least the class price makes the class free: the discount is capped at the
  // price and nothing is charged.
  if (input.allowFree && requested >= input.subtotalMinor) {
    return {
      discountAmountMinor: input.subtotalMinor,
      finalAmountMinor: 0,
    }
  }

  const finalAmountMinor = input.subtotalMinor - requested
  if (finalAmountMinor < MIN_PROMOTION_PAYMENT_MINOR) {
    throw new PromotionError(
      "DISCOUNT_TOO_LARGE",
      "This code would bring the price below the minimum card payment, so it can't be used on this purchase."
    )
  }
  return {
    discountAmountMinor: requested,
    finalAmountMinor,
  }
}

// Studios are in Ireland and the UK today; code dates are shown as a plain day and month.
const PROMOTION_MESSAGE_TIME_ZONE = "Europe/London"

function formatPromotionDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: PROMOTION_MESSAGE_TIME_ZONE }).format(date)
}

function formatPromotionAmount(amountMinor: number, currency: string) {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: currency.toUpperCase() }).format(
    toMajorCurrencyAmount(amountMinor, currency)
  )
}

const PURCHASE_TYPE_WORDS: Record<PromotionPurchaseType, string> = {
  SINGLE: "drop-in classes",
  INTRO: "the intro offer",
  PACK: "class packs",
  MEMBERSHIP: "memberships",
}

export function describePromotionPurchaseTypes(appliesTo: readonly PromotionPurchaseType[]) {
  const words = PROMOTION_PURCHASE_TYPES.filter((type) => appliesTo.includes(type)).map((type) => PURCHASE_TYPE_WORDS[type])
  if (words.length <= 1) return words[0] || "selected purchases"
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`
}

// Customers see these messages at checkout, so each one says plainly why the code can't be used.
function assertPromotionEligibility(
  promotion: PromotionRecord,
  input: PromotionEligibilityInput,
  now: Date
) {
  if (!promotion.active) {
    throw new PromotionError("INACTIVE", "This code isn't active at the moment.")
  }
  if (promotion.startsAt && promotion.startsAt > now) {
    throw new PromotionError("NOT_STARTED", `This code starts on ${formatPromotionDate(promotion.startsAt)}.`)
  }
  if (promotion.endsAt && promotion.endsAt <= now) {
    throw new PromotionError("EXPIRED", `This code ended on ${formatPromotionDate(promotion.endsAt)}.`)
  }
  if (!promotion.appliesTo.includes(input.bookingType)) {
    throw new PromotionError("NOT_APPLICABLE", `This code only works on ${describePromotionPurchaseTypes(promotion.appliesTo)}.`)
  }
  if (promotion.locationIds.length > 0 && !promotion.locationIds.includes(input.locationId)) {
    throw new PromotionError("LOCATION_RESTRICTED", "This code can't be used at this location.")
  }
  if (promotion.classTypeIds.length > 0 && !promotion.classTypeIds.includes(input.classTypeId)) {
    throw new PromotionError("CLASS_RESTRICTED", "This code can't be used for this class.")
  }
  const currency = normalizeCurrencyCode(input.currency)
  if (promotion.discountType === "AMOUNT_OFF" && normalizeCurrencyCode(promotion.currency) !== currency) {
    throw new PromotionError("CURRENCY_MISMATCH", "This code is for a different currency, so it can't be used at this location.")
  }
  if (promotion.minimumSubtotalMinor && input.subtotalMinor < promotion.minimumSubtotalMinor) {
    throw new PromotionError(
      "MINIMUM_NOT_MET",
      `This code needs a spend of at least ${formatPromotionAmount(promotion.minimumSubtotalMinor, currency)}.`
    )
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

export type StripeCardPayment = {
  stripePaymentIntentId: string
  stripeProcessor: string
  stripeConnectedAccountId: string | null
  studio: { stripeAccountId: string | null }
}

// Asks Stripe to cancel the PaymentIntent and returns its status afterwards
// ("canceled" when it can no longer be paid), or null if Stripe can't say.
export async function cancelStripePaymentIntent(payment: StripeCardPayment): Promise<string | null> {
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
    throw new PromotionError("LIMIT_REACHED", "This code has been fully used.")
  }
  if (clientUsage >= promotion.maxRedemptionsPerClient) {
    throw new PromotionError(
      "CLIENT_LIMIT_REACHED",
      promotion.maxRedemptionsPerClient > 1
        ? `You've already used this code ${promotion.maxRedemptionsPerClient} times, which is the limit.`
        : "You've already used this code."
    )
  }
  if (promotion.newClientsOnly && priorBookings > 0) {
    throw new PromotionError("NEW_CLIENTS_ONLY", "This code is only for your first booking.")
  }
}

function allowsFreeClass(input: Pick<PromotionEligibilityInput, "allowFreeClass" | "bookingType">) {
  return input.allowFreeClass === true && input.bookingType === "SINGLE"
}

function promotionResult(promotion: PromotionRecord, subtotalMinor: number, allowFree = false) {
  const pricing = calculatePromotionDiscount({
    subtotalMinor,
    discountType: promotion.discountType,
    percentOff: promotion.percentOff,
    amountOffMinor: promotion.amountOffMinor,
    allowFree,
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
    if (!promotion) throw new PromotionError("NOT_FOUND", PROMOTION_NOT_FOUND_MESSAGE, 404)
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
    return promotionResult(promotion, input.subtotalMinor, allowsFreeClass(input))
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

type PromotionReservationInput = PromotionEligibilityInput & {
  code: unknown
  reservationKey: string
  metadata?: Prisma.InputJsonValue
}

export async function reservePromotionForCheckout(input: PromotionReservationInput) {
  return db.$transaction(
    (tx) => reservePromotionInTransaction(tx, input),
    { maxWait: 10_000, timeout: 30_000 }
  )
}

/** Holds one use of the code inside the caller's transaction, so a booking can reserve and use it atomically. */
export async function reservePromotionInTransaction(
  tx: Prisma.TransactionClient,
  input: PromotionReservationInput
) {
  const normalizedCode = validatePromotionCode(input.code)
  if (!/^[A-Za-z0-9:_-]{8,180}$/.test(input.reservationKey)) {
    throw new PromotionError("INVALID_RESERVATION", "The discount checkout attempt is invalid.")
  }
  const allowFree = allowsFreeClass(input)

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
      ...promotionResult(existing.promotion as PromotionRecord, input.subtotalMinor, allowFree),
    }
  }

  const promotion = await tx.promotion.findUnique({
    where: { studioId_normalizedCode: { studioId: input.studioId, normalizedCode } },
  }) as PromotionRecord | null
  if (!promotion) throw new PromotionError("NOT_FOUND", PROMOTION_NOT_FOUND_MESSAGE, 404)

  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Promotion" WHERE id = ${promotion.id} FOR UPDATE`)
  const lockedPromotion = await tx.promotion.findUnique({ where: { id: promotion.id } }) as PromotionRecord | null
  if (!lockedPromotion) throw new PromotionError("NOT_FOUND", PROMOTION_NOT_FOUND_MESSAGE, 404)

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
  const calculated = promotionResult(lockedPromotion, input.subtotalMinor, allowFree)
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
}

export async function releasePromotionReservation(redemptionId: string | null | undefined) {
  if (!redemptionId) return
  await db.promotionRedemption.updateMany({
    where: { id: redemptionId, status: "RESERVED", paymentId: null },
    data: { status: "RELEASED", releasedAt: new Date() },
  })
}

// A paid checkout always counts as a use, even when the card confirmation arrives after the
// 30-minute hold ran out, so a code can never quietly go over its limit.
export async function redeemPromotionForPayment(
  tx: Prisma.TransactionClient,
  paymentId: string
) {
  await tx.promotionRedemption.updateMany({
    where: { paymentId, status: { in: ["RESERVED", "EXPIRED"] } },
    data: { status: "REDEEMED", redeemedAt: new Date(), releasedAt: null },
  })
}

/** A fully refunded purchase gives its code use back. Part refunds keep the use. */
export async function releasePromotionForFullyRefundedPayment(
  tx: Prisma.TransactionClient,
  paymentId: string
) {
  await tx.promotionRedemption.updateMany({
    where: { paymentId, status: "REDEEMED" },
    data: { status: "RELEASED", releasedAt: new Date() },
  })
}

// ---------------------------------------------------------------------------
// Free-class vouchers: a code worth at least the class price books the class with no payment.

type FreeClassPromotionInput = Omit<PromotionReservationInput, "bookingType" | "allowFreeClass">

/** Reserves the code inside the booking transaction and insists it covers the whole price. */
export async function reserveFreeClassPromotionInTransaction(
  tx: Prisma.TransactionClient,
  input: FreeClassPromotionInput
) {
  const reservation = await reservePromotionInTransaction(tx, {
    ...input,
    bookingType: "SINGLE",
    allowFreeClass: true,
  })
  if (reservation.finalAmountMinor !== 0) {
    throw new PromotionError(
      "PAYMENT_STILL_DUE",
      "This code doesn't cover the whole price, so the rest needs a card payment. Refresh the page and try again."
    )
  }
  return reservation
}

function jsonObject(value: Prisma.JsonValue | null | undefined): Record<string, Prisma.JsonValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Prisma.JsonValue>)
    : {}
}

export function freeClassPromotionBookingIds(metadata: Prisma.JsonValue | null | undefined) {
  const record = jsonObject(metadata)
  if (record.freeClass !== true || !Array.isArray(record.bookingIds)) return []
  return record.bookingIds.filter((entry): entry is string => typeof entry === "string")
}

/** Marks the reserved code as used by these bookings, in the same transaction that created them. */
export async function redeemFreeClassPromotion(
  tx: Prisma.TransactionClient,
  input: { redemptionId: string; bookingIds: string[] }
) {
  const current = await tx.promotionRedemption.findUnique({
    where: { id: input.redemptionId },
    select: { metadata: true },
  })
  const updated = await tx.promotionRedemption.updateMany({
    where: { id: input.redemptionId, status: "RESERVED", paymentId: null },
    data: {
      status: "REDEEMED",
      redeemedAt: new Date(),
      metadata: {
        ...jsonObject(current?.metadata),
        freeClass: true,
        bookingIds: input.bookingIds,
      },
    },
  })
  if (updated.count !== 1) {
    throw new PromotionError("RESERVATION_CONFLICT", "This discount code changed while booking. Apply the code again.", 409)
  }
}

export type FreeClassCancellationKind = "CLIENT" | "STAFF" | "CLASS_CANCELLED"

/**
 * Gives a free-class code use back when its booking is cancelled. A customer's own cancellation
 * only counts when it is in time and the code allows it; the studio removing them or cancelling the
 * class always gives it back. A code that covered several places comes back once none is left.
 */
export async function releaseFreeClassPromotionForCancelledBooking(
  tx: Prisma.TransactionClient,
  input: { studioId: string; bookingId: string; kind: FreeClassCancellationKind; cancelledInTime: boolean }
) {
  const redemptions = await tx.promotionRedemption.findMany({
    where: {
      studioId: input.studioId,
      status: "REDEEMED",
      paymentId: null,
      metadata: { path: ["bookingIds"], array_contains: [input.bookingId] },
    },
    select: {
      id: true,
      metadata: true,
      codeSnapshot: true,
      promotion: { select: { releaseOnFreeCancel: true } },
    },
  })
  const releasedCodes: string[] = []
  for (const redemption of redemptions) {
    const bookingIds = freeClassPromotionBookingIds(redemption.metadata)
    if (!bookingIds.includes(input.bookingId)) continue
    if (input.kind === "CLIENT" && (!input.cancelledInTime || !redemption.promotion.releaseOnFreeCancel)) continue
    const otherPlaces = bookingIds.filter((id) => id !== input.bookingId)
    const stillBooked = otherPlaces.length > 0
      ? await tx.booking.count({ where: { id: { in: otherPlaces }, status: { not: "CANCELLED" } } })
      : 0
    if (stillBooked > 0) continue
    const released = await tx.promotionRedemption.updateMany({
      where: { id: redemption.id, status: "REDEEMED" },
      data: { status: "RELEASED", releasedAt: new Date() },
    })
    if (released.count === 1) releasedCodes.push(redemption.codeSnapshot)
  }
  return { releasedCodes }
}

export function promotionErrorResponse(error: unknown) {
  if (error instanceof PromotionError) {
    return { error: error.message, code: error.code, status: error.status }
  }
  return null
}
