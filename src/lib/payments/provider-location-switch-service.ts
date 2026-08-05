import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  releaseUnpaidFutureMembershipReservationBookings,
  scheduleCancelledReservationJobs,
} from "@/lib/client-booking-plans"
import {
  dedupeRenewalAuthorityLossReservationTargets,
  renewalAuthorityLossReservationTarget,
  RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES,
  type RenewalAuthorityLossReservationTarget,
} from "./provider-renewal-authority-loss"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import { providerPaymentMethodAuthorityLockKey } from "./provider-payment-method-authority-lock"
import {
  assertProviderLocationSwitchConfirmation,
  buildProviderLocationSwitchPlan,
  PROVIDER_MANAGED_LOCATION_SWITCH_BLOCKER_MESSAGE,
  type ProviderLocationSwitchSnapshot,
} from "./provider-location-switch"
import {
  paymentLocationScopeKey,
  paymentProviderAccountHasUsableCredential,
} from "./payment-routing"
import type { PaymentProviderEnvironment } from "./provider-types"
import { storedProviderAccountTransitionMode } from "./provider-switch-operation"
import { providerAccountRetirementBlocksExecution } from "./provider-account-retirement"

const ACTIVE_AGREEMENT_STATUSES = [
  "PENDING",
  "ACTIVE",
  "PAUSED",
  "BROKEN",
] as const

export class ProviderLocationSwitchError extends Error {
  constructor(
    readonly code:
      | "INVALID_INPUT"
      | "ACCOUNT_NOT_FOUND"
      | "LOCATION_NOT_FOUND"
      | "SOURCE_ACCOUNT_UNAVAILABLE"
      | "REPLACEMENT_ACCOUNT_UNAVAILABLE"
      | "LOCATION_SWITCH_BLOCKED",
    message: string,
    readonly blockers: readonly string[] = []
  ) {
    super(message)
    this.name = "ProviderLocationSwitchError"
  }
}

type LocationSwitchInput = Readonly<{
  studioId: string
  sourceProviderAccountId: string
  replacementProviderAccountId: string
  locationId: string
  currency: string
  environment: PaymentProviderEnvironment
}>

function normalizedInput(input: LocationSwitchInput): LocationSwitchInput {
  const normalized = {
    ...input,
    studioId: input.studioId.trim(),
    sourceProviderAccountId: input.sourceProviderAccountId.trim(),
    replacementProviderAccountId:
      input.replacementProviderAccountId.trim(),
    locationId: input.locationId.trim(),
    currency: input.currency.trim().toLowerCase(),
  }
  if (
    !normalized.studioId ||
    !normalized.sourceProviderAccountId ||
    !normalized.replacementProviderAccountId ||
    normalized.sourceProviderAccountId ===
      normalized.replacementProviderAccountId ||
    !normalized.locationId ||
    !/^[a-z]{3}$/.test(normalized.currency) ||
    (normalized.environment !== "SANDBOX" &&
      normalized.environment !== "LIVE")
  ) {
    throw new ProviderLocationSwitchError(
      "INVALID_INPUT",
      "The location, currency, environment, source account, and replacement account are required."
    )
  }
  return normalized
}

function metadataRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Prisma.JsonObject)
    : {}
}

function mergeLocationTransitionMetadata(
  value: Prisma.JsonValue | null,
  transition: Prisma.InputJsonObject
): Prisma.InputJsonObject {
  return {
    ...metadataRecord(value),
    providerTransition: transition,
  }
}

function routeScopeLockKey(input: LocationSwitchInput, purpose: string) {
  return [
    input.studioId,
    input.environment,
    paymentLocationScopeKey(input.locationId),
    input.currency,
    purpose,
  ].join(":")
}

const LOCATION_SWITCH_INCLUDE = {
  providerBillingAgreements: {
    orderBy: [{ version: "desc" as const }, { createdAt: "desc" as const }],
    include: {
      providerPaymentMethod: {
        select: {
          id: true,
          providerAccountId: true,
          externalPaymentMethodId: true,
        },
      },
    },
  },
} satisfies Prisma.ClientBookingPlanInclude

