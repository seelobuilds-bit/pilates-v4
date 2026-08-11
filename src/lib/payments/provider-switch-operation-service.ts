import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import {
  releaseUnpaidFutureMembershipReservationBookings,
  scheduleCancelledReservationJobs,
} from "@/lib/client-booking-plans"
import {
  assertProviderAccountTransitionConfirmation,
  buildProviderAccountTransitionPlan,
  providerAccountTransitionExecutionKind,
  storedProviderAccountTransitionMode,
  type ProviderAccountTransitionMode,
  type ProviderAccountTransitionSnapshot,
} from "./provider-switch-operation"
import {
  dedupeRenewalAuthorityLossReservationTargets,
  renewalAuthorityLossReservationTarget,
  RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES,
  type RenewalAuthorityLossReservationTarget,
} from "./provider-renewal-authority-loss"
import {
  providerAccountRequiresLocationScopedSwitch,
  providerAccountScopeKeys,
} from "./provider-location-switch"

export class ProviderAccountTransitionError extends Error {
  constructor(
    readonly code:
      | "INVALID_INPUT"
      | "ACCOUNT_NOT_FOUND"
      | "ACCOUNT_ALREADY_TRANSITIONED"
      | "LOCATION_SCOPED_SWITCH_REQUIRED"
      | "UNSUPPORTED_VAULT_BUNDLE_SWITCH",
    message: string
  ) {
    super(message)
    this.name = "ProviderAccountTransitionError"
  }
}

function mergeMetadata(
  value: Prisma.JsonValue | null,
  transition: Prisma.InputJsonValue
): Prisma.InputJsonObject {
  const previous =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Prisma.JsonObject)
      : {}
  return { ...previous, providerTransition: transition }
}

