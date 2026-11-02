import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  paymentProviderAdapterSupportsSavedMethodSetup,
  type PaymentProviderAdapter,
} from "./provider-adapter"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import {
  getPaymentProviderExecutionResolver,
  paymentProviderRuntimeEnvironment,
} from "./provider-platform-runtime"
import {
  PROVIDER_RECURRING_CONSENT_TEXT,
  PROVIDER_RECURRING_CONSENT_VERSION,
  isProviderRecurringConsentRequest,
} from "./provider-recurring-consent"
import type { PaymentProviderCapability } from "./provider-types"

const REQUIRED_RECURRING_CAPABILITIES = [
  "CUSTOMERS",
  "SAVED_PAYMENT_METHODS",
  "OFF_SESSION_PAYMENTS",
] as const satisfies readonly PaymentProviderCapability[]

export class ProviderRecurringCheckoutError extends Error {
  constructor(
    readonly code:
      | "RECURRING_CONSENT_REQUIRED"
      | "RECURRING_PROVIDER_UNSUPPORTED"
      | "RECURRING_CUSTOMER_UNAVAILABLE",
    message: string
  ) {
    super(message)
    this.name = "ProviderRecurringCheckoutError"
  }
}

export function providerRecurringConsentTermsHash() {
  return createHash("sha256")
    .update(PROVIDER_RECURRING_CONSENT_TEXT, "utf8")
    .digest("hex")
}

function recurringTermsUrl(baseUrl: string) {
  const url = new URL("/terms-of-service", baseUrl)
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_CONSENT_REQUIRED",
      "Recurring payment terms are not configured securely"
    )
  }
  return url.toString()
}

export function createProviderRecurringConsentEvidence(input: {
  request: unknown
  checkoutBaseUrl: string
  source: "web_booking" | "web_embed" | "mobile_booking" | "membership_arrangement"
  now?: Date
  evidence: Prisma.InputJsonObject
}) {
  if (!isProviderRecurringConsentRequest(input.request)) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_CONSENT_REQUIRED",
      "Accept the recurring payment authorisation before continuing"
    )
  }
  const consentedAt = input.now || new Date()
  return {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: input.source,
    termsTextHash: providerRecurringConsentTermsHash(),
    termsUrl: recurringTermsUrl(input.checkoutBaseUrl),
    consentedAt,
    evidence: {
      version: 1,
      ...input.evidence,
    } satisfies Prisma.InputJsonObject,
  }
}

function safeExternalReference(value: string, label: string) {
  const normalized = value.trim()
  if (!normalized || normalized.length > 255 || /\p{Cc}/u.test(normalized)) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_CUSTOMER_UNAVAILABLE",
      `${label} is invalid`
    )
  }
  return normalized
}

function recurringAcquisitionMode(input: {
  adapter: PaymentProviderAdapter
  availableCapabilities: ReadonlySet<PaymentProviderCapability>
  presentationPreference: "HOSTED_REDIRECT" | "EMBEDDED_WEB" | "NATIVE_SDK"
}) {
  const presentationCapability = input.presentationPreference !== "HOSTED_REDIRECT"
    ? "EMBEDDED_CHECKOUT"
    : "HOSTED_CHECKOUT"
  const requiredCapabilities = [
    presentationCapability,
    ...REQUIRED_RECURRING_CAPABILITIES,
  ] as const satisfies readonly PaymentProviderCapability[]
  const missing = requiredCapabilities.filter(
    (capability) =>
      !input.availableCapabilities.has(capability) ||
      !input.adapter.capabilities.has(capability)
  )
  const checkoutCanSavePaymentMethod = input.presentationPreference !== "HOSTED_REDIRECT"
    ? input.adapter.embeddedCheckoutCanSavePaymentMethod === true
    : input.adapter.hostedCheckoutCanSavePaymentMethod === true
  if (
    missing.length > 0 ||
    !input.adapter.createCustomer ||
    !input.adapter.listPaymentMethods ||
    !input.adapter.retrievePayment ||
    !input.adapter.chargeSavedPaymentMethod ||
    (!checkoutCanSavePaymentMethod &&
      !paymentProviderAdapterSupportsSavedMethodSetup(input.adapter))
  ) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_PROVIDER_UNSUPPORTED",
      missing.length > 0
        ? `This payment account is missing recurring capabilities: ${missing.join(", ")}`
        : "This provider cannot establish and verify reusable payment authority"
    )
  }
  return Object.freeze({
    checkoutCanSavePaymentMethod,
    requiresPostPaymentSetup: !checkoutCanSavePaymentMethod,
  })
}

