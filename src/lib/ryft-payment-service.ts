import { randomUUID } from "node:crypto"
import { Prisma, type Payment, type PaymentMethodReference } from "@prisma/client"
import { db } from "@/lib/db"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import {
  assertPaymentOperationReplayMatches,
  buildPaymentOperationKey,
  createPaymentOperationReservation,
  fingerprintPaymentOperation,
  type JsonValue,
} from "@/lib/payments/operations"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import type { RyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  createRyftClient,
  isRyftApiError,
  RyftTransportError,
} from "@/lib/ryft/client"
import { ryftPaymentSessionPaymentMethodDetails } from "@/lib/ryft/payment-method"
import type {
  RyftCustomer,
  RyftPaymentMethod,
  RyftPaymentSession,
  RyftPaymentTransaction,
  RyftPaymentType,
  RyftRebillingDetail,
} from "@/lib/ryft/types"
import { recordRyftStoredPaymentConsent } from "@/lib/ryft-consent-service"
import {
  assertRyftRebillingDetail,
  assertRyftSavedMethodSessionMatches,
  assertRyftStoredCredentialContext,
  assertRyftConfirmationMatches,
  assertRyftPaymentAmount,
  buildRyftCreatePaymentOperationReservation,
  createRyftSessionFingerprintInput,
  normalizeRyftCheckoutContext,
  readRyftCheckoutContext,
  RyftPaymentOperationError,
  type RyftCheckoutContext,
  type StoredCredentialUsage,
} from "@/lib/ryft-payment-safety"

export {
  assertRyftConfirmationMatches,
  assertRyftPaymentAmount,
  buildRyftInitialRecurringDetail,
  buildRyftCreatePaymentOperationReservation,
  readRyftCheckoutContext,
  RyftPaymentOperationError,
} from "@/lib/ryft-payment-safety"
export type { RyftCheckoutContext } from "@/lib/ryft-payment-safety"

type UnknownRecord = Record<string, unknown>

const COMMITTED_PAYMENT_REFUND_STATUSES = [
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
] as const

export type RyftCheckoutClient = {
  id: string
  email: string
  firstName?: string | null
  lastName?: string | null
  phone?: string | null
  studioId?: string
}

export type RyftCreateSessionInput = {
  studioId: string
  client: RyftCheckoutClient
  route: RyftPaymentRoute
  amountMinor: number
  currency: string
  description: string
  checkoutContext: RyftCheckoutContext
  paymentType?: RyftPaymentType
  rebillingDetail?: RyftRebillingDetail | null
  returnUrl?: string | null
  merchantName?: string | null
  storedCredentialUsage?: StoredCredentialUsage | null
  paymentOverrides?: {
    bookingCashAllocations?: Prisma.InputJsonValue
    origin?: "BOOKING" | "STORE" | "IN_APP_PURCHASE" | "INSTRUCTOR_CHARGE" | "TAP_TO_PAY"
    collectionMethod?: "ONLINE" | "CARD_ON_FILE" | "TAP_TO_PAY" | "EXTERNAL"
  }
}

export type RyftCheckoutSessionResponse = {
  provider: "RYFT"
  paymentType: RyftPaymentType
  clientSecret: string
  paymentSessionId: string
  providerPaymentSessionId: string
  paymentId: string
  publicKey: string
  accountId: string
  merchantName?: string
  merchantCountryCode?: string
  amount: number
  currency: string
  savedPaymentMethod: {
    brand: string | null
    last4: string | null
    expMonth: number | null
    expYear: number | null
  } | null
  paymentSession: {
    id: string
    clientSecret: string
  }
}

export type ConfirmedRyftCheckout = {
  payment: Payment
  session: RyftPaymentSession
  context: RyftCheckoutContext
  paymentMethodId: string | null
  customerId: string | null
  transactionId: string | null
}

export class RyftPaymentNotCompleteError extends Error {
  readonly status: string

  constructor(status: string) {
    super(
      status === "PendingAction"
        ? "Additional payment verification is required"
        : "The Ryft payment has not completed"
    )
    this.name = "RyftPaymentNotCompleteError"
    this.status = status
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function asInputJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue
}

function errorDetails(error: unknown) {
  if (error instanceof RyftPaymentOperationError) {
    return {
      code: error.code,
      message: error.message,
      ambiguous: error.ambiguous,
      terminal: !error.ambiguous,
      requestId: null,
    }
  }
  if (isRyftApiError(error)) {
    return {
      code: error.code || `HTTP_${error.status}`,
      message: error.message,
      ambiguous: error.retryable,
      terminal: !error.retryable,
      requestId: error.requestId,
    }
  }
  if (error instanceof RyftTransportError) {
    return {
      code: error.code,
      message: error.message,
      ambiguous: true,
      terminal: false,
      requestId: null,
    }
  }
  return {
    code: "RYFT_WRITE_FAILED",
    message: error instanceof Error ? error.message : "Ryft write failed",
    ambiguous: true,
    terminal: false,
    requestId: null,
  }
}

function validateCreateInput(input: RyftCreateSessionInput) {
  assertRyftPaymentAmount(input.amountMinor)
  const paymentType = input.paymentType || "Standard"
  assertRyftRebillingDetail(paymentType, input.rebillingDetail)
  assertRyftStoredCredentialContext(paymentType, input.checkoutContext)
  if (input.client.studioId && input.client.studioId !== input.studioId) {
    throw new RyftPaymentOperationError(
      "Ryft customer does not belong to this studio",
      "RYFT_CUSTOMER_STUDIO_MISMATCH"
    )
  }
  if (input.route.currency !== normalizeCurrencyCode(input.currency)) {
    throw new RyftPaymentOperationError(
      "Ryft account currency does not match this payment",
      "RYFT_CURRENCY_MISMATCH"
    )
  }
  if (!input.checkoutContext.kind?.trim()) {
    throw new RyftPaymentOperationError(
      "Ryft checkout context kind is required",
      "RYFT_CONTEXT_INVALID"
    )
  }
}

function normalizedCheckoutContext(input: RyftCreateSessionInput): RyftCheckoutContext {
  const context = input.storedCredentialUsage && !input.checkoutContext.storedCredentialUsage
    ? { ...input.checkoutContext, storedCredentialUsage: input.storedCredentialUsage }
    : input.checkoutContext
  return normalizeRyftCheckoutContext(context)
}

async function reserveOrLoadOperation(input: {
  studioId: string
  paymentId?: string | null
  accountScopeId: string
  operationKey: string
  type:
    | "CREATE_PAYMENT"
    | "CREATE_CUSTOMER"
    | "CONFIRM_PAYMENT"
    | "CHARGE_SAVED_METHOD"
  request: JsonValue
  amountMinor?: number | null
  currency?: string | null
}) {
  const reservation = createPaymentOperationReservation({
    provider: PAYMENT_PROVIDER_RYFT,
    accountScopeId: input.accountScopeId,
    operationKey: input.operationKey,
    request: input.request,
  })
  try {
    return await db.paymentOperation.create({
      data: {
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: input.accountScopeId,
        operationKey: input.operationKey,
        type: input.type,
        status: "RESERVED",
        requestFingerprint: reservation.requestFingerprint,
        requestMetadata: asInputJson(input.request),
        amountMinor: input.amountMinor ?? null,
        currency: input.currency ? normalizeCurrencyCode(input.currency) : null,
        studioId: input.studioId,
        paymentId: input.paymentId || null,
      },
    })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error
    }
    const existing = await db.paymentOperation.findUnique({
      where: {
        provider_accountScopeId_operationKey: {
          provider: PAYMENT_PROVIDER_RYFT,
          accountScopeId: input.accountScopeId,
          operationKey: input.operationKey,
        },
      },
    })
    if (!existing) throw error
    assertPaymentOperationReplayMatches(
      existing.requestFingerprint,
      reservation.requestFingerprint
    )
    return existing
  }
}