type LocationSwitchPlanRecord = Prisma.ClientBookingPlanGetPayload<{
  include: typeof LOCATION_SWITCH_INCLUDE
}>

type ExactScheduledAgreement = Readonly<{
  plan: LocationSwitchPlanRecord
  agreement: LocationSwitchPlanRecord["providerBillingAgreements"][number]
}>

function classifyPlanAuthorities(
  plans: readonly LocationSwitchPlanRecord[],
  sourceProviderAccountId: string
) {
  const currentScheduled: ExactScheduledAgreement[] = []
  let providerManagedAgreements = 0
  let ambiguousBillingAuthorities = 0

  for (const plan of plans) {
    const authority = resolveSingleProviderBillingAuthority(
      plan.providerBillingAgreements
    )
    if (authority.kind === "AMBIGUOUS") {
      if (
        authority.authorities.some(
          (agreement) =>
            agreement.providerAccountId === sourceProviderAccountId
        )
      ) {
        ambiguousBillingAuthorities += 1
      }
      continue
    }
    if (
      authority.kind !== "EXACT" ||
      authority.authority.providerAccountId !== sourceProviderAccountId
    ) {
      continue
    }
    const agreement = authority.authority
    if (agreement.billingMode === "PROVIDER_MANAGED") {
      providerManagedAgreements += 1
      continue
    }

    const terminalPlan =
      plan.status === "ending" || plan.status === "cancelled"
    const eligibleIdentity =
      (plan.kind === "MEMBERSHIP" || plan.kind === "PACK") &&
      plan.stripeProcessor === "PROVIDER_NEUTRAL" &&
      !plan.stripeSubscriptionId &&
      !plan.stripeConnectedAccountId
    const runnableState =
      plan.autoRenew &&
      new Set(["active", "pending_payment", "billing"]).has(plan.status)
    const recoverableState =
      !plan.autoRenew &&
      // `manual_review` is deliberately excluded: a location switch must not
      // erase an unrelated settlement, refund, or authority warning by
      // relabelling it as ordinary payment-method recovery.
      new Set([
        "payment_method_required",
        "authentication_required",
        "paused",
      ]).has(plan.status)
    if (
      terminalPlan &&
      !plan.autoRenew &&
      agreement.cancelAtPeriodEnd
    ) {
      // This local schedule is already ending and cannot be reauthorized.
      // The old account remains available, so leaving it untouched is safer.
      continue
    }
    if (
      !eligibleIdentity ||
      (!runnableState && !recoverableState) ||
      agreement.status === "BROKEN" ||
      agreement.cancelAtPeriodEnd
    ) {
      ambiguousBillingAuthorities += 1
      continue
    }
    currentScheduled.push({ plan, agreement })
  }
  return {
    currentScheduled,
    providerManagedAgreements,
    ambiguousBillingAuthorities,
  }
}