async function persistExactProviderCustomer(input: {
  providerAccountId: string
  studioId: string
  clientId: string
  externalCustomerId: string
  email: string
}) {
  const existing = await db.providerCustomer.findUnique({
    where: {
      providerAccountId_clientId: {
        providerAccountId: input.providerAccountId,
        clientId: input.clientId,
      },
    },
  })
  if (existing) {
    if (
      existing.studioId !== input.studioId ||
      existing.externalCustomerId !== input.externalCustomerId ||
      existing.status !== "ACTIVE"
    ) {
      throw new ProviderRecurringCheckoutError(
        "RECURRING_CUSTOMER_UNAVAILABLE",
        "The existing provider customer identity does not match this checkout"
      )
    }
    return existing
  }

  try {
    return await db.providerCustomer.create({
      data: {
        providerAccountId: input.providerAccountId,
        studioId: input.studioId,
        clientId: input.clientId,
        externalCustomerId: input.externalCustomerId,
        status: "ACTIVE",
        emailSnapshot: input.email,
      },
    })
  } catch (error) {
    // A concurrent request uses the same deterministic provider idempotency
    // key. Re-read the unique local identity and only accept an exact match.
    const raced = await db.providerCustomer.findUnique({
      where: {
        providerAccountId_clientId: {
          providerAccountId: input.providerAccountId,
          clientId: input.clientId,
        },
      },
    })
    if (
      raced?.studioId === input.studioId &&
      raced.externalCustomerId === input.externalCustomerId &&
      raced.status === "ACTIVE"
    ) {
      return raced
    }
    throw error
  }
}

/**
 * Stored on a membership/auto-renew checkout taken through a one-off-only
 * processor (no renewal route). The payment buys one period; finalization
 * then ends the plan at that period instead of asking for renewal setup.
 */
export const ONE_PAID_PERIOD_RECURRING_ACQUISITION = Object.freeze({
  version: 1,
  onePaidPeriod: true,
})

export function checkoutRequestIsOnePaidPeriod(requestMetadata: unknown) {
  if (!requestMetadata || typeof requestMetadata !== "object" || Array.isArray(requestMetadata)) {
    return false
  }
  const context = (requestMetadata as Record<string, unknown>).context
  if (!context || typeof context !== "object" || Array.isArray(context)) return false
  const acquisition = (context as Record<string, unknown>).recurringAcquisition
  return Boolean(
    acquisition &&
      typeof acquisition === "object" &&
      !Array.isArray(acquisition) &&
      (acquisition as Record<string, unknown>).version === 1 &&
      (acquisition as Record<string, unknown>).onePaidPeriod === true
  )
}