async function claimUnattemptedOperation(operation: Awaited<ReturnType<typeof reserveOrLoadOperation>>) {
  if (operation.status === "SUCCEEDED") return operation
  if (operation.status !== "RESERVED" || operation.attemptCount !== 0) {
    throw new RyftPaymentOperationError(
      operation.status === "RETRYABLE_FAILED"
        ? "The result of the previous Ryft request is uncertain. Reconcile it before retrying."
        : "This Ryft operation has already been attempted",
      "RYFT_OPERATION_ALREADY_ATTEMPTED",
      operation.status === "IN_PROGRESS" || operation.status === "RETRYABLE_FAILED"
    )
  }
  const workerId = randomUUID()
  const claimed = await db.paymentOperation.updateMany({
    where: {
      id: operation.id,
      status: "RESERVED",
      attemptCount: 0,
    },
    data: {
      status: "IN_PROGRESS",
      attemptCount: { increment: 1 },
      lastAttemptAt: new Date(),
      leaseOwner: workerId,
      leaseExpiresAt: new Date(Date.now() + 60_000),
    },
  })
  if (claimed.count !== 1) {
    throw new RyftPaymentOperationError(
      "This Ryft operation is already being processed",
      "RYFT_OPERATION_IN_PROGRESS",
      true
    )
  }
  return db.paymentOperation.findUniqueOrThrow({ where: { id: operation.id } })
}

