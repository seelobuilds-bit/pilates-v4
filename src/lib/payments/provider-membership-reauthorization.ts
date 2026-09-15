import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import {
  getPaymentProviderExecutionResolver,
  paymentProviderRuntimeEnvironment,
} from "./provider-platform-runtime"

export const MEMBERSHIP_REAUTHORIZATION_REASON =
  "SAVED_PAYMENT_AUTHORITY_UNAVAILABLE" as const

type ReauthorizationMarker = Readonly<{
  version: 1
  state: "REQUIRED"
  reason: typeof MEMBERSHIP_REAUTHORIZATION_REASON
  batchId: string
  preparedAt: string
  noChargeBeforeCustomerAuthorization: true
}>

function jsonRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function parseMembershipReauthorizationMarker(
  value: unknown
): ReauthorizationMarker | null {
  const metadata = jsonRecord(value)
  const marker = jsonRecord(metadata?.paymentReauthorization)
  if (
    marker?.version !== 1 ||
    marker.state !== "REQUIRED" ||
    marker.reason !== MEMBERSHIP_REAUTHORIZATION_REASON ||
    typeof marker.batchId !== "string" ||
    !marker.batchId.trim() ||
    typeof marker.preparedAt !== "string" ||
    Number.isNaN(new Date(marker.preparedAt).getTime()) ||
    marker.noChargeBeforeCustomerAuthorization !== true
  ) {
    return null
  }
  return marker as ReauthorizationMarker
}

function addUtcMonths(date: Date, months: number) {
  const next = new Date(date)
  const day = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + months)
  const lastDay = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)
  ).getUTCDate()
  next.setUTCDate(Math.min(day, lastDay))
  return next
}

export function addPlanBillingInterval(input: {
  from: Date
  interval: string | null
  intervalCount: number | null
}) {
  const count = input.intervalCount || 1
  if (!Number.isSafeInteger(count) || count < 1 || count > 120) return null
  const interval = input.interval?.trim().toLowerCase()
  if (interval === "day" || interval === "daily") {
    return new Date(input.from.getTime() + count * 24 * 60 * 60 * 1000)
  }
  if (interval === "week" || interval === "weekly") {
    return new Date(input.from.getTime() + count * 7 * 24 * 60 * 60 * 1000)
  }
  if (interval === "month" || interval === "monthly") {
    return addUtcMonths(input.from, count)
  }
  if (interval === "year" || interval === "yearly" || interval === "annual") {
    return addUtcMonths(input.from, count * 12)
  }
  return null
}

export function futureMembershipReauthorizationBoundary(input: {
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
  now: Date
}) {
  let previous =
    input.currentIntervalStart &&
    input.currentIntervalEnd &&
    input.currentIntervalStart < input.currentIntervalEnd
      ? new Date(input.currentIntervalStart)
      : new Date(input.now)
  let boundary = input.currentIntervalEnd
    ? new Date(input.currentIntervalEnd)
    : addPlanBillingInterval({
        from: previous,
        interval: input.billingInterval,
        intervalCount: input.billingIntervalCount,
      })
  for (let step = 0; boundary && boundary <= input.now && step < 1_200; step += 1) {
    previous = new Date(boundary)
    boundary = addPlanBillingInterval({
      from: boundary,
      interval: input.billingInterval,
      intervalCount: input.billingIntervalCount,
    })
  }
  if (!boundary || boundary <= input.now) return null
  return { currentPeriodStart: previous, currentPeriodEnd: boundary }
}

export function membershipReauthorizationPlaceholderPeriod(input: {
  source: string | null
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
  billingInterval: string | null
  billingIntervalCount: number | null
  now: Date
}) {
  if (input.source !== "backup_stripe_one_time") {
    return futureMembershipReauthorizationBoundary(input)
  }
  // A backup purchase paid for exactly one period. Advancing this placeholder
  // invents an unpaid period and prevents the recovery verifier from matching
  // the original grant. Activation separately proves the payment and consent
  // before choosing a new charge date; this placeholder has no charge authority.
  const start = input.currentIntervalStart
  const end = input.currentIntervalEnd
  if (!start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    return null
  }
  return { currentPeriodStart: new Date(start), currentPeriodEnd: new Date(end) }
}

function safeReference(value: unknown, label: string) {
  const normalized = typeof value === "string" ? value.trim() : ""
  if (!normalized || normalized.length > 255 || /\p{Cc}/u.test(normalized)) {
    throw new Error(`${label} is invalid`)
  }
  return normalized
}

/**
 * Creates the non-chargeable PAUSED bridge needed by the existing, audited
 * payment-method recovery flow. It runs only for a deliberately quarantined
 * legacy plan with no live provider agreement.
 */