async function readLocationSwitchState(
  client: typeof db | Prisma.TransactionClient,
  rawInput: LocationSwitchInput,
  now: Date
) {
  const input = normalizedInput(rawInput)
  const [sourceAccount, replacementAccount, location] = await Promise.all([
    client.paymentProviderAccount.findFirst({
      where: {
        id: input.sourceProviderAccountId,
        studioId: input.studioId,
      },
      include: {
        capabilities: { select: { capability: true, status: true } },
        credentialVersions: {
          where: {
            status: "ACTIVE",
            validFrom: { lte: now },
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: {
            id: true,
            authScheme: true,
            status: true,
            validFrom: true,
            expiresAt: true,
            revokedAt: true,
          },
        },
      },
    }),
    client.paymentProviderAccount.findFirst({
      where: {
        id: input.replacementProviderAccountId,
        studioId: input.studioId,
      },
      include: {
        capabilities: { select: { capability: true, status: true } },
        credentialVersions: {
          where: {
            status: "ACTIVE",
            validFrom: { lte: now },
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: {
            id: true,
            authScheme: true,
            status: true,
            validFrom: true,
            expiresAt: true,
            revokedAt: true,
          },
        },
      },
    }),
    client.location.findFirst({
      where: {
        id: input.locationId,
        studioId: input.studioId,
        isActive: true,
      },
      select: { id: true, name: true },
    }),
  ])
  if (!sourceAccount) {
    throw new ProviderLocationSwitchError(
      "ACCOUNT_NOT_FOUND",
      "The source provider account was not found."
    )
  }
  if (!replacementAccount) {
    throw new ProviderLocationSwitchError(
      "ACCOUNT_NOT_FOUND",
      "The replacement provider account was not found."
    )
  }
  if (!location) {
    throw new ProviderLocationSwitchError(
      "LOCATION_NOT_FOUND",
      "The selected location was not found or is inactive."
    )
  }
  const sourceCapabilities = new Set(
    sourceAccount.capabilities
      .filter((capability) => capability.status === "AVAILABLE")
      .map((capability) => capability.capability)
  )
  if (
    sourceAccount.environment !== input.environment ||
    sourceAccount.ownership !== "STUDIO_OWNED" ||
    sourceAccount.connectionType === "LEGACY_CONNECT" ||
    sourceAccount.status !== "ACTIVE" ||
    sourceAccount.disabledAt ||
    !paymentProviderAccountHasUsableCredential(sourceAccount, now) ||
    storedProviderAccountTransitionMode(sourceAccount.metadata) !== null ||
    providerAccountRetirementBlocksExecution(sourceAccount.metadata)
  ) {
    throw new ProviderLocationSwitchError(
      "SOURCE_ACCOUNT_UNAVAILABLE",
      "The source account is unavailable for a planned location switch. If access was lost, use Account lost; do not describe its subscriptions as safely pinned."
    )
  }
  const replacementCapabilities = new Set(
    replacementAccount.capabilities
      .filter((capability) => capability.status === "AVAILABLE")
      .map((capability) => capability.capability)
  )
  if (
    replacementAccount.environment !== input.environment ||
    replacementAccount.ownership !== "STUDIO_OWNED" ||
    replacementAccount.connectionType === "LEGACY_CONNECT" ||
    replacementAccount.status !== "ACTIVE" ||
    !replacementAccount.acceptsNewPayments ||
    replacementAccount.disabledAt ||
    !paymentProviderAccountHasUsableCredential(replacementAccount, now) ||
    storedProviderAccountTransitionMode(replacementAccount.metadata) !== null ||
    providerAccountRetirementBlocksExecution(replacementAccount.metadata) ||
    !replacementCapabilities.has("SAVED_PAYMENT_METHODS") ||
    !replacementCapabilities.has("OFF_SESSION_PAYMENTS")
  ) {
    throw new ProviderLocationSwitchError(
      "REPLACEMENT_ACCOUNT_UNAVAILABLE",
      "The replacement account must be studio-owned, non-legacy, active, accepting new payments, have one unexpired active credential, and expose saved-method plus off-session capabilities in the selected environment."
    )
  }

  const [routes, plans, otherAgreements] = await Promise.all([
    client.paymentRoute.findMany({
      where: {
        studioId: input.studioId,
        locationId: input.locationId,
        locationScopeKey: paymentLocationScopeKey(input.locationId),
        currency: input.currency,
        environment: input.environment,
        status: "ACTIVE",
        effectiveFrom: { lte: now },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
      },
      select: { id: true, providerAccountId: true, purpose: true },
    }),
    client.clientBookingPlan.findMany({
      where: {
        studioId: input.studioId,
        locationId: input.locationId,
        currency: { equals: input.currency, mode: "insensitive" },
        providerBillingAgreements: {
          some: { providerAccountId: input.sourceProviderAccountId },
        },
      },
      include: LOCATION_SWITCH_INCLUDE,
      orderBy: { id: "asc" },
    }),
    client.providerBillingAgreement.findMany({
      where: {
        studioId: input.studioId,
        providerAccountId: input.sourceProviderAccountId,
        status: { in: [...ACTIVE_AGREEMENT_STATUSES] },
        OR: [
          { vaultSubscriberId: { not: null } },
          { vaultBundleSubscriptionId: { not: null } },
          {
            clientBookingPlan: {
              is: { locationId: { not: input.locationId } },
            },
          },
          { clientBookingPlan: { is: { locationId: null } } },
        ],
      },
      select: {
        id: true,
        vaultSubscriberId: true,
        vaultBundleSubscriptionId: true,
        clientBookingPlan: { select: { locationId: true } },
      },
    }),
  ])

  const authority = classifyPlanAuthorities(
    plans,
    input.sourceProviderAccountId
  )
  if (
    authority.providerManagedAgreements > 0 &&
    !sourceCapabilities.has("PROVIDER_SUBSCRIPTIONS")
  ) {
    throw new ProviderLocationSwitchError(
      "SOURCE_ACCOUNT_UNAVAILABLE",
      `${PROVIDER_MANAGED_LOCATION_SWITCH_BLOCKER_MESSAGE} CURRENT also cannot verify that the source account's subscription lifecycle capability is still available.`
    )
  }
  const agreementIds = authority.currentScheduled.map(
    ({ agreement }) => agreement.id
  )
  const membershipPlanIds = authority.currentScheduled
    .filter(({ plan }) => plan.kind === "MEMBERSHIP")
    .map(({ plan }) => plan.id)

  const [operations, attempts, futureReservations] =
    agreementIds.length > 0
      ? await Promise.all([
          client.paymentOperation.findMany({
            where: { providerBillingAgreementId: { in: agreementIds } },
            select: {
              id: true,
              providerBillingAgreementId: true,
              type: true,
              status: true,
              paymentId: true,
              membershipBillingAttempt: { select: { status: true } },
              payment: {
                select: {
                  creditGrants: { select: { id: true }, take: 1 },
                },
              },
            },
          }),
          client.membershipBillingAttempt.findMany({
            where: { providerBillingAgreementId: { in: agreementIds } },
            orderBy: [
              { billingPeriodStart: "desc" },
              { attemptNumber: "desc" },
            ],
            select: {
              id: true,
              providerBillingAgreementId: true,
              status: true,
              billingPeriodStart: true,
              billingPeriodEnd: true,
              retryDecision: true,
            },
          }),
          membershipPlanIds.length > 0
            ? client.clientCreditLedger.findMany({
                where: {
                  clientBookingPlanId: { in: membershipPlanIds },
                  reason: "membership_future_booking",
                  booking: {
                    status: { not: "CANCELLED" },
                    classSession: { startTime: { gte: now } },
                  },
                },
                select: {
                  id: true,
                  clientBookingPlanId: true,
                  booking: {
                    select: { classSession: { select: { startTime: true } } },
                  },
                },
              })
            : Promise.resolve([]),
        ])
      : [[], [], []]

  const openOperations = operations.filter(
    (operation) =>
      operation.status !== "OUTCOME_UNKNOWN" &&
      RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES.includes(
        operation.status as (typeof RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES)[number]
      )
  )
  const outcomeUnknownOperations = operations.filter(
    (operation) => operation.status === "OUTCOME_UNKNOWN"
  )
  const runningAttempts = attempts.filter((attempt) =>
    new Set(["SCHEDULED", "PROCESSING"]).has(attempt.status)
  )
  const latestIncompleteByAgreement = new Map<
    string,
    (typeof attempts)[number]
  >()
  for (const attempt of attempts) {
    if (
      attempt.providerBillingAgreementId &&
      (attempt.status === "FAILED" || attempt.status === "SKIPPED") &&
      !latestIncompleteByAgreement.has(attempt.providerBillingAgreementId)
    ) {
      latestIncompleteByAgreement.set(
        attempt.providerBillingAgreementId,
        attempt
      )
    }
  }

  const succeededUnsettled = operations.filter((operation) => {
    if (
      operation.type !== "CHARGE_SAVED_METHOD" ||
      operation.status !== "SUCCEEDED"
    ) {
      return false
    }
    const pair = authority.currentScheduled.find(
      ({ agreement }) =>
        agreement.id === operation.providerBillingAgreementId
    )
    if (!pair) return true
    const hasCreditGrant = Boolean(operation.payment?.creditGrants.length)
    return pair.plan.kind === "MEMBERSHIP"
      ? operation.membershipBillingAttempt?.status !== "SUCCEEDED" ||
          !hasCreditGrant
      : !hasCreditGrant
  })

  const reservationTargets: RenewalAuthorityLossReservationTarget[] = []
  for (const { plan, agreement } of authority.currentScheduled) {
    const target = renewalAuthorityLossReservationTarget({
      agreementId: agreement.id,
      billingMode: agreement.billingMode,
      currentPeriodEnd: agreement.currentPeriodEnd,
      hasOpenProviderOperation: operations.some(
        (operation) =>
          operation.providerBillingAgreementId === agreement.id &&
          RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES.includes(
            operation.status as (typeof RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES)[number]
          )
      ),
      hasScheduledOrProcessingAttempt: runningAttempts.some(
        (attempt) =>
          attempt.providerBillingAgreementId === agreement.id
      ),
      plan: {
        id: plan.id,
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: plan.kind,
        status: plan.status,
        nextChargeAt: plan.nextChargeAt,
        currentIntervalEnd: plan.currentIntervalEnd,
        billingInterval: plan.billingInterval,
        billingIntervalCount: plan.billingIntervalCount,
      },
      latestIncompleteAttempt:
        latestIncompleteByAgreement.get(agreement.id) || null,
    })
    if (target) reservationTargets.push(target)
  }
  const dedupedTargets = dedupeRenewalAuthorityLossReservationTargets(
    reservationTargets
  )
  const targetByPlan = new Map(
    dedupedTargets.map((target) => [target.planId, target])
  )
  const safeFutureReservationIds: string[] = []
  const unsafeFutureReservationIds: string[] = []
  for (const reservation of futureReservations) {
    const target = reservation.clientBookingPlanId
      ? targetByPlan.get(reservation.clientBookingPlanId)
      : null
    const startTime = reservation.booking?.classSession.startTime
    if (
      target &&
      startTime &&
      startTime >= target.intervalStart &&
      startTime < target.intervalEnd
    ) {
      safeFutureReservationIds.push(reservation.id)
    } else {
      unsafeFutureReservationIds.push(reservation.id)
    }
  }

  const snapshot: ProviderLocationSwitchSnapshot = {
    sourceProvider: sourceAccount.provider,
    sourceProviderAccountId: sourceAccount.id,
    replacementProvider: replacementAccount.provider,
    replacementProviderAccountId: replacementAccount.id,
    locationId: input.locationId,
    currency: input.currency,
    environment: input.environment,
    sourceActiveRoutes: routes.filter(
      (route) => route.providerAccountId === sourceAccount.id
    ).length,
    replacementOffSessionRoutes: routes.filter(
      (route) =>
        route.providerAccountId === replacementAccount.id &&
        route.purpose === "OFF_SESSION"
    ).length,
    replacementSavedMethodSetupRoutes: routes.filter(
      (route) =>
        route.providerAccountId === replacementAccount.id &&
        route.purpose === "SAVED_METHOD_SETUP"
    ).length,
    currentScheduledAgreements: authority.currentScheduled.length,
    providerManagedAgreements: authority.providerManagedAgreements,
    membershipPlans: authority.currentScheduled.filter(
      ({ plan }) => plan.kind === "MEMBERSHIP"
    ).length,
    packPlans: authority.currentScheduled.filter(
      ({ plan }) => plan.kind === "PACK"
    ).length,
    clientsRequiringNewAuthority: new Set(
      authority.currentScheduled.map(({ plan }) => plan.clientId)
    ).size,
    openOperations: openOperations.length,
    outcomeUnknownOperations: outcomeUnknownOperations.length,
    scheduledOrProcessingAttempts: runningAttempts.length,
    succeededUnsettledRenewals: succeededUnsettled.length,
    ambiguousBillingAuthorities: authority.ambiguousBillingAuthorities,
    unsafeFutureMembershipReservations: unsafeFutureReservationIds.length,
    releasableFutureMembershipReservations: safeFutureReservationIds.length,
    unaffectedOtherLocationAgreements: otherAgreements.filter(
      (agreement) =>
        !agreement.vaultSubscriberId &&
        !agreement.vaultBundleSubscriptionId
    ).length,
    unaffectedVaultAgreements: otherAgreements.filter(
      (agreement) =>
        agreement.vaultSubscriberId || agreement.vaultBundleSubscriptionId
    ).length,
  }

  return {
    input,
    location,
    sourceAccount,
    replacementAccount,
    routes,
    plans,
    ...authority,
    operations,
    attempts,
    reservationTargets: dedupedTargets,
    snapshot,
    plan: buildProviderLocationSwitchPlan({ snapshot }),
  }
}

export async function previewProviderLocationSwitch(
  input: LocationSwitchInput
) {
  const state = await readLocationSwitchState(db, input, new Date())
  return { ...state.plan, locationName: state.location.name }
}

export async function executeProviderLocationSwitch(
  rawInput: LocationSwitchInput & {
    userId: string
    confirmation: string
  }
) {
  const input = normalizedInput(rawInput)
  try {
    assertProviderLocationSwitchConfirmation({
      locationId: input.locationId,
      replacementProviderAccountId: input.replacementProviderAccountId,
      confirmation: rawInput.confirmation,
    })
  } catch (error) {
    throw new ProviderLocationSwitchError(
      "INVALID_INPUT",
      error instanceof Error ? error.message : "Confirmation is invalid."
    )
  }
  const now = new Date()
  const transactionResult = await db.$transaction(
    async (tx) => {
      for (const purpose of ["OFF_SESSION", "SAVED_METHOD_SETUP"] as const) {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${routeScopeLockKey(
            input,
            purpose
          )}, 0))::text AS "lock"`
        )
      }

      // Read the candidate set before row locking so every method-authority
      // advisory lock can be taken in a stable order. The serializable final
      // read below rejects any concurrent insertion that would be missed.
      const preliminaryPlans = await tx.clientBookingPlan.findMany({
        where: {
          studioId: input.studioId,
          locationId: input.locationId,
          currency: { equals: input.currency, mode: "insensitive" },
          providerBillingAgreements: {
            some: { providerAccountId: input.sourceProviderAccountId },
          },
        },
        include: LOCATION_SWITCH_INCLUDE,
        orderBy: { id: "asc" },
      })
      const preliminary = classifyPlanAuthorities(
        preliminaryPlans,
        input.sourceProviderAccountId
      )
      const authorityLockKeys = [
        ...new Set(
          preliminary.currentScheduled
            .map(({ agreement }) => {
              const method = agreement.providerPaymentMethod
              return method?.externalPaymentMethodId
                ? providerPaymentMethodAuthorityLockKey({
                    providerAccountId: agreement.providerAccountId,
                    externalPaymentMethodId:
                      method.externalPaymentMethodId,
                  })
                : null
            })
            .filter((key): key is string => Boolean(key))
        ),
      ].sort()
      for (const key of authorityLockKeys) {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS "lock"`
        )
      }
      const planIds = [
        ...new Set(
          preliminary.currentScheduled.map(({ plan }) => plan.id)
        ),
      ].sort()
      for (const planId of planIds) {
        const recoveryLockKey = `plan-payment-recovery:${planId}`
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${recoveryLockKey}, 0))::text AS "lock"`
        )
      }
      for (const accountId of [
        input.sourceProviderAccountId,
        input.replacementProviderAccountId,
      ].sort()) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${accountId} AND "studioId" = ${input.studioId} FOR UPDATE`
        )
      }
      for (const planId of planIds) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${planId} AND "studioId" = ${input.studioId} FOR UPDATE`
        )
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${planId} AND "studioId" = ${input.studioId} ORDER BY id FOR UPDATE`
        )
      }

      const state = await readLocationSwitchState(tx, input, now)
      if (!state.plan.canExecute) {
        const providerManagedSchedulesBlockSwitch = state.plan.blockers.includes(
          "PROVIDER_MANAGED_SUBSCRIPTIONS_BLOCK_LOCATION_SWITCH_UNTIL_EXTERNAL_AUDIT_MIGRATION_OR_CANCELLATION"
        )
        throw new ProviderLocationSwitchError(
          "LOCATION_SWITCH_BLOCKED",
          providerManagedSchedulesBlockSwitch
            ? PROVIDER_MANAGED_LOCATION_SWITCH_BLOCKER_MESSAGE
            : "This location cannot be switched safely until the listed blockers are resolved.",
          state.plan.blockers
        )
      }
      const exactPlanIds = state.currentScheduled
        .map(({ plan }) => plan.id)
        .sort()
      if (
        exactPlanIds.length !== planIds.length ||
        exactPlanIds.some((planId, index) => planId !== planIds[index])
      ) {
        throw new ProviderLocationSwitchError(
          "LOCATION_SWITCH_BLOCKED",
          "Billing authority changed while the location switch was being prepared. Preview it again.",
          ["AMBIGUOUS_BILLING_AUTHORITY_REQUIRES_REVIEW"]
        )
      }

      const transition = {
        version: 1,
        mode: "LOCATION_PLANNED_SWITCH",
        transitionReason:
          "LOCATION_PROVIDER_SWITCH_NEW_PAYMENT_DETAILS_REQUIRED",
        locationId: input.locationId,
        currency: input.currency,
        sourceProviderAccountId: input.sourceProviderAccountId,
        replacementProviderAccountId:
          input.replacementProviderAccountId,
        requestedByUserId: rawInput.userId,
        requestedAt: now.toISOString(),
      } satisfies Prisma.InputJsonObject

      for (const { agreement } of state.currentScheduled) {
        await tx.providerBillingAgreement.update({
          where: { id: agreement.id },
          data: {
            status: "PAUSED",
            metadata: mergeLocationTransitionMetadata(
              agreement.metadata,
              transition
            ),
          },
        })
      }
      if (exactPlanIds.length > 0) {
        const updated = await tx.clientBookingPlan.updateMany({
          where: {
            id: { in: exactPlanIds },
            studioId: input.studioId,
            locationId: input.locationId,
            currency: { equals: input.currency, mode: "insensitive" },
            status: { notIn: ["ending", "cancelled"] },
          },
          data: {
            status: "payment_method_required",
            autoRenew: false,
            nextChargeAt: null,
            billingFailureMessage:
              "Automatic renewal is paused for this location. Enter new payment details for the replacement processor account before renewal can resume.",
          },
        })
        if (updated.count !== exactPlanIds.length) {
          throw new ProviderLocationSwitchError(
            "LOCATION_SWITCH_BLOCKED",
            "A billing plan changed while the location switch was being applied. No partial switch was kept.",
            ["AMBIGUOUS_BILLING_AUTHORITY_REQUIRES_REVIEW"]
          )
        }
      }

      const releasedBookingIds: string[] = []
      for (const target of state.reservationTargets) {
        const released =
          await releaseUnpaidFutureMembershipReservationBookings({
            studioId: target.studioId,
            clientId: target.clientId,
            planId: target.planId,
            intervalStart: target.intervalStart,
            intervalEnd: target.intervalEnd,
            reason:
              "Automatic renewal moved to a replacement processor account and new payment authorisation is required.",
            source: "provider_location_switch",
            tx,
          })
        releasedBookingIds.push(...released)
      }

      return {
        result: {
          ...state.plan,
          completedAt: now,
          pausedAgreements: state.currentScheduled.length,
          pausedPlans: exactPlanIds.length,
          releasedFutureBookings: releasedBookingIds.length,
          sourceAccountDisabled: false as const,
          providerManagedAgreementsChanged: 0 as const,
        },
        releasedBookingIds,
      }
    },
    {
      maxWait: 10_000,
      timeout: 30_000,
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    }
  )
  scheduleCancelledReservationJobs(transactionResult.releasedBookingIds)
  return transactionResult.result
}