async function recordOperationFailure(operationId: string, error: unknown) {
  const details = errorDetails(error)
  await db.paymentOperation.update({
    where: { id: operationId },
    data: {
      status: details.terminal ? "TERMINAL_FAILED" : "RETRYABLE_FAILED",
      providerRequestId: details.requestId,
      lastErrorCode: details.code,
      lastErrorMessage: details.message.slice(0, 1000),
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  })
  return details
}

async function persistCustomer(input: {
  studioId: string
  client: RyftCheckoutClient
  accountScopeId: string
  providerCustomerId: string
}) {
  return db.paymentCustomer.upsert({
    where: {
      clientId_provider_accountScopeId: {
        clientId: input.client.id,
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: input.accountScopeId,
      },
    },
    create: {
      provider: PAYMENT_PROVIDER_RYFT,
      accountScopeId: input.accountScopeId,
      providerCustomerId: input.providerCustomerId,
      emailSnapshot: input.client.email,
      metadata: { source: "ryft_checkout" },
      studioId: input.studioId,
      clientId: input.client.id,
    },
    update: {
      providerCustomerId: input.providerCustomerId,
      emailSnapshot: input.client.email,
    },
  })
}

async function reconcileCustomerAfterAmbiguousWrite(input: {
  studioId: string
  client: RyftCheckoutClient
  accountScopeId: string
}) {
  const page = await createRyftClient().customers.list(
    { email: input.client.email, limit: 100 },
    { accountId: input.accountScopeId }
  )
  const matches = page.items.filter(
    (customer) =>
      customer.email.toLowerCase() === input.client.email.toLowerCase() &&
      customer.metadata?.clientId === input.client.id &&
      customer.metadata?.studioId === input.studioId
  )
  return matches.length === 1 ? matches[0] : null
}

function optionalCustomerName(value: string | null | undefined) {
  const normalized = value?.trim()
  return normalized ? normalized.slice(0, 80) : undefined
}

function optionalE164Phone(value: string | null | undefined) {
  const normalized = value?.trim()
  return normalized && /^\+[1-9]\d{6,14}$/.test(normalized) ? normalized : undefined
}

function assertCreatedRyftCustomer(
  customer: RyftCustomer,
  input: { studioId: string; client: RyftCheckoutClient }
) {
  if (
    !customer.id?.startsWith("cus_") ||
    customer.email.toLowerCase() !== input.client.email.trim().toLowerCase() ||
    customer.metadata?.clientId !== input.client.id ||
    customer.metadata?.studioId !== input.studioId
  ) {
    throw new RyftPaymentOperationError(
      "Ryft returned a customer that does not match the reserved client",
      "RYFT_CUSTOMER_RESPONSE_MISMATCH",
      true
    )
  }
}

export async function ensureRyftCustomer(input: {
  studioId: string
  client: RyftCheckoutClient
  accountScopeId: string
}) {
  const existing = await db.paymentCustomer.findUnique({
    where: {
      clientId_provider_accountScopeId: {
        clientId: input.client.id,
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: input.accountScopeId,
      },
    },
  })
  if (existing) return existing

  const operationKey = buildPaymentOperationKey({
    type: "create-customer",
    studioId: input.studioId,
    resourceId: input.client.id,
  })
  const request = {
    studioId: input.studioId,
    clientId: input.client.id,
    accountScopeId: input.accountScopeId,
    email: input.client.email.trim().toLowerCase(),
  } as JsonValue
  const operation = await reserveOrLoadOperation({
    studioId: input.studioId,
    accountScopeId: input.accountScopeId,
    operationKey,
    type: "CREATE_CUSTOMER",
    request,
  })

  if (operation.status === "SUCCEEDED" && operation.providerResourceId) {
    return persistCustomer({
      ...input,
      providerCustomerId: operation.providerResourceId,
    })
  }
  if (operation.attemptCount > 0 || operation.status === "RETRYABLE_FAILED") {
    const reconciled = await reconcileCustomerAfterAmbiguousWrite(input).catch(() => null)
    if (reconciled) {
      assertCreatedRyftCustomer(reconciled, input)
      const mapping = await persistCustomer({
        ...input,
        providerCustomerId: reconciled.id,
      })
      await db.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: "SUCCEEDED",
          providerResourceId: reconciled.id,
          completedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      })
      return mapping
    }
    throw new RyftPaymentOperationError(
      "Ryft customer creation has an uncertain result. No second customer was created.",
      "RYFT_OPERATION_ALREADY_ATTEMPTED",
      true
    )
  }
  const claimed = await claimUnattemptedOperation(operation)
  const client = createRyftClient()
  try {
    const customer = await client.customers.create(
      {
        email: input.client.email.trim(),
        firstName: optionalCustomerName(input.client.firstName),
        lastName: optionalCustomerName(input.client.lastName),
        mobilePhoneNumber: optionalE164Phone(input.client.phone),
        metadata: {
          clientId: input.client.id,
          studioId: input.studioId,
        },
      },
      { accountId: input.accountScopeId }
    )
    assertCreatedRyftCustomer(customer, input)
    const mapping = await persistCustomer({
      ...input,
      providerCustomerId: customer.id,
    })
    await db.paymentOperation.update({
      where: { id: claimed.id },
      data: {
        status: "SUCCEEDED",
        providerResourceId: customer.id,
        completedAt: new Date(),
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
    return mapping
  } catch (error) {
    const details = await recordOperationFailure(claimed.id, error)
    if (details.ambiguous) {
      const reconciled = await reconcileCustomerAfterAmbiguousWrite(input).catch(() => null)
      if (reconciled) {
        assertCreatedRyftCustomer(reconciled, input)
        const mapping = await persistCustomer({
          ...input,
          providerCustomerId: reconciled.id,
        })
        await db.paymentOperation.update({
          where: { id: claimed.id },
          data: {
            status: "SUCCEEDED",
            providerResourceId: reconciled.id,
            completedAt: new Date(),
            lastErrorCode: null,
            lastErrorMessage: null,
          },
        })
        return mapping
      }
    }
    throw new RyftPaymentOperationError(
      details.ambiguous
        ? "Ryft customer creation has an uncertain result. No second customer was created."
        : details.message,
      details.code,
      details.ambiguous
    )
  }
}

function cardString(card: UnknownRecord | null, keys: string[]) {
  for (const key of keys) {
    const value = card?.[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return null
}

function cardInteger(card: UnknownRecord | null, keys: string[]) {
  for (const key of keys) {
    const value = Number(card?.[key])
    if (Number.isSafeInteger(value) && value > 0) return value
  }
  return null
}

function paymentMethodSummary(method: PaymentMethodReference | null) {
  return method
    ? {
        brand: method.brand,
        last4: method.last4,
        expMonth: method.expiryMonth,
        expYear: method.expiryYear,
      }
    : null
}

async function getDefaultRyftPaymentMethod(input: {
  clientId: string
  accountScopeId: string
  studioId: string
  usage: StoredCredentialUsage | null
}) {
  if (!input.usage) return null
  return db.paymentMethodReference.findFirst({
    where: {
      clientId: input.clientId,
      studioId: input.studioId,
      provider: PAYMENT_PROVIDER_RYFT,
      accountScopeId: input.accountScopeId,
      status: "ACTIVE",
      reusable: true,
      consents: {
        some: {
          usage: input.usage,
          status: "ACTIVE",
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      },
    },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
  })
}

function buildSessionBody(input: RyftCreateSessionInput & {
  paymentId: string
  providerCustomerId: string
}) {
  return {
    amount: input.amountMinor,
    currency: normalizeCurrencyCode(input.currency).toUpperCase(),
    customerEmail: input.client.email,
    customerDetails: { id: input.providerCustomerId },
    captureFlow: "Automatic" as const,
    paymentType: input.paymentType || "Standard",
    rebillingDetail: input.rebillingDetail || undefined,
    metadata: {
      localPaymentId: input.paymentId,
      studioId: input.studioId,
      clientId: input.client.id,
      contextKind: input.checkoutContext.kind.slice(0, 250),
    },
    returnUrl: input.returnUrl || undefined,
  }
}

function assertRyftCheckoutSessionMatchesReservation(input: {
  session: RyftPaymentSession
  payment: Pick<Payment, "id" | "amount" | "currency">
  studioId: string
  clientId: string
  contextKind: string
  paymentType: RyftPaymentType
  providerCustomerId: string
  rebillingDetail?: RyftRebillingDetail | null
}) {
  assertRyftConfirmationMatches({
    session: input.session,
    payment: input.payment,
    paymentSessionId: input.session.id,
    studioId: input.studioId,
    clientId: input.clientId,
    contextKind: input.contextKind,
  })
  if (
    input.session.paymentType !== input.paymentType ||
    input.session.customerDetails?.id !== input.providerCustomerId
  ) {
    throw new RyftPaymentOperationError(
      "The Ryft checkout does not match its reserved customer or payment type",
      "RYFT_SESSION_RESPONSE_MISMATCH",
      true
    )
  }
  if (
    input.rebillingDetail &&
    (input.session.rebillingDetail?.numberOfDaysBetweenPayments !==
      input.rebillingDetail.numberOfDaysBetweenPayments ||
      input.session.rebillingDetail?.amountVariance !==
        input.rebillingDetail.amountVariance ||
      input.session.rebillingDetail?.currentPaymentNumber !==
        input.rebillingDetail.currentPaymentNumber)
  ) {
    throw new RyftPaymentOperationError(
      "Ryft returned different recurring billing terms",
      "RYFT_SESSION_RESPONSE_MISMATCH",
      true
    )
  }
}

async function discoverRyftCheckoutSession(input: {
  payment: Payment
  operationCreatedAt: Date
  accountScopeId: string
  studioId: string
  clientId: string
  contextKind: string
  paymentType: RyftPaymentType
  providerCustomerId: string
  rebillingDetail?: RyftRebillingDetail | null
}) {
  const client = createRyftClient()
  const matches: RyftPaymentSession[] = []
  let startsAfter: string | undefined
  let observed = 0

  for (;;) {
    const page = await client.paymentSessions.list(
      {
        startTimestamp: Math.floor((input.operationCreatedAt.getTime() - 60_000) / 1_000),
        endTimestamp: Math.floor((Date.now() + 60_000) / 1_000),
        ascending: true,
        limit: 50,
        ...(startsAfter ? { startsAfter } : {}),
      },
      { accountId: input.accountScopeId }
    )
    observed += page.items.length
    matches.push(
      ...page.items.filter(
        (session) => session.metadata?.localPaymentId === input.payment.id
      )
    )
    if (!page.paginationToken) break
    if (page.paginationToken === startsAfter || observed >= 500) {
      throw new RyftPaymentOperationError(
        "Ryft checkout reconciliation exceeded its safe search window",
        "RYFT_RECONCILIATION_WINDOW_EXCEEDED",
        true
      )
    }
    startsAfter = page.paginationToken
  }

  if (matches.length > 1) {
    throw new RyftPaymentOperationError(
      "Multiple Ryft Payment Sessions identify the same local checkout",
      "RYFT_RECONCILIATION_MULTIPLE_MATCHES",
      true
    )
  }
  const discovered = matches[0]
  if (!discovered) return null
  assertRyftCheckoutSessionMatchesReservation({
    session: discovered,
    payment: input.payment,
    studioId: input.studioId,
    clientId: input.clientId,
    contextKind: input.contextKind,
    paymentType: input.paymentType,
    providerCustomerId: input.providerCustomerId,
    rebillingDetail: input.rebillingDetail,
  })
  return discovered
}

export async function createRyftPaymentSessionForReservedPayment(
  input: RyftCreateSessionInput & { paymentId: string }
): Promise<RyftCheckoutSessionResponse> {
  validateCreateInput(input)
  const paymentType = input.paymentType || "Standard"
  const checkoutContext = normalizedCheckoutContext(input)
  const payment = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    const locked = await tx.payment.findUnique({ where: { id: input.paymentId } })
    if (!locked || locked.studioId !== input.studioId || locked.clientId !== input.client.id) {
      throw new RyftPaymentOperationError(
        "Reserved Ryft payment does not belong to this checkout",
        "RYFT_PAYMENT_MISMATCH"
      )
    }
    if (
      locked.provider !== PAYMENT_PROVIDER_RYFT ||
      locked.providerAccountScopeId !== input.route.accountScopeId ||
      Math.trunc(locked.amount) !== input.amountMinor ||
      normalizeCurrencyCode(locked.currency) !== normalizeCurrencyCode(input.currency)
    ) {
      throw new RyftPaymentOperationError(
        "Reserved Ryft payment details do not match the requested session",
        "RYFT_PAYMENT_MISMATCH"
      )
    }
    if (locked.checkoutContext !== null) {
      const existingContext = normalizeRyftCheckoutContext(locked.checkoutContext)
      if (
        fingerprintPaymentOperation(existingContext as JsonValue) !==
        fingerprintPaymentOperation(checkoutContext as JsonValue)
      ) {
        throw new RyftPaymentOperationError(
          "Reserved Ryft payment checkout context cannot be changed",
          "RYFT_CONTEXT_REPLAY_MISMATCH"
        )
      }
      return locked
    }
    return tx.payment.update({
      where: { id: locked.id },
      data: { checkoutContext: asInputJson(checkoutContext) },
    })
  })
  if (payment.providerPaymentSessionId) {
    const existingSession = await createRyftClient().paymentSessions.get(
      payment.providerPaymentSessionId,
      { accountId: input.route.accountScopeId }
    )
    if (!payment.providerCustomerId) {
      throw new RyftPaymentOperationError(
        "The existing Ryft checkout has no pinned customer",
        "RYFT_PAYMENT_MISMATCH"
      )
    }
    assertRyftCheckoutSessionMatchesReservation({
      session: existingSession,
      payment,
      studioId: input.studioId,
      clientId: input.client.id,
      contextKind: checkoutContext.kind,
      paymentType,
      providerCustomerId: payment.providerCustomerId,
      rebillingDetail: input.rebillingDetail,
    })
    if (existingSession.status === "Voided") {
      throw new RyftPaymentOperationError(
        "The existing Ryft Payment Session can no longer be used",
        "RYFT_SESSION_TERMINAL"
      )
    }
    if (!existingSession.clientSecret) {
      throw new RyftPaymentOperationError(
        "Ryft did not return a client secret for the existing session",
        "RYFT_CLIENT_SECRET_MISSING"
      )
    }
    const savedMethod = await getDefaultRyftPaymentMethod({
      clientId: input.client.id,
      accountScopeId: input.route.accountScopeId,
      studioId: input.studioId,
      usage: checkoutContext.savedCredentialUsage || null,
    })
    return {
      provider: PAYMENT_PROVIDER_RYFT,
      paymentType,
      clientSecret: existingSession.clientSecret,
      paymentSessionId: existingSession.id,
      providerPaymentSessionId: existingSession.id,
      paymentId: payment.id,
      publicKey: input.route.publicKey,
      accountId: input.route.providerAccountId,
      merchantName: input.merchantName || undefined,
      merchantCountryCode: input.route.country?.toUpperCase(),
      amount: input.amountMinor,
      currency: normalizeCurrencyCode(input.currency),
      savedPaymentMethod: paymentMethodSummary(savedMethod),
      paymentSession: { id: existingSession.id, clientSecret: existingSession.clientSecret },
    }
  }

  const customer = await ensureRyftCustomer({
    studioId: input.studioId,
    client: input.client,
    accountScopeId: input.route.accountScopeId,
  })
  const operationReservation = buildRyftCreatePaymentOperationReservation({
    paymentId: payment.id,
    studioId: input.studioId,
    clientId: input.client.id,
    accountScopeId: input.route.accountScopeId,
    amountMinor: input.amountMinor,
    currency: input.currency,
    paymentType,
    rebillingDetail: input.rebillingDetail,
    checkoutContext,
  })
  const request = createRyftSessionFingerprintInput({
    paymentId: payment.id,
    studioId: input.studioId,
    clientId: input.client.id,
    accountScopeId: input.route.accountScopeId,
    amountMinor: input.amountMinor,
    currency: input.currency,
    paymentType,
    rebillingDetail: input.rebillingDetail,
    checkoutContext,
  })
  const operation = await reserveOrLoadOperation({
    studioId: input.studioId,
    paymentId: payment.id,
    accountScopeId: input.route.accountScopeId,
    operationKey: operationReservation.operationKey,
    type: "CREATE_PAYMENT",
    request,
    amountMinor: input.amountMinor,
    currency: input.currency,
  })
  if (operation.status === "SUCCEEDED" && operation.providerResourceId) {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentSessionId: operation.providerResourceId,
        providerCustomerId: customer.providerCustomerId,
      },
    })
    return createRyftPaymentSessionForReservedPayment(input)
  }

  if (operation.status === "RETRYABLE_FAILED" || operation.attemptCount > 0) {
    const discovered = await discoverRyftCheckoutSession({
      payment,
      operationCreatedAt: operation.createdAt,
      accountScopeId: input.route.accountScopeId,
      studioId: input.studioId,
      clientId: input.client.id,
      contextKind: checkoutContext.kind,
      paymentType,
      providerCustomerId: customer.providerCustomerId,
      rebillingDetail: input.rebillingDetail,
    })
    if (discovered) {
      await db.$transaction([
        db.payment.update({
          where: { id: payment.id },
          data: {
            status:
              discovered.status === "Captured"
                ? "SUCCEEDED"
                : discovered.status === "Approved" || discovered.status === "Processing"
                  ? "PROCESSING"
                  : discovered.status === "Voided"
                    ? "FAILED"
                    : "PENDING",
            providerPaymentSessionId: discovered.id,
            providerCustomerId: customer.providerCustomerId,
            failureMessage: null,
          },
        }),
        db.paymentOperation.update({
          where: { id: operation.id },
          data: {
            status: "SUCCEEDED",
            providerResourceId: discovered.id,
            responseMetadata: { status: discovered.status, reconciled: true },
            completedAt: new Date(),
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
          },
        }),
      ])
      return createRyftPaymentSessionForReservedPayment(input)
    }
    throw new RyftPaymentOperationError(
      "The previous Ryft checkout creation has an uncertain result. No second Payment Session was created.",
      "RYFT_OPERATION_ALREADY_ATTEMPTED",
      true
    )
  }

  const claimed = await claimUnattemptedOperation(operation)
  try {
    const session = await createRyftClient().paymentSessions.create(
      buildSessionBody({
        ...input,
        paymentId: payment.id,
        providerCustomerId: customer.providerCustomerId,
      }),
      { accountId: input.route.accountScopeId }
    )
    if (!session.id || !session.clientSecret) {
      throw new RyftPaymentOperationError(
        "Ryft created a payment session without a usable client secret",
        "RYFT_SESSION_RESPONSE_INVALID",
        true
      )
    }
    assertRyftCheckoutSessionMatchesReservation({
      session,
      payment,
      studioId: input.studioId,
      clientId: input.client.id,
      contextKind: checkoutContext.kind,
      paymentType,
      providerCustomerId: customer.providerCustomerId,
      rebillingDetail: input.rebillingDetail,
    })
    await db.$transaction([
      db.payment.update({
        where: { id: payment.id },
        data: {
          status: session.status === "Captured" ? "SUCCEEDED" : "PENDING",
          providerPaymentSessionId: session.id,
          providerCustomerId: customer.providerCustomerId,
        },
      }),
      db.paymentOperation.update({
        where: { id: claimed.id },
        data: {
          status: "SUCCEEDED",
          providerResourceId: session.id,
          responseMetadata: {
            status: session.status,
          },
          completedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      }),
    ])
    const savedMethod = await getDefaultRyftPaymentMethod({
      clientId: input.client.id,
      accountScopeId: input.route.accountScopeId,
      studioId: input.studioId,
      usage: checkoutContext.savedCredentialUsage || null,
    })
    return {
      provider: PAYMENT_PROVIDER_RYFT,
      paymentType,
      clientSecret: session.clientSecret,
      paymentSessionId: session.id,
      providerPaymentSessionId: session.id,
      paymentId: payment.id,
      publicKey: input.route.publicKey,
      accountId: input.route.providerAccountId,
      merchantName: input.merchantName || undefined,
      merchantCountryCode: input.route.country?.toUpperCase(),
      amount: input.amountMinor,
      currency: normalizeCurrencyCode(input.currency),
      savedPaymentMethod: paymentMethodSummary(savedMethod),
      paymentSession: { id: session.id, clientSecret: session.clientSecret },
    }
  } catch (error) {
    const details = await recordOperationFailure(claimed.id, error)
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: details.ambiguous ? "PROCESSING" : "FAILED",
        failureMessage: details.ambiguous
          ? "Ryft payment creation requires reconciliation"
          : details.message.slice(0, 1000),
      },
    })
    if (error instanceof RyftPaymentOperationError) throw error
    throw new RyftPaymentOperationError(
      details.ambiguous
        ? "Ryft payment creation has an uncertain result. No duplicate payment was created."
        : details.message,
      details.code,
      details.ambiguous
    )
  }
}