export async function prepareProviderRecurringCheckoutCustomer(input: {
  studioId: string
  client: {
    id: string
    email: string
    firstName: string
    lastName: string
    phone?: string | null
  }
  locationId: string | null
  currency: string
  presentationPreference?: "HOSTED_REDIRECT" | "EMBEDDED_WEB" | "NATIVE_SDK"
}) {
  const preparationStartedAt = Date.now()
  const presentationPreference = input.presentationPreference || "HOSTED_REDIRECT"
  const environment = paymentProviderRuntimeEnvironment()
  const routeStartedAt = Date.now()
  const [route, renewalRoute, setupRoute] = await Promise.all([
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      purpose: "ON_SESSION",
      environment,
    }),
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      purpose: "OFF_SESSION",
      environment,
    }).catch(() => {
      throw new ProviderRecurringCheckoutError(
        "RECURRING_PROVIDER_UNSUPPORTED",
        "This studio has not configured a matching renewal route for this recurring purchase"
      )
    }),
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      purpose: "SAVED_METHOD_SETUP",
      environment,
    }).catch(() => {
      throw new ProviderRecurringCheckoutError(
        "RECURRING_PROVIDER_UNSUPPORTED",
        "This studio has not configured a matching save-payment-method route for this recurring purchase"
      )
    }),
  ])
  const routeMs = Date.now() - routeStartedAt
  if (renewalRoute.providerAccountId !== route.providerAccountId) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_PROVIDER_UNSUPPORTED",
      "The initial payment and renewal routes must use the same processor account"
    )
  }
  if (setupRoute.providerAccountId !== route.providerAccountId) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_PROVIDER_UNSUPPORTED",
      "The initial payment, saved-method and renewal routes must use the same processor account"
    )
  }
  const runtimeStartedAt = Date.now()
  const [account, execution, existing] = await Promise.all([
    db.paymentProviderAccount.findFirst({
      where: {
        id: route.providerAccountId,
        studioId: input.studioId,
        ownership: "STUDIO_OWNED",
        status: "ACTIVE",
        acceptsNewPayments: true,
      },
      include: {
        capabilities: { select: { capability: true, status: true } },
      },
    }),
    getPaymentProviderExecutionResolver().resolve({
      providerAccountId: route.providerAccountId,
      expectedStudioId: input.studioId,
      locationId: input.locationId,
      purpose: "NEW_PAYMENT",
      requiredCapability:
        presentationPreference !== "HOSTED_REDIRECT"
          ? "EMBEDDED_CHECKOUT"
          : "HOSTED_CHECKOUT",
    }),
    db.providerCustomer.findUnique({
      where: {
        providerAccountId_clientId: {
          providerAccountId: route.providerAccountId,
          clientId: input.client.id,
        },
      },
    }),
  ])
  const runtimeMs = Date.now() - runtimeStartedAt
  if (!account) {
    throw new ProviderRecurringCheckoutError(
      "RECURRING_PROVIDER_UNSUPPORTED",
      "The selected studio-owned payment account is unavailable"
    )
  }
  const availableCapabilities = new Set(
    account.capabilities
      .filter((entry) => entry.status === "AVAILABLE")
      .map((entry) => entry.capability)
  )
  const acquisition = recurringAcquisitionMode({
    adapter: execution.adapter,
    availableCapabilities,
    presentationPreference,
  })

  if (existing) {
    if (existing.studioId !== input.studioId || existing.status !== "ACTIVE") {
      throw new ProviderRecurringCheckoutError(
        "RECURRING_CUSTOMER_UNAVAILABLE",
        "The saved provider customer is inactive or belongs to another studio"
      )
    }
    const response = {
      route,
      renewalRoute,
      setupRoute,
      ...acquisition,
      providerCustomerRefId: existing.id,
      externalCustomerId: existing.externalCustomerId,
    }
    const totalMs = Date.now() - preparationStartedAt
    if (totalMs >= 2_000) {
      console.warn("Slow recurring checkout customer preparation", {
        provider: execution.context.account.provider,
        routeMs,
        runtimeMs,
        providerCustomerCreateMs: 0,
        totalMs,
      })
    }
    return response
  }

  const providerCustomerStartedAt = Date.now()
  const result = await execution.adapter.createCustomer!(execution.context, {
    localClientId: input.client.id,
    idempotencyKey: `customer:${route.providerAccountId}:${input.client.id}`,
    email: input.client.email.trim().toLowerCase(),
    firstName: input.client.firstName,
    lastName: input.client.lastName,
    phone: input.client.phone || null,
    metadata: {
      studioId: input.studioId,
      clientId: input.client.id,
    },
  })
  const externalCustomerId = safeExternalReference(
    result.providerCustomerId,
    "Provider customer"
  )
  const customer = await persistExactProviderCustomer({
    providerAccountId: route.providerAccountId,
    studioId: input.studioId,
    clientId: input.client.id,
    externalCustomerId,
    email: input.client.email.trim().toLowerCase(),
  })
  const providerCustomerCreateMs = Date.now() - providerCustomerStartedAt
  const response = {
    route,
    renewalRoute,
    setupRoute,
    ...acquisition,
    providerCustomerRefId: customer.id,
    externalCustomerId: customer.externalCustomerId,
  }
  const totalMs = Date.now() - preparationStartedAt
  if (totalMs >= 2_000) {
    console.warn("Slow recurring checkout customer preparation", {
      provider: execution.context.account.provider,
      routeMs,
      runtimeMs,
      providerCustomerCreateMs,
      totalMs,
    })
  }
  return response
}

export function parsePersistedRecurringConsent(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (
    record.version !== PROVIDER_RECURRING_CONSENT_VERSION ||
    (record.source !== "web_booking" &&
      record.source !== "web_embed" &&
      record.source !== "mobile_booking" &&
      record.source !== "membership_arrangement") ||
    typeof record.termsTextHash !== "string" ||
    record.termsTextHash !== providerRecurringConsentTermsHash() ||
    typeof record.termsUrl !== "string" ||
    typeof record.consentedAt !== "string" ||
    !record.evidence ||
    typeof record.evidence !== "object" ||
    Array.isArray(record.evidence)
  ) {
    return null
  }
  const consentedAt = new Date(record.consentedAt)
  if (Number.isNaN(consentedAt.getTime())) return null
  return {
    version: PROVIDER_RECURRING_CONSENT_VERSION,
    source: record.source,
    termsTextHash: record.termsTextHash,
    termsUrl: record.termsUrl,
    consentedAt,
    evidence: record.evidence as Prisma.InputJsonObject,
  }
}