async function snapshotForAccount(
  client: typeof db | Prisma.TransactionClient,
  studioId: string,
  accountId: string
) {
  const account = await client.paymentProviderAccount.findFirst({
    where: { id: accountId, studioId },
    select: { id: true, provider: true, status: true, acceptsNewPayments: true, metadata: true },
  })
  if (!account) {
    throw new ProviderAccountTransitionError("ACCOUNT_NOT_FOUND", "Provider account was not found")
  }
  const [
    activeRoutes,
    inFlightOperations,
    outcomeUnknownOperations,
    currentScheduledAgreements,
    providerManagedAgreements,
    activeSavedMethods,
    activeMandates,
    affectedMemberships,
    affectedVaultSubscriptions,
    activeRouteScopes,
    agreementScopes,
  ] = await Promise.all([
    client.paymentRoute.count({ where: { providerAccountId: account.id, status: "ACTIVE" } }),
    client.paymentOperation.count({
      where: {
        providerAccountId: account.id,
        status: { in: ["RESERVED", "IN_PROGRESS", "REQUIRES_ACTION", "RETRYABLE_FAILED"] },
      },
    }),
    client.paymentOperation.count({
      where: { providerAccountId: account.id, status: "OUTCOME_UNKNOWN" },
    }),
    client.providerBillingAgreement.count({
      where: {
        providerAccountId: account.id,
        billingMode: "CURRENT_SCHEDULED",
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
    }),
    client.providerBillingAgreement.count({
      where: {
        providerAccountId: account.id,
        billingMode: "PROVIDER_MANAGED",
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
    }),
    client.providerPaymentMethod.count({
      where: { providerAccountId: account.id, status: "ACTIVE", reusable: true },
    }),
    client.storedPaymentMandate.count({
      where: { providerAccountId: account.id, status: "ACTIVE" },
    }),
    client.providerBillingAgreement.count({
      where: {
        providerAccountId: account.id,
        clientBookingPlanId: { not: null },
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
    }),
    client.providerBillingAgreement.count({
      where: {
        providerAccountId: account.id,
        OR: [
          { vaultSubscriberId: { not: null } },
          { vaultBundleSubscriptionId: { not: null } },
        ],
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
    }),
    client.paymentRoute.findMany({
      where: { providerAccountId: account.id, status: "ACTIVE" },
      select: { locationId: true },
    }),
    client.providerBillingAgreement.findMany({
      where: {
        providerAccountId: account.id,
        status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
      },
      select: {
        billingMode: true,
        vaultSubscriberId: true,
        vaultBundleSubscriptionId: true,
        clientBookingPlan: { select: { locationId: true } },
      },
    }),
  ])
  const snapshot: ProviderAccountTransitionSnapshot = {
    provider: account.provider,
    providerAccountId: account.id,
    activeRoutes,
    inFlightOperations,
    outcomeUnknownOperations,
    currentScheduledAgreements,
    providerManagedAgreements,
    activeSavedMethods,
    activeMandates,
    affectedMemberships,
    affectedVaultSubscriptions,
  }
  const routeLocationIds = activeRouteScopes.map((route) => route.locationId)
  const agreementLocationIds = agreementScopes
    .map((agreement) => agreement.clientBookingPlan?.locationId)
    .filter((locationId): locationId is string | null => locationId !== undefined)
  const hasVaultAgreements = agreementScopes.some(
    (agreement) =>
      agreement.vaultSubscriberId || agreement.vaultBundleSubscriptionId
  )
  const currentScheduledVaultBundleAgreements = agreementScopes.filter(
    (agreement) =>
      agreement.billingMode === "CURRENT_SCHEDULED" &&
      Boolean(agreement.vaultBundleSubscriptionId)
  ).length
  return {
    account,
    snapshot,
    accountScopeKeys: providerAccountScopeKeys({
      routeLocationIds,
      agreementLocationIds,
      hasVaultAgreements,
    }),
    requiresLocationScopedSwitch: providerAccountRequiresLocationScopedSwitch({
      routeLocationIds,
      agreementLocationIds,
      hasVaultAgreements,
    }),
    currentScheduledVaultBundleAgreements,
  }
}

export async function previewProviderAccountTransition(input: {
  studioId: string
  accountId: string
  mode: ProviderAccountTransitionMode
}) {
  const {
    snapshot,
    accountScopeKeys,
    requiresLocationScopedSwitch,
    currentScheduledVaultBundleAgreements,
  } =
    await snapshotForAccount(db, input.studioId, input.accountId)
  const plan = buildProviderAccountTransitionPlan({ mode: input.mode, snapshot })
  const bundleSwitchBlocked =
    input.mode === "PLANNED_SWITCH" &&
    currentScheduledVaultBundleAgreements > 0
  return {
    ...plan,
    accountScopeKeys,
    locationScopedSwitchRequired:
      input.mode === "PLANNED_SWITCH" && requiresLocationScopedSwitch,
    canExecute:
      input.mode !== "PLANNED_SWITCH" ||
      (!requiresLocationScopedSwitch && !bundleSwitchBlocked),
    blockingReasons: bundleSwitchBlocked
      ? ["VAULT_BUNDLE_MANUAL_MIGRATION_REQUIRED"]
      : [],
    warnings:
      input.mode === "PLANNED_SWITCH"
        ? [
            ...plan.warnings,
            ...(requiresLocationScopedSwitch
              ? ["SHARED_ACCOUNT_REQUIRES_LOCATION_SCOPED_SWITCH"]
              : []),
            ...(bundleSwitchBlocked
              ? ["VAULT_BUNDLE_MANUAL_MIGRATION_REQUIRED"]
              : []),
          ]
        : plan.warnings,
  }
}

export async function executeProviderAccountTransition(input: {
  studioId: string
  userId: string
  accountId: string
  mode: ProviderAccountTransitionMode
  confirmation: string
}) {
  try {
    assertProviderAccountTransitionConfirmation(input)
  } catch (error) {
    throw new ProviderAccountTransitionError(
      "INVALID_INPUT",
      error instanceof Error ? error.message : "Transition confirmation is invalid"
    )
  }
  const now = new Date()
  const transactionResult = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.accountId} AND "studioId" = ${input.studioId} FOR UPDATE`
    )
    const {
      account,
      snapshot,
      requiresLocationScopedSwitch,
      currentScheduledVaultBundleAgreements,
    } =
      await snapshotForAccount(tx, input.studioId, input.accountId)
    if (
      input.mode === "PLANNED_SWITCH" &&
      currentScheduledVaultBundleAgreements > 0
    ) {
      throw new ProviderAccountTransitionError(
        "UNSUPPORTED_VAULT_BUNDLE_SWITCH",
        "This account has a provider-neutral Vault bundle subscription that cannot be moved safely yet. Reconcile or end that bundle at an explicit billing boundary before switching the account."
      )
    }
    if (input.mode === "PLANNED_SWITCH" && requiresLocationScopedSwitch) {
      throw new ProviderAccountTransitionError(
        "LOCATION_SCOPED_SWITCH_REQUIRED",
        "This account is shared by more than one location or non-location billing scope. Use the location switch workflow so other locations and subscriptions remain unchanged."
      )
    }
    const executionKind = providerAccountTransitionExecutionKind({
      accountStatus: account.status,
      existingMode: storedProviderAccountTransitionMode(account.metadata),
      requestedMode: input.mode,
    })
    if (executionKind === "REFUSE_ACCOUNT_LOST_DOWNGRADE") {
      throw new ProviderAccountTransitionError(
        "ACCOUNT_ALREADY_TRANSITIONED",
        "A lost provider account cannot be downgraded to a planned switch"
      )
    }
    const plan = buildProviderAccountTransitionPlan({ mode: input.mode, snapshot })
    await tx.paymentRoute.updateMany({
      where: { providerAccountId: account.id, status: "ACTIVE" },
      data: {
        status: "RETIRED",
        effectiveUntil: now,
        retiredAt: now,
        retiredByUserId: input.userId,
      },
    })
    await tx.paymentProviderAccount.update({
      where: { id: account.id },
      data: {
        acceptsNewPayments: false,
        status: "DISABLED",
        disabledAt: now,
        metadata: mergeMetadata(account.metadata, {
          mode: input.mode,
          requestedByUserId: input.userId,
          requestedAt: now.toISOString(),
          completedAt: now.toISOString(),
          snapshot: plan.snapshot,
          executionKind,
        }),
      },
    })

    const scheduledAgreements = await tx.providerBillingAgreement.findMany({
      where: {
        providerAccountId: account.id,
        billingMode: "CURRENT_SCHEDULED",
        status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
      },
      select: {
        id: true,
        billingMode: true,
        currentPeriodEnd: true,
        clientBookingPlanId: true,
        vaultSubscriberId: true,
        vaultBundleSubscriptionId: true,
        metadata: true,
        clientBookingPlan: {
          select: {
            id: true,
            studioId: true,
            clientId: true,
            kind: true,
            status: true,
            nextChargeAt: true,
            currentIntervalEnd: true,
            billingInterval: true,
            billingIntervalCount: true,
          },
        },
      },
    })
    const planIds = scheduledAgreements
      .map((agreement) => agreement.clientBookingPlanId)
      .filter((id): id is string => Boolean(id))
    if (scheduledAgreements.length > 0) {
      for (const agreement of scheduledAgreements) {
        await tx.providerBillingAgreement.update({
          where: { id: agreement.id },
          data: {
            status: input.mode === "ACCOUNT_LOST" ? "BROKEN" : "PAUSED",
            metadata: mergeMetadata(agreement.metadata, {
              transitionReason:
                input.mode === "ACCOUNT_LOST"
                  ? "PROVIDER_ACCOUNT_LOST"
                  : "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH",
              transitionAt: now.toISOString(),
              ...(agreement.vaultBundleSubscriptionId
                ? {
                    bundleRecoveryDisposition:
                      input.mode === "ACCOUNT_LOST"
                        ? "MANUAL_REVIEW_REQUIRED_ACCOUNT_LOST"
                        : "PLANNED_SWITCH_BLOCKED",
                    bundleRecoverySupported: false,
                    ownerActionRequired: true,
                  }
                : {}),
            }),
          },
        })
      }
    }
    if (planIds.length > 0) {
      await tx.clientBookingPlan.updateMany({
        where: {
          id: { in: planIds },
          studioId: input.studioId,
          status: { notIn: ["cancelled", "ending"] },
        },
        data: {
          status: "payment_method_required",
          autoRenew: false,
          nextChargeAt: null,
          billingFailureMessage:
            "Automatic renewal is paused. The customer must enter payment details for the replacement provider account.",
        },
      })
    }
    const scheduledVaultSubscriberIds = scheduledAgreements
      .map((agreement) => agreement.vaultSubscriberId)
      .filter((id): id is string => Boolean(id))
    if (scheduledVaultSubscriberIds.length > 0) {
      await tx.vaultSubscriber.updateMany({
        where: { id: { in: scheduledVaultSubscriberIds } },
        data: { status: "payment_method_required" },
      })
    }
    const scheduledVaultBundleIds = scheduledAgreements
      .map((agreement) => agreement.vaultBundleSubscriptionId)
      .filter((id): id is string => Boolean(id))
    if (scheduledVaultBundleIds.length > 0) {
      await tx.vaultBundleSubscription.updateMany({
        where: { id: { in: scheduledVaultBundleIds } },
        data: { status: "manual_review" },
      })
    }

    const scheduledAgreementIds = scheduledAgreements.map(
      (agreement) => agreement.id
    )
    const [openOperations, openAttempts, latestIncompleteAttempts] =
      scheduledAgreementIds.length > 0
        ? await Promise.all([
            tx.paymentOperation.findMany({
              where: {
                providerBillingAgreementId: { in: scheduledAgreementIds },
                status: {
                  in: [...RENEWAL_AUTHORITY_LOSS_OPEN_OPERATION_STATUSES],
                },
              },
              select: { providerBillingAgreementId: true },
            }),
            tx.membershipBillingAttempt.findMany({
              where: {
                providerBillingAgreementId: { in: scheduledAgreementIds },
                status: { in: ["SCHEDULED", "PROCESSING"] },
              },
              select: { providerBillingAgreementId: true },
            }),
            tx.membershipBillingAttempt.findMany({
              where: {
                providerBillingAgreementId: { in: scheduledAgreementIds },
                status: { in: ["FAILED", "SKIPPED"] },
              },
              orderBy: [
                { billingPeriodStart: "desc" },
                { attemptNumber: "desc" },
              ],
              select: {
                providerBillingAgreementId: true,
                status: true,
                billingPeriodStart: true,
                billingPeriodEnd: true,
                retryDecision: true,
              },
            }),
          ])
        : [[], [], []]
    const agreementIdsWithOpenOperations = new Set(
      openOperations
        .map((operation) => operation.providerBillingAgreementId)
        .filter((id): id is string => Boolean(id))
    )
    const agreementIdsWithOpenAttempts = new Set(
      openAttempts
        .map((attempt) => attempt.providerBillingAgreementId)
        .filter((id): id is string => Boolean(id))
    )
    const latestIncompleteAttemptByAgreement = new Map<
      string,
      (typeof latestIncompleteAttempts)[number]
    >()
    for (const attempt of latestIncompleteAttempts) {
      if (
        attempt.providerBillingAgreementId &&
        !latestIncompleteAttemptByAgreement.has(
          attempt.providerBillingAgreementId
        )
      ) {
        latestIncompleteAttemptByAgreement.set(
          attempt.providerBillingAgreementId,
          attempt
        )
      }
    }
    const candidateTargets: RenewalAuthorityLossReservationTarget[] = []
    const blockedPlanIds = new Set<string>()
    for (const agreement of scheduledAgreements) {
      if (!agreement.clientBookingPlan) continue
      const target = renewalAuthorityLossReservationTarget({
        agreementId: agreement.id,
        billingMode: agreement.billingMode,
        currentPeriodEnd: agreement.currentPeriodEnd,
        hasOpenProviderOperation: agreementIdsWithOpenOperations.has(
          agreement.id
        ),
        hasScheduledOrProcessingAttempt: agreementIdsWithOpenAttempts.has(
          agreement.id
        ),
        plan: agreement.clientBookingPlan,
        latestIncompleteAttempt:
          latestIncompleteAttemptByAgreement.get(agreement.id) || null,
      })
      if (target) candidateTargets.push(target)
      else if (agreement.clientBookingPlan.kind === "MEMBERSHIP") {
        blockedPlanIds.add(agreement.clientBookingPlan.id)
      }
    }
    const releaseTargets =
      dedupeRenewalAuthorityLossReservationTargets(candidateTargets).filter(
        (target) => !blockedPlanIds.has(target.planId)
      )
    const cancelledFutureBookingIds: string[] = []
    for (const target of releaseTargets) {
      const released =
        await releaseUnpaidFutureMembershipReservationBookings({
          studioId: target.studioId,
          clientId: target.clientId,
          planId: target.planId,
          intervalStart: target.intervalStart,
          intervalEnd: target.intervalEnd,
          reason:
            input.mode === "ACCOUNT_LOST"
              ? "The studio lost access to the payment provider account required for this renewal."
              : "The studio stopped this payment provider account before the membership renewal completed.",
          source: "provider_account_transition",
          tx,
        })
      cancelledFutureBookingIds.push(...released)
    }

    if (input.mode === "ACCOUNT_LOST") {
      // Provider-managed subscriptions may still exist remotely. Marking them
      // broken locally prevents access or rebilling decisions from pretending
      // they were moved or canceled; the report requires reconciliation.
      const providerManaged = await tx.providerBillingAgreement.findMany({
        where: {
          providerAccountId: account.id,
          billingMode: "PROVIDER_MANAGED",
          status: { in: ["PENDING", "ACTIVE", "PAUSED"] },
        },
        select: {
          id: true,
          metadata: true,
          clientBookingPlanId: true,
          vaultSubscriberId: true,
          vaultBundleSubscriptionId: true,
        },
      })
      for (const agreement of providerManaged) {
        await tx.providerBillingAgreement.update({
          where: { id: agreement.id },
          data: {
            status: "BROKEN",
            metadata: mergeMetadata(agreement.metadata, {
              transitionReason: "PROVIDER_ACCOUNT_LOST_EXTERNAL_STATUS_UNKNOWN",
              transitionAt: now.toISOString(),
              ...(agreement.vaultBundleSubscriptionId
                ? {
                    bundleRecoveryDisposition:
                      "MANUAL_REVIEW_REQUIRED_EXTERNAL_STATUS_UNKNOWN",
                    bundleRecoverySupported: false,
                    ownerActionRequired: true,
                  }
                : {}),
            }),
          },
        })
      }
      const brokenPlanIds = providerManaged
        .map((agreement) => agreement.clientBookingPlanId)
        .filter((id): id is string => Boolean(id))
      if (brokenPlanIds.length > 0) {
        await tx.clientBookingPlan.updateMany({
          where: {
            id: { in: brokenPlanIds },
            studioId: input.studioId,
            status: { notIn: ["cancelled", "ending"] },
          },
          data: {
            status: "broken",
            nextChargeAt: null,
            billingFailureMessage:
              "The studio lost access to the provider-managed subscription account. Its remote billing state must be reconciled.",
          },
        })
      }
      const brokenVaultSubscriberIds = providerManaged
        .map((agreement) => agreement.vaultSubscriberId)
        .filter((id): id is string => Boolean(id))
      if (brokenVaultSubscriberIds.length > 0) {
        await tx.vaultSubscriber.updateMany({
          where: { id: { in: brokenVaultSubscriberIds } },
          data: { status: "broken" },
        })
      }
      const brokenVaultBundleIds = providerManaged
        .map((agreement) => agreement.vaultBundleSubscriptionId)
        .filter((id): id is string => Boolean(id))
      if (brokenVaultBundleIds.length > 0) {
        await tx.vaultBundleSubscription.updateMany({
          where: { id: { in: brokenVaultBundleIds } },
          data: { status: "manual_review" },
        })
      }
      await tx.storedPaymentMandate.updateMany({
        where: { providerAccountId: account.id, status: "ACTIVE" },
        data: { status: "REVOKED", revokedAt: now },
      })
      await tx.providerPaymentMethod.updateMany({
        where: { providerAccountId: account.id, status: "ACTIVE" },
        data: { status: "INACTIVE" },
      })
    }
    return {
      result: {
        ...plan,
        completedAt: now,
        accountStatus: "DISABLED" as const,
        transitionExecution: executionKind,
        releasedFutureBookings: cancelledFutureBookingIds.length,
      },
      cancelledFutureBookingIds,
    }
  })
  scheduleCancelledReservationJobs(
    transactionResult.cancelledFutureBookingIds
  )
  return transactionResult.result
}