export async function createRyftCheckoutPayment(
  input: RyftCreateSessionInput
): Promise<RyftCheckoutSessionResponse> {
  validateCreateInput(input)
  const payment = await db.payment.create({
    data: {
      amount: input.amountMinor,
      currency: normalizeCurrencyCode(input.currency),
      status: "PENDING",
      provider: PAYMENT_PROVIDER_RYFT,
      providerAccountScopeId: input.route.accountScopeId,
      checkoutContext: asInputJson(normalizedCheckoutContext(input)),
      description: input.description,
      bookingCashAllocations: input.paymentOverrides?.bookingCashAllocations,
      origin: input.paymentOverrides?.origin,
      collectionMethod: input.paymentOverrides?.collectionMethod,
      studioId: input.studioId,
      clientId: input.client.id,
    },
  })
  return createRyftPaymentSessionForReservedPayment({ ...input, paymentId: payment.id })
}

function extractCustomerId(session: RyftPaymentSession, payment: Payment) {
  return typeof session.customerDetails?.id === "string" && session.customerDetails.id
    ? session.customerDetails.id
    : payment.providerCustomerId
}

function captureTransaction(transactions: RyftPaymentTransaction[]) {
  return transactions.find(
    (transaction) =>
      transaction.type?.toLowerCase() === "capture" &&
      transaction.status?.toLowerCase() === "succeeded"
  ) || null
}