export async function ensureMembershipReauthorizationPlaceholder(input: {
  studioId: string
  clientId: string
  planId: string
  now?: Date
}) {
  const now = input.now || new Date()
  const plan = await db.clientBookingPlan.findFirst({
    where: {
      id: input.planId,
      studioId: input.studioId,
      clientId: input.clientId,
      kind: { in: ["MEMBERSHIP", "PACK"] },
      stripeProcessor: "PROVIDER_NEUTRAL",
      status: { in: ["payment_method_required", "manual_review"] },
      autoRenew: false,
      nextChargeAt: null,
      cancelledAt: null,
    },
    include: {
      client: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
        },
      },
      providerBillingAgreements: {
        where: { status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] } },
        select: { id: true },
        take: 2,
      },
    },
  })
  if (!plan || !parseMembershipReauthorizationMarker(plan.metadata)) return null
  if (plan.providerBillingAgreements.length > 0) return null

  const environment = paymentProviderRuntimeEnvironment()
  const [offSessionRoute, setupRoute] = await Promise.all([
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: plan.locationId,
      currency: plan.currency,
      purpose: "OFF_SESSION",
      environment,
      at: now,
    }),
    resolvePaymentRouteFromDatabase({
      studioId: input.studioId,
      locationId: plan.locationId,
      currency: plan.currency,
      purpose: "SAVED_METHOD_SETUP",
      environment,
      at: now,
    }),
  ])
  if (offSessionRoute.providerAccountId !== setupRoute.providerAccountId) {
    throw new Error(
      "Saved-card setup and future membership billing must use the same payment account"
    )
  }
  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: setupRoute.providerAccountId,
    expectedStudioId: input.studioId,
    locationId: plan.locationId,
    purpose: "NEW_PAYMENT",
    requiredCapability: "OFF_SESSION_PAYMENTS",
    now,
  })
  if (
    !execution.adapter.createCustomer ||
    !execution.adapter.createPaymentMethodSetup ||
    !execution.adapter.retrievePaymentMethodSetup ||
    !execution.adapter.chargeSavedPaymentMethod
  ) {
    throw new Error(
      "The selected payment account cannot securely re-authorise this membership"
    )
  }

  let customer = await db.providerCustomer.findUnique({
    where: {
      providerAccountId_clientId: {
        providerAccountId: setupRoute.providerAccountId,
        clientId: input.clientId,
      },
    },
  })
  if (!customer) {
    const created = await execution.adapter.createCustomer(execution.context, {
      localClientId: plan.client.id,
      idempotencyKey: `reauthorization-customer:${setupRoute.providerAccountId}:${plan.client.id}`,
      email: plan.client.email.trim().toLowerCase(),
      firstName: plan.client.firstName,
      lastName: plan.client.lastName,
      phone: plan.client.phone || null,
      metadata: {
        studioId: input.studioId,
        clientId: input.clientId,
        purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT",
      },
    })
    const externalCustomerId = safeReference(
      created.providerCustomerId,
      "Provider customer"
    )
    try {
      customer = await db.providerCustomer.create({
        data: {
          providerAccountId: setupRoute.providerAccountId,
          studioId: input.studioId,
          clientId: input.clientId,
          externalCustomerId,
          emailSnapshot: plan.client.email.trim().toLowerCase(),
          status: "ACTIVE",
        },
      })
    } catch (error) {
      customer = await db.providerCustomer.findUnique({
        where: {
          providerAccountId_clientId: {
            providerAccountId: setupRoute.providerAccountId,
            clientId: input.clientId,
          },
        },
      })
      if (!customer || customer.externalCustomerId !== externalCustomerId) throw error
    }
  }
  if (
    customer.studioId !== input.studioId ||
    customer.status !== "ACTIVE"
  ) {
    throw new Error("The provider customer identity is not active")
  }

  const membershipBoundary =
    plan.kind === "MEMBERSHIP"
      ? membershipReauthorizationPlaceholderPeriod({
          source: plan.source,
          currentIntervalStart: plan.currentIntervalStart,
          currentIntervalEnd: plan.currentIntervalEnd,
          billingInterval: plan.billingInterval,
          billingIntervalCount: plan.billingIntervalCount,
          now,
        })
      : null
  if (plan.kind === "MEMBERSHIP" && !membershipBoundary) {
    throw new Error(
      "This membership has no verifiable billing period. The studio must review its paid dates and billing interval first."
    )
  }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.id} FOR UPDATE`
    )
    const current = await tx.clientBookingPlan.findFirst({
      where: {
        id: plan.id,
        studioId: input.studioId,
        clientId: input.clientId,
        stripeProcessor: "PROVIDER_NEUTRAL",
        status: { in: ["payment_method_required", "manual_review"] },
        autoRenew: false,
        nextChargeAt: null,
        cancelledAt: null,
      },
      select: { metadata: true },
    })
    if (!current || !parseMembershipReauthorizationMarker(current.metadata)) {
      throw new Error("The membership re-authorisation state changed")
    }
    const nonTerminal = await tx.providerBillingAgreement.findMany({
      where: {
        clientBookingPlanId: plan.id,
        status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
      },
      take: 2,
    })
    if (nonTerminal.length === 1) return nonTerminal[0]
    if (nonTerminal.length > 1) {
      throw new Error("More than one membership billing authority exists")
    }
    const exactCustomer = await tx.providerCustomer.findFirst({
      where: {
        id: customer.id,
        providerAccountId: setupRoute.providerAccountId,
        studioId: input.studioId,
        clientId: input.clientId,
        status: "ACTIVE",
      },
    })
    if (!exactCustomer) throw new Error("The provider customer identity changed")
    const latest = await tx.providerBillingAgreement.findFirst({
      where: { clientBookingPlanId: plan.id },
      orderBy: { version: "desc" },
      select: { version: true },
    })
    return tx.providerBillingAgreement.create({
      data: {
        studioId: input.studioId,
        clientBookingPlanId: plan.id,
        providerAccountId: setupRoute.providerAccountId,
        providerCustomerId: customer.id,
        version: (latest?.version || 0) + 1,
        billingMode: "CURRENT_SCHEDULED",
        status: "PAUSED",
        effectiveFrom: membershipBoundary?.currentPeriodStart || null,
        currentPeriodStart: membershipBoundary?.currentPeriodStart || null,
        currentPeriodEnd: membershipBoundary?.currentPeriodEnd || null,
        metadata: {
          version: 1,
          source: "legacy_membership_reauthorization_pending",
          noChargeAuthority: true,
          setupRouteId: setupRoute.routeId,
          offSessionRouteId: offSessionRoute.routeId,
          reauthorizationBatchId:
            parseMembershipReauthorizationMarker(current.metadata)?.batchId,
        },
      },
    })
  })
}
