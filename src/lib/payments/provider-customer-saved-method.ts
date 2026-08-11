import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import {
  getPaymentProviderExecutionResolver,
  paymentProviderRuntimeEnvironment,
} from "./provider-platform-runtime"
import type { ProviderPaymentMethod } from "./provider-types"
import { providerSupportsCustomerSavedMethodCheckout } from "./provider-customer-saved-method-capability"

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

async function persistExactCustomer(input: {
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
      throw new Error("The saved payment customer identity does not match")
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

export async function prepareProviderCustomerSavedMethodCheckout(input: {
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
  saveRequested: boolean
}) {
  const environment = paymentProviderRuntimeEnvironment()
  const route = await resolvePaymentRouteFromDatabase({
    studioId: input.studioId,
    locationId: input.locationId,
    currency: input.currency,
    purpose: "ON_SESSION",
    environment,
  })
  let savedMethodRoute: Awaited<
    ReturnType<typeof resolvePaymentRouteFromDatabase>
  > | null = null
  try {
    savedMethodRoute = await resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: input.locationId,
      currency: input.currency,
      purpose: "SAVED_METHOD_SETUP",
      environment,
    })
  } catch {
    savedMethodRoute = null
  }
  if (
    !savedMethodRoute ||
    savedMethodRoute.providerAccountId !== route.providerAccountId ||
    savedMethodRoute.provider !== route.provider ||
    !providerSupportsCustomerSavedMethodCheckout(route.provider)
  ) {
    if (input.saveRequested) {
      throw new Error(
        "This processor account cannot safely save a card for customer-confirmed purchases yet"
      )
    }
    return null
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: route.providerAccountId,
    expectedStudioId: input.studioId,
    locationId: input.locationId,
    purpose: "NEW_PAYMENT",
    requiredCapability: "SAVED_PAYMENT_METHODS",
  })
  const supported =
    Boolean(execution.adapter.createCustomer) &&
    Boolean(execution.adapter.listPaymentMethods) &&
    (Boolean(execution.adapter.completeCustomerInitiatedSavedPayment) ||
      execution.adapter.embeddedCheckoutManagesCustomerSavedPaymentMethods === true) &&
    execution.adapter.capabilities.has("CUSTOMERS") &&
    execution.adapter.capabilities.has("SAVED_PAYMENT_METHODS")
  if (!supported) {
    if (input.saveRequested) {
      throw new Error(
        "This processor cannot safely save a card for customer-confirmed purchases yet"
      )
    }
    return null
  }
  if (
    input.saveRequested &&
    execution.adapter.embeddedCheckoutCanSaveCustomerPaymentMethod !== true
  ) {
    throw new Error(
      "This processor can reuse an approved saved card, but cannot save one during this purchase"
    )
  }

  let customer = await db.providerCustomer.findUnique({
    where: {
      providerAccountId_clientId: {
        providerAccountId: route.providerAccountId,
        clientId: input.client.id,
      },
    },
  })
  if (customer && (customer.studioId !== input.studioId || customer.status !== "ACTIVE")) {
    throw new Error("The saved payment customer is unavailable")
  }
  if (!customer && input.saveRequested) {
    const created = await execution.adapter.createCustomer!(execution.context, {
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
    customer = await persistExactCustomer({
      providerAccountId: route.providerAccountId,
      studioId: input.studioId,
      clientId: input.client.id,
      externalCustomerId: created.providerCustomerId,
      email: input.client.email.trim().toLowerCase(),
    })
  }
  if (!customer) return null

  const localMethods = await db.providerPaymentMethod.findMany({
    where: {
      providerAccountId: route.providerAccountId,
      providerCustomerId: customer.id,
      studioId: input.studioId,
      clientId: input.client.id,
      status: "ACTIVE",
      revokedAt: null,
      deletedAt: null,
      OR: [
        { mandates: { some: { status: "ACTIVE", revokedAt: null } } },
        { metadata: { path: ["customerSaveAuthority", "allowedInitiator"], equals: "CUSTOMER" } },
      ],
    },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    take: 10,
  })
  // Avoid an extra provider round trip for the common first-purchase case.
  // Existing methods are still canonically re-read before being shown.
  const canonicalMethods = localMethods.length
    ? await execution.adapter.listPaymentMethods!(
        execution.context,
        customer.externalCustomerId
      )
    : []
  const canonical = new Map(
    canonicalMethods
      .filter(
        (method) =>
          method.providerCustomerId === customer!.externalCustomerId &&
          method.status === "ACTIVE" &&
          method.customerInitiatedReusable === true
      )
      .map((method) => [method.providerPaymentMethodId, method] as const)
  )
  const savedPaymentMethods = execution.adapter
    .embeddedCheckoutManagesCustomerSavedPaymentMethods
    ? []
    : localMethods.flatMap((method) => {
        const verified = canonical.get(method.externalPaymentMethodId)
        if (!verified) return []
        return [
          {
            id: method.id,
            type: verified.type,
            brand: verified.brand || method.brand || null,
            last4: verified.last4 || method.last4 || null,
            expiryMonth: verified.expiryMonth || method.expiryMonth || null,
            expiryYear: verified.expiryYear || method.expiryYear || null,
            isDefault: method.isDefault,
          },
        ]
      })
  return {
    route,
    providerCustomerRefId: customer.id,
    externalCustomerId: customer.externalCustomerId,
    savedPaymentMethods,
  }
}

export async function recordVerifiedCustomerSavedPaymentMethod(input: {
  studioId: string
  clientId: string
  providerAccountId: string
  providerCustomerRefId: string
  externalCustomerId: string
  paymentId: string
  providerTransactionId: string
  method: ProviderPaymentMethod
  consent: {
    version: number
    source: string
    termsTextHash: string
    termsUrl: string
    consentedAt: Date
    evidence: Prisma.InputJsonObject
  }
}) {
  if (
    input.method.providerCustomerId !== input.externalCustomerId ||
    input.method.status !== "ACTIVE" ||
    input.method.customerInitiatedReusable !== true
  ) {
    throw new Error("The provider did not verify a customer-reusable payment method")
  }
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    const payment = await tx.payment.findFirst({
      where: {
        id: input.paymentId,
        studioId: input.studioId,
        clientId: input.clientId,
        providerAccountId: input.providerAccountId,
        providerCustomerRefId: input.providerCustomerRefId,
        providerTransactionId: input.providerTransactionId,
        status: "SUCCEEDED",
        paymentOperations: {
          some: {
            type: "CREATE_PAYMENT",
            status: "SUCCEEDED",
            providerAccountId: input.providerAccountId,
            providerResourceId: input.providerTransactionId,
          },
        },
      },
      select: { id: true, providerPaymentMethodRefId: true },
    })
    const customer = await tx.providerCustomer.findFirst({
      where: {
        id: input.providerCustomerRefId,
        providerAccountId: input.providerAccountId,
        studioId: input.studioId,
        clientId: input.clientId,
        externalCustomerId: input.externalCustomerId,
        status: "ACTIVE",
      },
    })
    if (!payment || !customer) {
      throw new Error("The successful payment does not match its provider customer")
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ProviderPaymentMethod" WHERE "providerAccountId" = ${input.providerAccountId} AND "externalPaymentMethodId" = ${input.method.providerPaymentMethodId} FOR UPDATE`
    )
    const existing = await tx.providerPaymentMethod.findUnique({
      where: {
        providerAccountId_externalPaymentMethodId: {
          providerAccountId: input.providerAccountId,
          externalPaymentMethodId: input.method.providerPaymentMethodId,
        },
      },
    })
    if (
      existing &&
      (existing.providerCustomerId !== customer.id ||
        existing.studioId !== input.studioId ||
        existing.clientId !== input.clientId ||
        existing.type !== input.method.type ||
        existing.status !== "ACTIVE" ||
        existing.revokedAt ||
        existing.deletedAt)
    ) {
      throw new Error("The existing saved method belongs to a different identity")
    }
    const authority = {
      version: 1,
      allowedInitiator: "CUSTOMER",
      consentVersion: input.consent.version,
      consentSource: input.consent.source,
      termsTextHash: input.consent.termsTextHash,
      termsUrl: input.consent.termsUrl,
      consentedAt: input.consent.consentedAt.toISOString(),
      initialPaymentId: input.paymentId,
      initialProviderTransactionId: input.providerTransactionId,
      evidence: input.consent.evidence,
    } satisfies Prisma.InputJsonObject
    const defaultCount = existing
      ? 1
      : await tx.providerPaymentMethod.count({
          where: {
            providerAccountId: input.providerAccountId,
            providerCustomerId: customer.id,
            status: "ACTIVE",
            revokedAt: null,
            deletedAt: null,
          },
        })
    const method = existing
      ? await tx.providerPaymentMethod.update({
          where: { id: existing.id },
          data: {
            reusable: existing.reusable || input.method.reusable,
            brand: input.method.brand || existing.brand,
            last4: input.method.last4 || existing.last4,
            expiryMonth: input.method.expiryMonth || existing.expiryMonth,
            expiryYear: input.method.expiryYear || existing.expiryYear,
            metadata: {
              ...record(existing.metadata),
              customerSaveAuthority: authority,
            } as Prisma.InputJsonObject,
          },
        })
      : await tx.providerPaymentMethod.create({
          data: {
            providerAccountId: input.providerAccountId,
            providerCustomerId: customer.id,
            studioId: input.studioId,
            clientId: input.clientId,
            externalPaymentMethodId: input.method.providerPaymentMethodId,
            type: input.method.type,
            status: "ACTIVE",
            reusable: input.method.reusable,
            isDefault: defaultCount === 0,
            brand: input.method.brand || null,
            last4: input.method.last4 || null,
            expiryMonth: input.method.expiryMonth || null,
            expiryYear: input.method.expiryYear || null,
            createdFromPaymentId: input.paymentId,
            metadata: { customerSaveAuthority: authority },
          },
        })
    if (
      payment.providerPaymentMethodRefId &&
      payment.providerPaymentMethodRefId !== method.id
    ) {
      throw new Error("The payment method identity changed before it was saved")
    }
    const linked = await tx.payment.updateMany({
      where: {
        id: payment.id,
        providerAccountId: input.providerAccountId,
        OR: [
          { providerPaymentMethodRefId: null },
          { providerPaymentMethodRefId: method.id },
        ],
      },
      data: { providerPaymentMethodRefId: method.id },
    })
    if (linked.count !== 1) {
      throw new Error("The payment could not be linked to its saved method")
    }
    return method
  })
}