async function syncRyftPaymentMethod(input: {
  payment: Payment
  session: RyftPaymentSession
  customerId: string | null
  paymentMethodId: string | null
  paymentMethodStored: boolean
  context: RyftCheckoutContext
}) {
  const usage = input.context.storedCredentialUsage
  if (!usage || input.context.requiresStoredCredential !== true) return null
  const expectedPaymentType: RyftPaymentType =
    usage === "RECURRING" ? "Recurring" : "Unscheduled"
  if (input.session.paymentType !== expectedPaymentType) {
    throw new RyftPaymentOperationError(
      "The stored credential did not originate from the required Ryft customer-initiated payment type",
      "RYFT_STORED_CREDENTIAL_ORIGIN_INVALID"
    )
  }
  if (!input.customerId || !input.paymentMethodId || !input.paymentMethodStored) return null
  let remoteMethod: RyftPaymentMethod | null = null
  try {
    remoteMethod = await createRyftClient().paymentMethods.get(input.paymentMethodId, {
      accountId: input.payment.providerAccountScopeId,
    })
  } catch (error) {
    // A successful charge must not be rolled back because card display metadata
    // could not be refreshed. The method ID is still persisted below.
    console.error("[RYFT] Failed to retrieve successful payment method metadata:", error)
  }
  if (remoteMethod?.customerId && remoteMethod.customerId !== input.customerId) {
    throw new RyftPaymentOperationError(
      "Ryft returned a payment method owned by a different customer",
      "RYFT_PAYMENT_METHOD_CUSTOMER_MISMATCH"
    )
  }
  const card = isRecord(remoteMethod?.card) ? remoteMethod.card : null
  return db.$transaction(async (tx) => {
    const methodLockKey = [
      "ryft-payment-method",
      input.payment.providerAccountScopeId!,
      input.paymentMethodId!,
    ].join(":")
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${methodLockKey}))::text AS "lock"`
    )
    const lockedMethods = await tx.$queryRaw<Array<{ id: string; status: string }>>(
      Prisma.sql`
        SELECT id, status::text
        FROM "PaymentMethodReference"
        WHERE provider = 'RYFT'::"PaymentProvider"
          AND "accountScopeId" = ${input.payment.providerAccountScopeId!}
          AND "providerPaymentMethodId" = ${input.paymentMethodId!}
        FOR UPDATE
      `
    )
    const lockedMethod = lockedMethods[0]
    if (
      lockedMethod &&
      (["REVOKED", "DELETED"].includes(lockedMethod.status) ||
        (["INACTIVE", "EXPIRED"].includes(lockedMethod.status) && !remoteMethod))
    ) {
      // A historical capture replay is not new customer authorization. Once a
      // method is terminal (or cannot be verified current), never resurrect it
      // from the old Payment Session.
      return tx.paymentMethodReference.findUnique({ where: { id: lockedMethod.id } })
    }
    const customer = await tx.paymentCustomer.upsert({
      where: {
        clientId_provider_accountScopeId: {
          clientId: input.payment.clientId,
          provider: PAYMENT_PROVIDER_RYFT,
          accountScopeId: input.payment.providerAccountScopeId!,
        },
      },
      create: {
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: input.payment.providerAccountScopeId!,
        providerCustomerId: input.customerId!,
        studioId: input.payment.studioId,
        clientId: input.payment.clientId,
      },
      update: { providerCustomerId: input.customerId! },
    })
    const method = await tx.paymentMethodReference.upsert({
      where: {
        provider_accountScopeId_providerPaymentMethodId: {
          provider: PAYMENT_PROVIDER_RYFT,
          accountScopeId: input.payment.providerAccountScopeId!,
          providerPaymentMethodId: input.paymentMethodId!,
        },
      },
      create: {
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: input.payment.providerAccountScopeId!,
        providerPaymentMethodId: input.paymentMethodId!,
        providerCustomerId: customer.providerCustomerId,
        type: "CARD",
        brand: cardString(card, ["scheme", "brand", "network"]),
        last4: cardString(card, ["last4", "lastFourDigits"]),
        expiryMonth: cardInteger(card, ["expiryMonth", "expirationMonth"]),
        expiryYear: cardInteger(card, ["expiryYear", "expirationYear"]),
        fingerprint: cardString(card, ["fingerprint"]),
        isDefault: true,
        reusable: true,
        studioId: input.payment.studioId,
        clientId: input.payment.clientId,
      },
      update: {
        providerCustomerId: customer.providerCustomerId,
        status: "ACTIVE",
        brand: cardString(card, ["scheme", "brand", "network"]),
        last4: cardString(card, ["last4", "lastFourDigits"]),
        expiryMonth: cardInteger(card, ["expiryMonth", "expirationMonth"]),
        expiryYear: cardInteger(card, ["expiryYear", "expirationYear"]),
        fingerprint: cardString(card, ["fingerprint"]),
        isDefault: true,
        reusable: true,
      },
    })
    await tx.paymentMethodReference.updateMany({
      where: {
        clientId: input.payment.clientId,
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: input.payment.providerAccountScopeId!,
        id: { not: method.id },
      },
      data: { isDefault: false },
    })
    await recordRyftStoredPaymentConsent(tx, {
      accountScopeId: input.payment.providerAccountScopeId!,
      providerPaymentMethodId: input.paymentMethodId!,
      usage,
      initialProviderPaymentId: input.session.id,
      studioId: input.payment.studioId,
      clientId: input.payment.clientId,
      consentSource: input.context.consentSource!,
      evidence: {
        paymentId: input.payment.id,
        contextKind: input.context.kind,
        paymentType: input.session.paymentType,
        capturedAt: new Date().toISOString(),
      },
    })
    return method
  })
}

export async function confirmRyftCheckoutPayment(input: {
  studioId: string
  clientId: string
  paymentId: string
  paymentSessionId: string
  expectedContextKind?: string
}): Promise<ConfirmedRyftCheckout> {
  let payment = await db.payment.findUnique({ where: { id: input.paymentId } })
  if (!payment) {
    throw new RyftPaymentOperationError("Payment record not found", "RYFT_PAYMENT_NOT_FOUND")
  }
  if (
    payment.provider !== PAYMENT_PROVIDER_RYFT ||
    payment.studioId !== input.studioId ||
    payment.clientId !== input.clientId ||
    !payment.providerAccountScopeId
  ) {
    throw new RyftPaymentOperationError(
      "Ryft payment does not belong to this checkout",
      "RYFT_PAYMENT_MISMATCH"
    )
  }
  if (payment.providerPaymentSessionId !== input.paymentSessionId) {
    throw new RyftPaymentOperationError(
      "Ryft payment session does not match the local payment",
      "RYFT_PAYMENT_MISMATCH"
    )
  }
  if (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") {
    throw new RyftPaymentOperationError(
      "A refunded Ryft payment cannot be confirmed again",
      "RYFT_PAYMENT_ALREADY_REFUNDED"
    )
  }
  const context = readRyftCheckoutContext(payment.checkoutContext)
  if (input.expectedContextKind && context.kind !== input.expectedContextKind) {
    throw new RyftPaymentOperationError(
      "Ryft payment was created for a different purchase",
      "RYFT_CONTEXT_MISMATCH"
    )
  }

  const client = createRyftClient()
  const session = await client.paymentSessions.get(input.paymentSessionId, {
    accountId: payment.providerAccountScopeId,
  })
  assertRyftConfirmationMatches({
    session,
    payment,
    paymentSessionId: input.paymentSessionId,
    studioId: input.studioId,
    clientId: input.clientId,
    contextKind: context.kind,
  })
  if (session.status !== "Captured") {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: session.status === "Processing" || session.status === "Approved" ? "PROCESSING" : "PENDING",
        failureMessage: session.lastError?.message || null,
      },
    })
    throw new RyftPaymentNotCompleteError(session.status)
  }

  const transactions = await client.paymentSessions.listTransactions(
    session.id,
    {},
    { accountId: payment.providerAccountScopeId }
  )
  const transaction = captureTransaction(transactions.items)
  if (!transaction?.id) {
    throw new RyftPaymentOperationError(
      "Ryft has not exposed the succeeded capture transaction yet",
      "RYFT_CAPTURE_TRANSACTION_MISSING",
      true
    )
  }
  if (
    (typeof transaction.amount === "number" && transaction.amount !== Math.trunc(payment.amount)) ||
    (typeof transaction.currency === "string" &&
      normalizeCurrencyCode(transaction.currency) !== normalizeCurrencyCode(payment.currency))
  ) {
    throw new RyftPaymentOperationError(
      "The Ryft capture transaction does not match the local payment",
      "RYFT_CAPTURE_MISMATCH"
    )
  }
  const providerRefundCommitted =
    Number(session.refundedAmount || 0) > 0 ||
    transactions.items.some((candidate) => {
      const type = candidate.type?.toLowerCase() || ""
      const status = candidate.status?.toLowerCase() || ""
      return type.includes("refund") && !["failed", "declined", "voided"].includes(status)
    })
  if (providerRefundCommitted) {
    throw new RyftPaymentOperationError(
      "A refunded Ryft payment cannot be confirmed again",
      "RYFT_PAYMENT_ALREADY_REFUNDED"
    )
  }

  const paymentMethod = ryftPaymentSessionPaymentMethodDetails(session.paymentMethod)
  const paymentMethodId = paymentMethod.id
  const customerId = extractCustomerId(session, payment)
  if (
    context.requiresStoredCredential &&
    (!paymentMethodId || !customerId || paymentMethod.stored !== true)
  ) {
    throw new RyftPaymentOperationError(
      "Ryft did not return the stored credential required for future billing",
      "RYFT_STORED_CREDENTIAL_MISSING"
    )
  }
  if (
    payment.providerCustomerId &&
    (!customerId || payment.providerCustomerId !== customerId)
  ) {
    throw new RyftPaymentOperationError(
      "The captured Ryft payment belongs to a different customer",
      "RYFT_PAYMENT_CUSTOMER_MISMATCH"
    )
  }
  if (paymentMethodId && customerId && paymentMethod.stored === true) {
    const method = await client.paymentMethods
      .get(paymentMethodId, { accountId: payment.providerAccountScopeId })
      .catch(() => null)
    if (method?.customerId && method.customerId !== customerId) {
      throw new RyftPaymentOperationError(
        "Ryft returned a payment method owned by a different customer",
        "RYFT_PAYMENT_METHOD_CUSTOMER_MISMATCH"
      )
    }
  }
  const operationKey = buildPaymentOperationKey({
    type: "confirm-payment",
    studioId: input.studioId,
    resourceId: payment.id,
  })
  const confirmedPaymentId = payment.id
  payment = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${confirmedPaymentId} FOR UPDATE`
    )
    const current = await tx.payment.findUnique({
      where: { id: confirmedPaymentId },
      include: {
        refunds: {
          where: { status: { in: [...COMMITTED_PAYMENT_REFUND_STATUSES] } },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (!current) {
      throw new RyftPaymentOperationError("Payment record not found", "RYFT_PAYMENT_NOT_FOUND")
    }
    if (
      current.status === "REFUNDED" ||
      current.status === "PARTIALLY_REFUNDED" ||
      current.refunds.length > 0
    ) {
      throw new RyftPaymentOperationError(
        "A refunded Ryft payment cannot be confirmed again",
        "RYFT_PAYMENT_ALREADY_REFUNDED"
      )
    }
    const updated = await tx.payment.update({
      where: { id: current.id },
      data: {
        status: "SUCCEEDED",
        providerPaymentSessionId: session.id,
        providerTransactionId: transaction.id,
        providerCustomerId: customerId,
        providerPaymentMethodId: paymentMethodId,
        failureMessage: null,
      },
    })
    await tx.paymentOperation.upsert({
      where: {
        provider_accountScopeId_operationKey: {
          provider: PAYMENT_PROVIDER_RYFT,
          accountScopeId: current.providerAccountScopeId!,
          operationKey,
        },
      },
      create: {
        provider: PAYMENT_PROVIDER_RYFT,
        accountScopeId: current.providerAccountScopeId!,
        operationKey,
        type: "CONFIRM_PAYMENT",
        status: "SUCCEEDED",
        requestFingerprint: createPaymentOperationReservation({
          provider: PAYMENT_PROVIDER_RYFT,
          accountScopeId: current.providerAccountScopeId!,
          operationKey,
          request: { paymentId: current.id, paymentSessionId: session.id },
        }).requestFingerprint,
        providerResourceId: session.id,
        completedAt: new Date(),
        studioId: input.studioId,
        paymentId: current.id,
      },
      update: {
        status: "SUCCEEDED",
        providerResourceId: session.id,
        completedAt: new Date(),
      },
    })
    return updated
  })
  await syncRyftPaymentMethod({
    payment,
    session,
    customerId,
    paymentMethodId,
    paymentMethodStored: paymentMethod.stored === true,
    context,
  })

  return {
    payment,
    session,
    context,
    paymentMethodId,
    customerId,
    transactionId: transaction?.id || null,
  }
}

function savedMethodPaymentStatus(session: RyftPaymentSession) {
  if (session.status === "Captured") return "SUCCEEDED" as const
  if (session.status === "Processing" || session.status === "Approved") {
    return "PROCESSING" as const
  }
  if (session.status === "Voided") return "FAILED" as const
  return "PENDING" as const
}

function savedMethodOperationStatus(session: RyftPaymentSession) {
  if (session.status === "Captured") return "SUCCEEDED" as const
  if (session.status === "Voided") return "TERMINAL_FAILED" as const
  return "REQUIRES_ACTION" as const
}

async function projectRyftSavedMethodSession(input: {
  payment: Payment
  operationId: string
  session: RyftPaymentSession
  contextKind: string
  studioId: string
  clientId: string
  providerCustomerId: string
  providerPaymentMethodId: string
  previousPaymentSessionId: string
}) {
  assertRyftSavedMethodSessionMatches({
    session: input.session,
    payment: input.payment,
    paymentSessionId: input.session.id,
    studioId: input.studioId,
    clientId: input.clientId,
    contextKind: input.contextKind,
    providerCustomerId: input.providerCustomerId,
    providerPaymentMethodId: input.providerPaymentMethodId,
    previousPaymentSessionId: input.previousPaymentSessionId,
  })

  await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Payment" WHERE id = ${input.payment.id} FOR UPDATE
    `
    if (locked.length !== 1) {
      throw new RyftPaymentOperationError(
        "Payment record not found while recording the saved-card charge",
        "RYFT_PAYMENT_NOT_FOUND"
      )
    }
    const current = await tx.payment.findUniqueOrThrow({
      where: { id: input.payment.id },
    })
    if (
      current.provider !== PAYMENT_PROVIDER_RYFT ||
      current.providerAccountScopeId !== input.payment.providerAccountScopeId ||
      Math.trunc(current.amount) !== Math.trunc(input.payment.amount) ||
      normalizeCurrencyCode(current.currency) !==
        normalizeCurrencyCode(input.payment.currency) ||
      (current.providerPaymentSessionId != null &&
        current.providerPaymentSessionId !== input.session.id) ||
      (current.status === "SUCCEEDED" && input.session.status !== "Captured") ||
      current.status === "REFUNDED" ||
      current.status === "PARTIALLY_REFUNDED"
    ) {
      throw new RyftPaymentOperationError(
        "The local payment changed while recording the saved-card charge",
        "RYFT_SAVED_METHOD_PAYMENT_CHANGED",
        true
      )
    }

    await tx.payment.update({
      where: { id: current.id },
      data: {
        providerPaymentSessionId: input.session.id,
        providerCustomerId: input.providerCustomerId,
        providerPaymentMethodId: input.providerPaymentMethodId,
        status: savedMethodPaymentStatus(input.session),
        failureMessage: input.session.lastError?.message || null,
      },
    })
    await tx.paymentOperation.update({
      where: { id: input.operationId },
      data: {
        status: savedMethodOperationStatus(input.session),
        providerResourceId: input.session.id,
        responseMetadata: { status: input.session.status },
        completedAt: new Date(),
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
  })
}

export async function chargeRyftSavedPaymentMethod(input: {
  studioId: string
  clientId: string
  paymentId: string
  returnUrl?: string | null
}) {
  const payment = await db.payment.findFirst({
    where: {
      id: input.paymentId,
      studioId: input.studioId,
      clientId: input.clientId,
      provider: PAYMENT_PROVIDER_RYFT,
    },
  })
  if (!payment || !payment.providerAccountScopeId) {
    throw new RyftPaymentOperationError("Payment not found", "RYFT_PAYMENT_NOT_FOUND")
  }
  if (payment.status === "SUCCEEDED" && payment.providerPaymentSessionId) {
    return {
      provider: "RYFT" as const,
      providerPaymentId: payment.providerPaymentSessionId,
      paymentSessionId: payment.providerPaymentSessionId,
      paymentId: payment.id,
      status: "Captured",
    }
  }
  if (payment.status !== "PENDING") {
    throw new RyftPaymentOperationError(
      "Payment can no longer be charged",
      "RYFT_PAYMENT_NOT_CHARGEABLE"
    )
  }
  assertRyftPaymentAmount(Math.trunc(payment.amount))
  const context = readRyftCheckoutContext(payment.checkoutContext)
  if (context.requiresStoredCredential === true) {
    throw new RyftPaymentOperationError(
      "A new recurring or auto-renew agreement must be authorized in the Ryft checkout",
      "RYFT_INITIAL_CIT_REQUIRED"
    )
  }
  if (context.savedCredentialUsage !== "UNSCHEDULED") {
    throw new RyftPaymentOperationError(
      "This checkout is not authorized to use a saved card",
      "RYFT_SAVED_METHOD_NOT_AUTHORIZED"
    )
  }
  const method = await getDefaultRyftPaymentMethod({
    clientId: input.clientId,
    accountScopeId: payment.providerAccountScopeId,
    studioId: input.studioId,
    usage: context.savedCredentialUsage,
  })
  if (!method) {
    throw new RyftPaymentOperationError(
      "No saved card is available for this location",
      "RYFT_SAVED_METHOD_MISSING"
    )
  }
  const mappedCustomer = await db.paymentCustomer.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      provider: PAYMENT_PROVIDER_RYFT,
      accountScopeId: payment.providerAccountScopeId,
      providerCustomerId: method.providerCustomerId,
    },
  })
  if (!mappedCustomer) {
    throw new RyftPaymentOperationError(
      "The saved card customer mapping is invalid for this payment account",
      "RYFT_SAVED_METHOD_CUSTOMER_MISMATCH"
    )
  }
  if (payment.providerCustomerId && payment.providerCustomerId !== method.providerCustomerId) {
    throw new RyftPaymentOperationError(
      "The saved card belongs to a different Ryft customer",
      "RYFT_SAVED_METHOD_CUSTOMER_MISMATCH"
    )
  }
  const usage: StoredCredentialUsage = context.savedCredentialUsage
  const consent = await db.storedPaymentConsent.findFirst({
    where: {
      provider: PAYMENT_PROVIDER_RYFT,
      accountScopeId: payment.providerAccountScopeId,
      providerPaymentMethodId: method.providerPaymentMethodId,
      studioId: input.studioId,
      clientId: input.clientId,
      usage,
      status: "ACTIVE",
    },
    orderBy: { consentVersion: "desc" },
  })
  if (!consent) {
    throw new RyftPaymentOperationError(
      "The saved card is not authorized for this payment",
      "RYFT_SAVED_METHOD_NOT_AUTHORIZED"
    )
  }

  const operationKey = buildPaymentOperationKey({
    type: "charge-saved-method",
    studioId: input.studioId,
    resourceId: payment.id,
  })
  const request = {
    paymentId: payment.id,
    amountMinor: Math.trunc(payment.amount),
    currency: normalizeCurrencyCode(payment.currency),
    paymentMethodId: method.providerPaymentMethodId,
    previousPayment: consent.initialProviderPaymentId,
    usage,
  } as JsonValue
  const operation = await reserveOrLoadOperation({
    studioId: input.studioId,
    paymentId: payment.id,
    accountScopeId: payment.providerAccountScopeId,
    operationKey,
    type: "CHARGE_SAVED_METHOD",
    request,
    amountMinor: Math.trunc(payment.amount),
    currency: payment.currency,
  })
  if (
    operation.providerResourceId &&
    payment.providerPaymentSessionId &&
    operation.providerResourceId !== payment.providerPaymentSessionId
  ) {
    await db.paymentOperation.updateMany({
      where: {
        id: operation.id,
        status: { in: ["RESERVED", "IN_PROGRESS", "REQUIRES_ACTION"] },
      },
      data: {
        status: "RETRYABLE_FAILED",
        lastErrorCode: "RYFT_MULTIPLE_PAYMENT_SESSIONS",
        lastErrorMessage:
          "The saved-card operation and local payment point at different Ryft Payment Sessions",
        responseMetadata: {
          operationPaymentSessionId: operation.providerResourceId,
          localPaymentSessionId: payment.providerPaymentSessionId,
        },
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
    throw new RyftPaymentOperationError(
      "More than one Ryft Payment Session is already associated with this payment. Reconcile it before charging again.",
      "RYFT_MULTIPLE_PAYMENT_SESSIONS",
      true
    )
  }

  // A Standard card-entry session remains chargeable and cannot be converted
  // into an Unscheduled MIT. Reuse only an already-compatible saved-card
  // session; otherwise stop before issuing a second provider write.
  const existingPaymentSessionId =
    operation.providerResourceId || payment.providerPaymentSessionId
  if (existingPaymentSessionId) {
    const session = await createRyftClient().paymentSessions.get(existingPaymentSessionId, {
      accountId: payment.providerAccountScopeId,
    })
    try {
      assertRyftSavedMethodSessionMatches({
        session,
        payment,
        paymentSessionId: existingPaymentSessionId,
        studioId: input.studioId,
        clientId: input.clientId,
        contextKind: context.kind,
        providerCustomerId: method.providerCustomerId,
        providerPaymentMethodId: method.providerPaymentMethodId,
        previousPaymentSessionId: consent.initialProviderPaymentId,
      })
    } catch (error) {
      if (error instanceof RyftPaymentOperationError) {
        await db.paymentOperation.updateMany({
          where: { id: operation.id, status: { not: "SUCCEEDED" } },
          data: {
            status: operation.providerResourceId ? "TERMINAL_FAILED" : "CANCELED",
            lastErrorCode: error.code,
            lastErrorMessage: error.message,
            responseMetadata: {
              blockingPaymentSessionId: existingPaymentSessionId,
              blockingPaymentSessionStatus: session.status,
              source: operation.providerResourceId ? "operation" : "payment",
            },
            completedAt: new Date(),
            leaseOwner: null,
            leaseExpiresAt: null,
          },
        })
      }
      throw error
    }
    await projectRyftSavedMethodSession({
      payment,
      operationId: operation.id,
      session,
      contextKind: context.kind,
      studioId: input.studioId,
      clientId: input.clientId,
      providerCustomerId: method.providerCustomerId,
      providerPaymentMethodId: method.providerPaymentMethodId,
      previousPaymentSessionId: consent.initialProviderPaymentId,
    })
    if (session.status !== "Captured") {
      throw new RyftPaymentNotCompleteError(session.status)
    }
    return {
      provider: "RYFT" as const,
      providerPaymentId: session.id,
      paymentSessionId: session.id,
      paymentId: payment.id,
      status: session.status,
    }
  }

  const claimed = await claimUnattemptedOperation(operation)
  try {
    await db.payment.update({
      where: { id: payment.id },
      data: {
        providerCustomerId: method.providerCustomerId,
        providerPaymentMethodId: method.providerPaymentMethodId,
      },
    })
    const session = await createRyftClient().paymentSessions.create(
      {
        amount: Math.trunc(payment.amount),
        currency: normalizeCurrencyCode(payment.currency).toUpperCase(),
        customerDetails: { id: method.providerCustomerId },
        captureFlow: "Automatic",
        paymentType: "Unscheduled",
        previousPayment: { id: consent.initialProviderPaymentId },
        attemptPayment: {
          paymentMethod: { id: method.providerPaymentMethodId },
        },
        metadata: {
          localPaymentId: payment.id,
          studioId: input.studioId,
          clientId: input.clientId,
          contextKind: context.kind,
        },
        returnUrl: input.returnUrl || undefined,
      },
      { accountId: payment.providerAccountScopeId }
    )
    // Pin the provider resource immediately so any retry reconciles this exact
    // response instead of issuing another charge after a local projection error.
    await db.paymentOperation.update({
      where: { id: claimed.id },
      data: {
        providerResourceId: session.id,
        responseMetadata: { status: session.status },
      },
    })
    await projectRyftSavedMethodSession({
      payment,
      operationId: claimed.id,
      session,
      contextKind: context.kind,
      studioId: input.studioId,
      clientId: input.clientId,
      providerCustomerId: method.providerCustomerId,
      providerPaymentMethodId: method.providerPaymentMethodId,
      previousPaymentSessionId: consent.initialProviderPaymentId,
    })
    if (session.status !== "Captured") throw new RyftPaymentNotCompleteError(session.status)
    return {
      provider: "RYFT" as const,
      providerPaymentId: session.id,
      paymentSessionId: session.id,
      paymentId: payment.id,
      status: session.status,
    }
  } catch (error) {
    if (error instanceof RyftPaymentNotCompleteError) throw error
    const details = await recordOperationFailure(claimed.id, error)
    throw new RyftPaymentOperationError(
      details.ambiguous
        ? "The saved-card charge has an uncertain result. It was not retried."
        : details.message,
      details.code,
      details.ambiguous
    )
  }
}
