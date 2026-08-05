import { createHash } from "node:crypto"
import {
  Prisma,
  type PaymentOperationStatus,
  type ProviderBillingAgreementStatus,
} from "@prisma/client"
import { db } from "@/lib/db"
import { lockVaultProviderTransition } from "@/lib/vault-subscription-safety"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import { providerSubscriptionOperationConfirmed } from "./provider-lifecycle-webhooks"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import type { ProviderSubscriptionResult } from "./provider-types"

export type ProviderVaultSubscriptionTransitionAction = "CANCEL" | "RESUME"

export class ProviderVaultSubscriptionTransitionError extends Error {
  constructor(
    readonly code:
      | "VAULT_PROVIDER_SUBSCRIPTION_NOT_FOUND"
      | "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT"
      | "VAULT_PROVIDER_SUBSCRIPTION_PERIOD_ENDED"
      | "VAULT_PROVIDER_ACCOUNT_LOST"
      | "VAULT_PROVIDER_CREDENTIAL_UNAVAILABLE"
      | "VAULT_PROVIDER_MANDATE_UNUSABLE"
      | "VAULT_PROVIDER_ACTION_UNSUPPORTED"
      | "VAULT_PROVIDER_ACTION_NOT_CONFIRMED"
      | "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
    message: string
  ) {
    super(message)
    this.name = "ProviderVaultSubscriptionTransitionError"
  }
}

export type ProviderVaultSubscriptionTransitionResult = Readonly<{
  action: ProviderVaultSubscriptionTransitionAction
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  alreadyApplied: boolean
  accessUntil: Date
}>

type CurrentScheduledDecisionInput = Readonly<{
  action: ProviderVaultSubscriptionTransitionAction
  agreementStatus: ProviderBillingAgreementStatus
  cancelAtPeriodEnd: boolean
  subscriberStatus: string
  periodEnded: boolean
  mandateUsable: boolean
}>

export function currentScheduledVaultTransitionDecision(
  input: CurrentScheduledDecisionInput
) {
  if (input.periodEnded && input.action === "RESUME") {
    return { kind: "PERIOD_ENDED" as const }
  }
  if (input.action === "CANCEL") {
    if (
      input.cancelAtPeriodEnd &&
      input.subscriberStatus === "cancelled"
    ) {
      return { kind: "ALREADY_APPLIED" as const }
    }
    // A CURRENT_SCHEDULED agreement has no remote subscription to cancel.
    // Cancellation must therefore remain available when a planned switch has
    // paused the agreement or the original merchant account has been lost.
    return input.agreementStatus === "ACTIVE" ||
      input.agreementStatus === "PAUSED" ||
      input.agreementStatus === "BROKEN"
      ? { kind: "APPLY" as const }
      : { kind: "STATE_CONFLICT" as const }
  }
  if (!input.mandateUsable) return { kind: "MANDATE_UNUSABLE" as const }
  if (
    input.agreementStatus === "ACTIVE" &&
    !input.cancelAtPeriodEnd &&
    input.subscriberStatus === "active"
  ) {
    return { kind: "ALREADY_APPLIED" as const }
  }
  return input.agreementStatus === "PAUSED" && input.cancelAtPeriodEnd
    ? { kind: "APPLY" as const }
    : { kind: "STATE_CONFLICT" as const }
}

export function providerManagedVaultResultConfirmed(
  action: ProviderVaultSubscriptionTransitionAction,
  result: ProviderSubscriptionResult
) {
  return providerSubscriptionOperationConfirmed(action, result)
}

export function assertProviderManagedVaultPinnedIdentity(input: {
  agreementProviderAccountId: string
  operationProviderAccountId: string
  credentialProviderAccountId: string
}) {
  if (
    input.agreementProviderAccountId !== input.operationProviderAccountId ||
    input.agreementProviderAccountId !== input.credentialProviderAccountId
  ) {
    throw new ProviderVaultSubscriptionTransitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Vault subscription action is not pinned to its original provider account"
    )
  }
}

function providerTransitionMode(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const transition = (value as Prisma.JsonObject).providerTransition
  if (!transition || typeof transition !== "object" || Array.isArray(transition)) {
    return null
  }
  const mode = (transition as Prisma.JsonObject).mode
  return mode === "ACCOUNT_LOST" || mode === "PLANNED_SWITCH" ? mode : null
}

function transitionError(
  code: ProviderVaultSubscriptionTransitionError["code"],
  message: string
): never {
  throw new ProviderVaultSubscriptionTransitionError(code, message)
}

async function lockAgreementRows(
  tx: Prisma.TransactionClient,
  vaultSubscriberId: string
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "vaultSubscriberId" = ${vaultSubscriberId} FOR UPDATE`
  )
}

async function loadLockedVaultAgreement(
  tx: Prisma.TransactionClient,
  input: {
    studioId: string
    clientId: string
    vaultSubscriberId: string
    expectedAgreementId: string
  }
) {
  await lockVaultProviderTransition(tx, input.vaultSubscriberId)
  await lockAgreementRows(tx, input.vaultSubscriberId)
  const subscriber = await tx.vaultSubscriber.findFirst({
    where: {
      id: input.vaultSubscriberId,
      clientId: input.clientId,
      plan: { studioId: input.studioId },
    },
    include: {
      plan: { select: { studioId: true } },
    },
  })
  if (!subscriber) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_NOT_FOUND",
      "Vault subscription was not found"
    )
  }
  const agreements = await tx.providerBillingAgreement.findMany({
    where: {
      vaultSubscriberId: subscriber.id,
      studioId: input.studioId,
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    include: {
      providerAccount: {
        include: {
          capabilities: {
            select: { capability: true, status: true },
          },
        },
      },
    },
  })
  const authority = resolveSingleProviderBillingAuthority(agreements)
  if (
    authority.kind !== "EXACT" ||
    authority.authority.id !== input.expectedAgreementId
  ) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Vault billing authority is missing, ambiguous, or changed before the subscription action"
    )
  }
  const agreement = authority.authority
  if (
    agreement.clientBookingPlanId ||
    agreement.vaultBundleSubscriptionId ||
    agreement.vaultSubscriberId !== subscriber.id ||
    agreement.providerAccount.studioId !== input.studioId ||
    subscriber.stripeProcessor !== "PROVIDER_NEUTRAL" ||
    subscriber.stripeConnectedAccountId !== agreement.providerAccountId
  ) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Vault subscriber does not match its provider billing agreement"
    )
  }
  return { subscriber, agreement }
}

function currentAgreementShape(input: Awaited<ReturnType<typeof loadLockedVaultAgreement>>) {
  if (
    input.agreement.billingMode !== "CURRENT_SCHEDULED" ||
    input.agreement.externalSubscriptionId
  ) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Vault subscription is not a platform-scheduled billing agreement"
    )
  }
}

async function currentScheduledMandateUsable(
  tx: Prisma.TransactionClient,
  input: Awaited<ReturnType<typeof loadLockedVaultAgreement>>,
  now: Date
) {
  const account = input.agreement.providerAccount
  if (
    account.status !== "ACTIVE" ||
    !account.acceptsNewPayments ||
    account.ownership !== "STUDIO_OWNED" ||
    providerTransitionMode(account.metadata) === "ACCOUNT_LOST" ||
    !account.capabilities.some(
      (capability) =>
        capability.capability === "OFF_SESSION_PAYMENTS" &&
        capability.status === "AVAILABLE"
    )
  ) {
    return false
  }
  const credential = await tx.paymentProviderCredentialVersion.findFirst({
    where: {
      providerAccountId: account.id,
      status: "ACTIVE",
      validFrom: { lte: now },
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true },
  })
  if (
    !credential ||
    !input.agreement.storedPaymentMandateId ||
    !input.agreement.providerPaymentMethodId
  ) {
    return false
  }
  const mandate = await tx.storedPaymentMandate.findFirst({
    where: {
      id: input.agreement.storedPaymentMandateId,
      studioId: input.agreement.studioId,
      clientId: input.subscriber.clientId as string,
      providerAccountId: input.agreement.providerAccountId,
      providerCustomerId: input.agreement.providerCustomerId,
      providerPaymentMethodId: input.agreement.providerPaymentMethodId,
      usage: "RECURRING",
      status: "ACTIVE",
      consentedAt: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    include: {
      providerCustomer: true,
      providerPaymentMethod: true,
      initialPayment: {
        include: {
          refunds: {
            where: { status: { notIn: ["FAILED", "CANCELED"] } },
            select: { id: true },
          },
        },
      },
      setupPaymentOperation: {
        select: {
          id: true,
          type: true,
          status: true,
          studioId: true,
          providerAccountId: true,
          providerResourceId: true,
          requestMetadata: true,
          responseMetadata: true,
          credentialVersion: {
            select: { providerAccountId: true },
          },
        },
      },
    },
  })
  if (!mandate) return false
  const hasInitialPaymentProof = Boolean(mandate.initialPaymentId)
  const hasSetupProof = Boolean(mandate.setupPaymentOperationId)
  if (hasInitialPaymentProof === hasSetupProof) return false
  if (
    mandate.providerCustomer.status !== "ACTIVE" ||
    mandate.providerCustomer.studioId !== input.agreement.studioId ||
    mandate.providerCustomer.clientId !== input.subscriber.clientId ||
    mandate.providerPaymentMethod.status !== "ACTIVE" ||
    !mandate.providerPaymentMethod.reusable ||
    mandate.providerPaymentMethod.studioId !== input.agreement.studioId ||
    mandate.providerPaymentMethod.clientId !== input.subscriber.clientId ||
    mandate.providerPaymentMethod.providerCustomerId !== mandate.providerCustomerId ||
    (hasInitialPaymentProof &&
      (!mandate.initialPayment ||
        mandate.initialPayment.status !== "SUCCEEDED" ||
        mandate.initialPayment.providerAccountId !== input.agreement.providerAccountId ||
        mandate.initialPayment.providerTransactionId !==
          mandate.initialProviderTransactionId ||
        mandate.initialPayment.refunds.length > 0))
  ) {
    return false
  }
  if (
    mandate.providerPaymentMethod.expiryYear &&
    mandate.providerPaymentMethod.expiryMonth &&
    new Date(
      Date.UTC(
        mandate.providerPaymentMethod.expiryYear,
        mandate.providerPaymentMethod.expiryMonth,
        1
      )
    ) <= now
  ) {
    return false
  }
  try {
    assertStoredPaymentAuthority({
      authority: {
        provider: account.provider,
        providerAccountId: mandate.providerAccountId,
        providerAccountScopeId: account.externalMerchantAccountId,
        studioId: input.agreement.studioId,
        clientId: mandate.clientId,
        providerCustomerRefId: mandate.providerCustomerId,
        externalProviderCustomerId:
          mandate.providerCustomer.externalCustomerId,
        providerPaymentMethodRefId: mandate.providerPaymentMethodId,
        externalProviderPaymentMethodId:
          mandate.providerPaymentMethod.externalPaymentMethodId,
        mandateId: mandate.id,
        mandateStatus: mandate.status,
        mandateUsage: mandate.usage,
        consentVersion: mandate.consentVersion,
        termsTextHash: mandate.termsTextHash,
        consentedAt: mandate.consentedAt,
        expiresAt: mandate.expiresAt,
        initialPaymentId: mandate.initialPaymentId,
        initialPaymentStatus: mandate.initialPayment?.status || null,
        initialProviderTransactionId: mandate.initialProviderTransactionId,
        setupPaymentOperationId: mandate.setupPaymentOperationId,
        setupOperation: mandate.setupPaymentOperation
          ? {
              id: mandate.setupPaymentOperation.id,
              type: mandate.setupPaymentOperation.type,
              status: mandate.setupPaymentOperation.status,
              studioId: mandate.setupPaymentOperation.studioId,
              providerAccountId:
                mandate.setupPaymentOperation.providerAccountId,
              providerResourceId:
                mandate.setupPaymentOperation.providerResourceId,
              credentialProviderAccountId:
                mandate.setupPaymentOperation.credentialVersion
                  ?.providerAccountId || null,
              requestMetadata:
                mandate.setupPaymentOperation.requestMetadata,
              responseMetadata:
                mandate.setupPaymentOperation.responseMetadata,
            }
          : null,
        paymentMethodStatus: mandate.providerPaymentMethod.status,
        paymentMethodReusable: mandate.providerPaymentMethod.reusable,
      },
      expectedProvider: account.provider,
      expectedProviderAccountId: account.id,
      expectedClientId: input.subscriber.clientId as string,
      requiredUsage: "RECURRING",
      now,
    })
  } catch {
    return false
  }
  try {
    const execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: account.id,
      expectedStudioId: input.agreement.studioId,
      locationId: null,
      purpose: "NEW_PAYMENT",
      requiredCapability: "OFF_SESSION_PAYMENTS",
      now,
    })
    if (execution.context.account.providerAccountId !== account.id) return false
  } catch {
    return false
  }
  return true
}

async function transitionCurrentScheduledVaultSubscription(input: {
  action: ProviderVaultSubscriptionTransitionAction
  studioId: string
  clientId: string
  vaultSubscriberId: string
  expectedAgreementId: string
  now: Date
}): Promise<ProviderVaultSubscriptionTransitionResult> {
  return db.$transaction(async (tx) => {
    const loaded = await loadLockedVaultAgreement(tx, input)
    currentAgreementShape(loaded)
    const mandateUsable =
      input.action === "RESUME"
        ? await currentScheduledMandateUsable(tx, loaded, input.now)
        : true
    const decision = currentScheduledVaultTransitionDecision({
      action: input.action,
      agreementStatus: loaded.agreement.status,
      cancelAtPeriodEnd: loaded.agreement.cancelAtPeriodEnd,
      subscriberStatus: loaded.subscriber.status,
      periodEnded: loaded.subscriber.currentPeriodEnd <= input.now,
      mandateUsable,
    })
    if (decision.kind === "PERIOD_ENDED") {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_PERIOD_ENDED",
        "Subscription period already ended. Purchase a new subscription to continue."
      )
    }
    if (decision.kind === "MANDATE_UNUSABLE") {
      transitionError(
        "VAULT_PROVIDER_MANDATE_UNUSABLE",
        "The saved payment authority on the original provider account is no longer usable"
      )
    }
    if (decision.kind === "STATE_CONFLICT") {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
        "Vault subscription state does not permit this action"
      )
    }
    if (decision.kind === "ALREADY_APPLIED") {
      return {
        action: input.action,
        billingMode: "CURRENT_SCHEDULED",
        alreadyApplied: true,
        accessUntil: loaded.subscriber.currentPeriodEnd,
      }
    }
    if (input.action === "CANCEL") {
      await tx.providerBillingAgreement.update({
        where: { id: loaded.agreement.id },
        data: {
          status:
            loaded.agreement.status === "BROKEN" ? "BROKEN" : "PAUSED",
          cancelAtPeriodEnd: true,
          canceledAt: loaded.agreement.canceledAt || input.now,
        },
      })
      await tx.vaultSubscriber.update({
        where: { id: loaded.subscriber.id },
        data: {
          status: "cancelled",
          cancelledAt: loaded.subscriber.cancelledAt || input.now,
        },
      })
    } else {
      await tx.providerBillingAgreement.update({
        where: { id: loaded.agreement.id },
        data: { status: "ACTIVE", cancelAtPeriodEnd: false, canceledAt: null },
      })
      await tx.vaultSubscriber.update({
        where: { id: loaded.subscriber.id },
        data: { status: "active", cancelledAt: null },
      })
    }
    return {
      action: input.action,
      billingMode: "CURRENT_SCHEDULED",
      alreadyApplied: false,
      accessUntil: loaded.subscriber.currentPeriodEnd,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

type ProviderManagedSnapshot = Awaited<ReturnType<typeof loadProviderManagedSnapshot>>

async function loadProviderManagedSnapshot(input: {
  studioId: string
  clientId: string
  vaultSubscriberId: string
  expectedAgreementId: string
}) {
  const agreements = await db.providerBillingAgreement.findMany({
    where: {
      vaultSubscriberId: input.vaultSubscriberId,
      studioId: input.studioId,
      vaultSubscriber: {
        clientId: input.clientId,
        plan: { studioId: input.studioId },
      },
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    include: {
      vaultSubscriber: true,
      providerAccount: true,
    },
  })
  if (agreements.length === 0) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_NOT_FOUND",
      "Vault subscription was not found"
    )
  }
  const authority = resolveSingleProviderBillingAuthority(agreements)
  if (
    authority.kind !== "EXACT" ||
    authority.authority.id !== input.expectedAgreementId
  ) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Vault billing authority is missing, ambiguous, or changed before the provider action"
    )
  }
  const agreement = authority.authority
  if (
    !agreement.vaultSubscriber ||
    agreement.billingMode !== "PROVIDER_MANAGED" ||
    !agreement.externalSubscriptionId ||
    agreement.vaultSubscriber.stripeProcessor !== "PROVIDER_NEUTRAL" ||
    agreement.vaultSubscriber.stripeConnectedAccountId !== agreement.providerAccountId
  ) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Provider-managed Vault billing identity is incomplete"
    )
  }
  const creationOperation = await db.paymentOperation.findFirst({
    where: {
      providerBillingAgreementId: agreement.id,
      providerAccountId: agreement.providerAccountId,
      studioId: agreement.studioId,
      type: "CREATE_SUBSCRIPTION",
      status: "SUCCEEDED",
      credentialVersionId: { not: null },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      credentialVersion: { select: { id: true, providerAccountId: true } },
    },
  })
  if (!creationOperation?.credentialVersion) {
    transitionError(
      "VAULT_PROVIDER_CREDENTIAL_UNAVAILABLE",
      "The original provider subscription credential was not recorded"
    )
  }
  assertProviderManagedVaultPinnedIdentity({
    agreementProviderAccountId: agreement.providerAccountId,
    operationProviderAccountId: creationOperation.providerAccountId,
    credentialProviderAccountId: creationOperation.credentialVersion.providerAccountId,
  })
  if (providerTransitionMode(agreement.providerAccount.metadata) === "ACCOUNT_LOST") {
    transitionError(
      "VAULT_PROVIDER_ACCOUNT_LOST",
      "The original provider account is marked lost; no subscription change was reported"
    )
  }
  return {
    agreement,
    subscriber: agreement.vaultSubscriber,
    credentialVersionId: creationOperation.credentialVersion.id,
    credentialProviderAccountId:
      creationOperation.credentialVersion.providerAccountId,
  }
}

function operationPrefix(
  snapshot: ProviderManagedSnapshot,
  action: ProviderVaultSubscriptionTransitionAction
) {
  return `vault-subscription-${action.toLowerCase()}:${snapshot.agreement.id}:`
}

function operationFingerprint(input: {
  snapshot: ProviderManagedSnapshot
  action: ProviderVaultSubscriptionTransitionAction
  sequence: number
}) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        version: 1,
        action: input.action,
        agreementId: input.snapshot.agreement.id,
        agreementVersion: input.snapshot.agreement.version,
        providerAccountId: input.snapshot.agreement.providerAccountId,
        credentialVersionId: input.snapshot.credentialVersionId,
        externalSubscriptionId: input.snapshot.agreement.externalSubscriptionId,
        sequence: input.sequence,
      })
    )
    .digest("hex")
}

async function reserveProviderManagedTransition(input: {
  snapshot: ProviderManagedSnapshot
  action: ProviderVaultSubscriptionTransitionAction
  now: Date
}) {
  return db.$transaction(async (tx) => {
    const loaded = await loadLockedVaultAgreement(tx, {
      studioId: input.snapshot.agreement.studioId,
      clientId: input.snapshot.subscriber.clientId as string,
      vaultSubscriberId: input.snapshot.subscriber.id,
      expectedAgreementId: input.snapshot.agreement.id,
    })
    if (
      providerTransitionMode(loaded.agreement.providerAccount.metadata) ===
      "ACCOUNT_LOST"
    ) {
      transitionError(
        "VAULT_PROVIDER_ACCOUNT_LOST",
        "The original provider account was lost before the subscription action"
      )
    }
    if (
      loaded.agreement.billingMode !== "PROVIDER_MANAGED" ||
      loaded.agreement.externalSubscriptionId !==
        input.snapshot.agreement.externalSubscriptionId ||
      loaded.agreement.providerAccountId !== input.snapshot.agreement.providerAccountId
    ) {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
        "Provider-managed Vault identity changed before the action"
      )
    }
    if (loaded.subscriber.currentPeriodEnd <= input.now && input.action === "RESUME") {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_PERIOD_ENDED",
        "Subscription period already ended. Purchase a new subscription to continue."
      )
    }
    if (
      loaded.agreement.status === "BROKEN" ||
      loaded.agreement.status === "SUPERSEDED" ||
      (loaded.agreement.status === "CANCELED" && input.action === "RESUME")
    ) {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
        "Provider-managed Vault subscription is not changeable"
      )
    }
    const operationType = input.action === "CANCEL" ? "CANCEL_SUBSCRIPTION" : "RECONCILE"
    const prefix = operationPrefix(input.snapshot, input.action)
    const latest = await tx.paymentOperation.findFirst({
      where: {
        providerBillingAgreementId: loaded.agreement.id,
        operationKey: { startsWith: prefix },
        type: operationType,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
    const localTargetApplied = providerManagedLocalTargetApplied(
      loaded,
      input.action
    )
    if (latest?.status === "SUCCEEDED" && localTargetApplied) {
      return { kind: "REPLAY" as const, accessUntil: loaded.subscriber.currentPeriodEnd }
    }
    if (latest?.status === "OUTCOME_UNKNOWN" || latest?.status === "IN_PROGRESS") {
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "A provider subscription action is unresolved and must be reconciled before retrying"
      )
    }
    const conflicting = await tx.paymentOperation.findFirst({
      where: {
        providerBillingAgreementId: loaded.agreement.id,
        id: latest?.id ? { not: latest.id } : undefined,
        type: { in: ["CANCEL_SUBSCRIPTION", "RECONCILE"] },
        status: {
          in: [
            "RESERVED",
            "IN_PROGRESS",
            "REQUIRES_ACTION",
            "RETRYABLE_FAILED",
            "OUTCOME_UNKNOWN",
          ],
        },
      },
      select: { id: true },
    })
    if (conflicting) {
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "Another provider subscription transition is still unresolved"
      )
    }
    let operation =
      latest && (latest.status === "RESERVED" || latest.status === "RETRYABLE_FAILED")
        ? latest
        : null
    if (!operation) {
      const sequence = await tx.paymentOperation.count({
        where: {
          providerBillingAgreementId: loaded.agreement.id,
          operationKey: { startsWith: prefix },
          type: operationType,
        },
      }) + 1
      const operationKey = `${prefix}${sequence}`
      const requestFingerprint = operationFingerprint({
        snapshot: input.snapshot,
        action: input.action,
        sequence,
      })
      operation = await tx.paymentOperation.create({
        data: {
          providerAccountId: loaded.agreement.providerAccountId,
          credentialVersionId: input.snapshot.credentialVersionId,
          providerBillingAgreementId: loaded.agreement.id,
          studioId: loaded.agreement.studioId,
          operationKey,
          type: operationType,
          status: "RESERVED",
          requestFingerprint,
          idempotencyKey: `current_${createHash("sha256").update(operationKey).digest("hex")}`,
          requestMetadata: {
            version: 1,
            action: input.action,
            vaultSubscriberId: loaded.subscriber.id,
            externalSubscriptionId: loaded.agreement.externalSubscriptionId,
          },
        },
      })
    }
    assertProviderManagedVaultPinnedIdentity({
      agreementProviderAccountId: loaded.agreement.providerAccountId,
      operationProviderAccountId: operation.providerAccountId,
      credentialProviderAccountId: input.snapshot.credentialProviderAccountId,
    })
    if (operation.credentialVersionId !== input.snapshot.credentialVersionId) {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
        "Vault subscription action is not pinned to its original credential version"
      )
    }
    const attemptNumber = operation.attemptCount + 1
    await tx.paymentOperationAttempt.create({
      data: {
        operationId: operation.id,
        attemptNumber,
        status: "IN_PROGRESS",
      },
    })
    const claimed = await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "IN_PROGRESS",
        attemptCount: attemptNumber,
        lastAttemptAt: input.now,
        completedAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    })
    return {
      kind: "CLAIMED" as const,
      operation: claimed,
      attemptNumber,
      accessUntil: loaded.subscriber.currentPeriodEnd,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function recordTransitionOperation(input: {
  operationId: string
  attemptNumber: number
  status: Extract<
    PaymentOperationStatus,
    "SUCCEEDED" | "RETRYABLE_FAILED" | "TERMINAL_FAILED" | "OUTCOME_UNKNOWN"
  >
  code?: string
  message?: string
  result?: ProviderSubscriptionResult
}) {
  const completedAt = input.status === "RETRYABLE_FAILED" ? null : new Date()
  await db.$transaction(async (tx) => {
    const current = await tx.paymentOperation.findUnique({ where: { id: input.operationId } })
    if (!current || current.status !== "IN_PROGRESS") return
    await tx.paymentOperation.update({
      where: { id: current.id },
      data: {
        status: input.status,
        completedAt,
        lastErrorCode: input.code || null,
        lastErrorMessage: input.message?.slice(0, 500) || null,
        providerResourceId: input.result?.providerSubscriptionId,
        responseMetadata: input.result
          ? {
              providerSubscriptionId: input.result.providerSubscriptionId,
              status: input.result.status,
              currentPeriodStart: input.result.currentPeriodStart?.toISOString() || null,
              currentPeriodEnd: input.result.currentPeriodEnd?.toISOString() || null,
              cancelAtPeriodEnd: input.result.cancelAtPeriodEnd,
            }
          : undefined,
      },
    })
    await tx.paymentOperationAttempt.update({
      where: {
        operationId_attemptNumber: {
          operationId: current.id,
          attemptNumber: input.attemptNumber,
        },
      },
      data: {
        status: input.status,
        completedAt: completedAt || new Date(),
        errorCode: input.code || null,
        errorMessage: input.message?.slice(0, 500) || null,
        providerResourceId: input.result?.providerSubscriptionId,
      },
    })
  })
}

function assertProviderManagedResultIdentity(
  snapshot: ProviderManagedSnapshot,
  result: ProviderSubscriptionResult
) {
  if (
    result.providerSubscriptionId !== snapshot.agreement.externalSubscriptionId ||
    (result.currentPeriodStart &&
      snapshot.agreement.currentPeriodStart &&
      result.currentPeriodStart.getTime() !==
        snapshot.agreement.currentPeriodStart.getTime()) ||
    (result.currentPeriodEnd &&
      snapshot.agreement.currentPeriodEnd &&
      result.currentPeriodEnd.getTime() !== snapshot.agreement.currentPeriodEnd.getTime())
  ) {
    transitionError(
      "VAULT_PROVIDER_ACTION_NOT_CONFIRMED",
      "Provider subscription response does not match the pinned Vault agreement"
    )
  }
}

function providerManagedLocalTargetApplied(
  loaded: Awaited<ReturnType<typeof loadLockedVaultAgreement>>,
  action: ProviderVaultSubscriptionTransitionAction
) {
  return action === "CANCEL"
    ? loaded.subscriber.status === "cancelled" &&
        loaded.agreement.cancelAtPeriodEnd &&
        (loaded.agreement.status === "ACTIVE" ||
          loaded.agreement.status === "PAUSED" ||
          loaded.agreement.status === "CANCELED")
    : loaded.subscriber.status === "active" &&
        loaded.agreement.status === "ACTIVE" &&
        !loaded.agreement.cancelAtPeriodEnd
}

function sameInstant(left: Date | null, right: Date | null) {
  return left?.getTime() === right?.getTime()
}

function assertLockedProviderManagedSnapshot(
  loaded: Awaited<ReturnType<typeof loadLockedVaultAgreement>>,
  snapshot: ProviderManagedSnapshot
) {
  if (
    loaded.agreement.billingMode !== "PROVIDER_MANAGED" ||
    loaded.agreement.providerAccountId !== snapshot.agreement.providerAccountId ||
    loaded.agreement.externalSubscriptionId !==
      snapshot.agreement.externalSubscriptionId ||
    !sameInstant(
      loaded.agreement.currentPeriodStart,
      snapshot.agreement.currentPeriodStart
    ) ||
    !sameInstant(
      loaded.agreement.currentPeriodEnd,
      snapshot.agreement.currentPeriodEnd
    )
  ) {
    transitionError(
      "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
      "Provider-managed Vault identity changed while the action was being confirmed"
    )
  }
}

async function applyConfirmedProviderManagedState(
  tx: Prisma.TransactionClient,
  input: {
    loaded: Awaited<ReturnType<typeof loadLockedVaultAgreement>>
    action: ProviderVaultSubscriptionTransitionAction
    result: ProviderSubscriptionResult
    now: Date
  }
) {
  if (!providerManagedVaultResultConfirmed(input.action, input.result)) {
    transitionError(
      "VAULT_PROVIDER_ACTION_NOT_CONFIRMED",
      "Provider did not confirm the requested Vault subscription state"
    )
  }
  const providerEnded =
    input.result.status === "CANCELED" || input.result.status === "ENDED"
  await tx.providerBillingAgreement.update({
    where: { id: input.loaded.agreement.id },
    data:
      input.action === "CANCEL"
        ? {
            // A provider subscription remains ACTIVE until period end; the
            // cancelAtPeriodEnd flag records the scheduled terminal change.
            status: providerEnded ? "CANCELED" : "ACTIVE",
            cancelAtPeriodEnd: true,
            canceledAt: input.loaded.agreement.canceledAt || input.now,
          }
        : {
            status: "ACTIVE",
            cancelAtPeriodEnd: false,
            canceledAt: null,
          },
  })
  await tx.vaultSubscriber.update({
    where: { id: input.loaded.subscriber.id },
    data:
      input.action === "CANCEL"
        ? {
            status: "cancelled",
            cancelledAt: input.loaded.subscriber.cancelledAt || input.now,
          }
        : { status: "active", cancelledAt: null },
  })
}

async function finalizeProviderManagedTransition(input: {
  snapshot: ProviderManagedSnapshot
  action: ProviderVaultSubscriptionTransitionAction
  operationId: string
  attemptNumber: number
  result: ProviderSubscriptionResult
  now: Date
}) {
  return db.$transaction(async (tx) => {
    const loaded = await loadLockedVaultAgreement(tx, {
      studioId: input.snapshot.agreement.studioId,
      clientId: input.snapshot.subscriber.clientId as string,
      vaultSubscriberId: input.snapshot.subscriber.id,
      expectedAgreementId: input.snapshot.agreement.id,
    })
    assertLockedProviderManagedSnapshot(loaded, input.snapshot)
    const operation = await tx.paymentOperation.findFirst({
      where: {
        id: input.operationId,
        providerBillingAgreementId: loaded.agreement.id,
        providerAccountId: loaded.agreement.providerAccountId,
        credentialVersionId: input.snapshot.credentialVersionId,
      },
    })
    if (!operation) {
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "Provider action could not be committed to the exact Vault agreement"
      )
    }
    if (
      operation.status === "SUCCEEDED" &&
      providerManagedLocalTargetApplied(loaded, input.action)
    ) {
      return {
        action: input.action,
        billingMode: "PROVIDER_MANAGED" as const,
        alreadyApplied: true,
        accessUntil: loaded.subscriber.currentPeriodEnd,
      }
    }
    if (operation.status !== "IN_PROGRESS") {
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "Provider action no longer owns the exact in-flight transition"
      )
    }
    if (!providerManagedVaultResultConfirmed(input.action, input.result)) {
      transitionError(
        "VAULT_PROVIDER_ACTION_NOT_CONFIRMED",
        "Provider did not confirm the requested Vault subscription state"
      )
    }
    await applyConfirmedProviderManagedState(tx, {
      loaded,
      action: input.action,
      result: input.result,
      now: input.now,
    })
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "SUCCEEDED",
        completedAt: input.now,
        providerResourceId: input.result.providerSubscriptionId,
        lastErrorCode: null,
        lastErrorMessage: null,
        responseMetadata: {
          providerSubscriptionId: input.result.providerSubscriptionId,
          status: input.result.status,
          currentPeriodStart: input.result.currentPeriodStart?.toISOString() || null,
          currentPeriodEnd: input.result.currentPeriodEnd?.toISOString() || null,
          cancelAtPeriodEnd: input.result.cancelAtPeriodEnd,
          canonicalProviderConfirmation: true,
        },
      },
    })
    await tx.paymentOperationAttempt.update({
      where: {
        operationId_attemptNumber: {
          operationId: operation.id,
          attemptNumber: input.attemptNumber,
        },
      },
      data: {
        status: "SUCCEEDED",
        completedAt: input.now,
        providerResourceId: input.result.providerSubscriptionId,
      },
    })
    return {
      action: input.action,
      billingMode: "PROVIDER_MANAGED" as const,
      alreadyApplied: false,
      accessUntil: loaded.subscriber.currentPeriodEnd,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function recoverProviderManagedOutcomeUnknown(input: {
  snapshot: ProviderManagedSnapshot
  action: ProviderVaultSubscriptionTransitionAction
  now: Date
}): Promise<ProviderVaultSubscriptionTransitionResult | null> {
  const operationType =
    input.action === "CANCEL" ? "CANCEL_SUBSCRIPTION" : "RECONCILE"
  const operation = await db.paymentOperation.findFirst({
    where: {
      providerBillingAgreementId: input.snapshot.agreement.id,
      operationKey: { startsWith: operationPrefix(input.snapshot, input.action) },
      type: operationType,
      status: "OUTCOME_UNKNOWN",
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })
  if (!operation) return null
  assertProviderManagedVaultPinnedIdentity({
    agreementProviderAccountId: input.snapshot.agreement.providerAccountId,
    operationProviderAccountId: operation.providerAccountId,
    credentialProviderAccountId: input.snapshot.credentialProviderAccountId,
  })
  if (operation.credentialVersionId !== input.snapshot.credentialVersionId) {
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Uncertain provider action is not pinned to the original credential version"
    )
  }

  let execution
  try {
    execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: input.snapshot.agreement.providerAccountId,
      credentialVersionId: input.snapshot.credentialVersionId,
      expectedStudioId: input.snapshot.agreement.studioId,
      locationId: null,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PROVIDER_SUBSCRIPTIONS",
      now: input.now,
    })
  } catch (error) {
    transitionError(
      "VAULT_PROVIDER_CREDENTIAL_UNAVAILABLE",
      error instanceof Error
        ? error.message
        : "The original provider subscription credential is unavailable"
    )
  }
  if (!execution.adapter.retrieveSubscription) {
    transitionError(
      "VAULT_PROVIDER_ACTION_UNSUPPORTED",
      "Provider cannot reconcile the uncertain subscription action"
    )
  }

  let result: ProviderSubscriptionResult
  try {
    result = await execution.adapter.retrieveSubscription(
      execution.context,
      input.snapshot.agreement.externalSubscriptionId as string
    )
  } catch {
    transitionError(
      "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
      "The uncertain provider action could not yet be reconciled"
    )
  }
  assertProviderManagedResultIdentity(input.snapshot, result)

  const resolution = await db.$transaction(async (tx) => {
    const loaded = await loadLockedVaultAgreement(tx, {
      studioId: input.snapshot.agreement.studioId,
      clientId: input.snapshot.subscriber.clientId as string,
      vaultSubscriberId: input.snapshot.subscriber.id,
      expectedAgreementId: input.snapshot.agreement.id,
    })
    assertLockedProviderManagedSnapshot(loaded, input.snapshot)
    const current = await tx.paymentOperation.findFirst({
      where: {
        id: operation.id,
        providerBillingAgreementId: loaded.agreement.id,
        providerAccountId: loaded.agreement.providerAccountId,
        credentialVersionId: input.snapshot.credentialVersionId,
      },
    })
    if (!current) {
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "The uncertain provider action no longer matches its billing agreement"
      )
    }
    if (
      current.status === "SUCCEEDED" &&
      providerManagedLocalTargetApplied(loaded, input.action)
    ) {
      return { kind: "RECOVERED" as const, loaded }
    }
    if (current.status !== "OUTCOME_UNKNOWN") {
      return { kind: "CONTINUE" as const }
    }
    const confirmed = providerManagedVaultResultConfirmed(input.action, result)
    const terminalResume =
      input.action === "RESUME" &&
      (result.status === "CANCELED" || result.status === "ENDED")
    if (confirmed) {
      await applyConfirmedProviderManagedState(tx, {
        loaded,
        action: input.action,
        result,
        now: input.now,
      })
    }
    await tx.paymentOperation.update({
      where: { id: current.id },
      data: confirmed
        ? {
            status: "SUCCEEDED",
            completedAt: input.now,
            providerResourceId: result.providerSubscriptionId,
            lastErrorCode: null,
            lastErrorMessage: null,
            responseMetadata: {
              providerSubscriptionId: result.providerSubscriptionId,
              status: result.status,
              currentPeriodStart: result.currentPeriodStart?.toISOString() || null,
              currentPeriodEnd: result.currentPeriodEnd?.toISOString() || null,
              cancelAtPeriodEnd: result.cancelAtPeriodEnd,
              canonicalProviderConfirmation: true,
              recoveredOutcomeUnknown: true,
            },
          }
        : terminalResume
          ? {
              status: "TERMINAL_FAILED",
              completedAt: input.now,
              providerResourceId: result.providerSubscriptionId,
              lastErrorCode: "PROVIDER_SUBSCRIPTION_NOT_RESUMABLE",
              lastErrorMessage: "Provider subscription has already ended",
            }
          : {
              // A successful canonical read proves the prior uncertain write
              // did not reach its target state. The same operation and
              // idempotency key can therefore be claimed for another attempt.
              status: "RETRYABLE_FAILED",
              completedAt: null,
              providerResourceId: result.providerSubscriptionId,
              lastErrorCode: "PROVIDER_SUBSCRIPTION_ACTION_NOT_APPLIED",
              lastErrorMessage:
                "Canonical provider state did not confirm the prior action",
            },
    })
    if (confirmed || terminalResume) {
      await tx.paymentOperationAttempt.updateMany({
        where: {
          operationId: current.id,
          attemptNumber: current.attemptCount,
          status: "OUTCOME_UNKNOWN",
        },
        data: {
          status: confirmed ? "SUCCEEDED" : "TERMINAL_FAILED",
          completedAt: input.now,
          providerResourceId: result.providerSubscriptionId,
          errorCode: terminalResume
            ? "PROVIDER_SUBSCRIPTION_NOT_RESUMABLE"
            : null,
          errorMessage: terminalResume
            ? "Provider subscription has already ended"
            : null,
          responseMetadata: {
            canonicalProviderConfirmation: confirmed,
            recoveredOutcomeUnknown: true,
          },
        },
      })
    }
    return confirmed
      ? { kind: "RECOVERED" as const, loaded }
      : terminalResume
        ? { kind: "TERMINAL" as const }
        : { kind: "CONTINUE" as const }
  }, { maxWait: 10_000, timeout: 30_000 })

  if (resolution.kind === "RECOVERED") {
    return {
      action: input.action,
      billingMode: "PROVIDER_MANAGED",
      alreadyApplied: true,
      accessUntil: resolution.loaded.subscriber.currentPeriodEnd,
    }
  }
  if (resolution.kind === "TERMINAL") {
    transitionError(
      "VAULT_PROVIDER_ACTION_NOT_CONFIRMED",
      "Provider subscription has already ended and cannot be resumed"
    )
  }
  return null
}

async function transitionProviderManagedVaultSubscription(input: {
  action: ProviderVaultSubscriptionTransitionAction
  studioId: string
  clientId: string
  vaultSubscriberId: string
  expectedAgreementId: string
  now: Date
}): Promise<ProviderVaultSubscriptionTransitionResult> {
  const snapshot = await loadProviderManagedSnapshot(input)
  const recovered = await recoverProviderManagedOutcomeUnknown({
    snapshot,
    action: input.action,
    now: input.now,
  })
  if (recovered) return recovered
  let execution
  try {
    execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: snapshot.agreement.providerAccountId,
      credentialVersionId: snapshot.credentialVersionId,
      expectedStudioId: snapshot.agreement.studioId,
      locationId: null,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PROVIDER_SUBSCRIPTIONS",
      now: input.now,
    })
  } catch (error) {
    transitionError(
      "VAULT_PROVIDER_CREDENTIAL_UNAVAILABLE",
      error instanceof Error
        ? error.message
        : "The original provider subscription credential is unavailable"
    )
  }
  if (!execution.adapter.retrieveSubscription) {
    transitionError(
      "VAULT_PROVIDER_ACTION_UNSUPPORTED",
      "Provider cannot canonically verify subscription changes"
    )
  }
  assertProviderManagedVaultPinnedIdentity({
    agreementProviderAccountId: snapshot.agreement.providerAccountId,
    operationProviderAccountId: execution.context.account.providerAccountId,
    credentialProviderAccountId: snapshot.credentialProviderAccountId,
  })
  const reservation = await reserveProviderManagedTransition({
    snapshot,
    action: input.action,
    now: input.now,
  })
  if (reservation.kind === "REPLAY") {
    return {
      action: input.action,
      billingMode: "PROVIDER_MANAGED",
      alreadyApplied: true,
      accessUntil: reservation.accessUntil,
    }
  }

  try {
    execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: snapshot.agreement.providerAccountId,
      credentialVersionId: snapshot.credentialVersionId,
      expectedStudioId: snapshot.agreement.studioId,
      locationId: null,
      purpose: "PINNED_OPERATION",
      requiredCapability: "PROVIDER_SUBSCRIPTIONS",
      now: new Date(),
    })
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "The original provider subscription credential is unavailable"
    await recordTransitionOperation({
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      status: "RETRYABLE_FAILED",
      code: "PROVIDER_SUBSCRIPTION_CREDENTIAL_UNAVAILABLE",
      message,
    })
    transitionError("VAULT_PROVIDER_CREDENTIAL_UNAVAILABLE", message)
  }
  if (!execution.adapter.retrieveSubscription) {
    await recordTransitionOperation({
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      status: "TERMINAL_FAILED",
      code: "PROVIDER_SUBSCRIPTION_VERIFY_UNSUPPORTED",
      message: "Provider cannot canonically verify subscription changes",
    })
    transitionError(
      "VAULT_PROVIDER_ACTION_UNSUPPORTED",
      "Provider cannot canonically verify subscription changes"
    )
  }

  let result: ProviderSubscriptionResult
  try {
    result = await execution.adapter.retrieveSubscription(
      execution.context,
      snapshot.agreement.externalSubscriptionId as string
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : "Provider subscription read failed"
    await recordTransitionOperation({
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      status: "RETRYABLE_FAILED",
      code: "PROVIDER_SUBSCRIPTION_READ_FAILED",
      message,
    })
    transitionError("VAULT_PROVIDER_CREDENTIAL_UNAVAILABLE", message)
  }
  try {
    assertProviderManagedResultIdentity(snapshot, result)
  } catch (error) {
    await recordTransitionOperation({
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      status: "TERMINAL_FAILED",
      code: "PROVIDER_SUBSCRIPTION_IDENTITY_MISMATCH",
      message: error instanceof Error ? error.message : "Provider identity mismatch",
      result,
    })
    throw error
  }

  if (!providerManagedVaultResultConfirmed(input.action, result)) {
    if (
      input.action === "RESUME" &&
      (result.status === "CANCELED" || result.status === "ENDED")
    ) {
      await recordTransitionOperation({
        operationId: reservation.operation.id,
        attemptNumber: reservation.attemptNumber,
        status: "TERMINAL_FAILED",
        code: "PROVIDER_SUBSCRIPTION_NOT_RESUMABLE",
        message: "Provider subscription has already ended",
        result,
      })
      transitionError(
        "VAULT_PROVIDER_ACTION_NOT_CONFIRMED",
        "Provider subscription has already ended and cannot be resumed"
      )
    }
    const action =
      input.action === "CANCEL"
        ? execution.adapter.cancelSubscription
        : execution.adapter.resumeSubscription
    if (!action) {
      await recordTransitionOperation({
        operationId: reservation.operation.id,
        attemptNumber: reservation.attemptNumber,
        status: "TERMINAL_FAILED",
        code: "PROVIDER_SUBSCRIPTION_ACTION_UNSUPPORTED",
        message: "Provider does not support the requested subscription action",
        result,
      })
      transitionError(
        "VAULT_PROVIDER_ACTION_UNSUPPORTED",
        "Provider does not support a verifiable subscription action"
      )
    }
    try {
      result =
        input.action === "CANCEL"
          ? await execution.adapter.cancelSubscription!(
              execution.context,
              snapshot.agreement.externalSubscriptionId as string,
              true,
              reservation.operation.idempotencyKey || reservation.operation.operationKey
            )
          : await execution.adapter.resumeSubscription!(
              execution.context,
              snapshot.agreement.externalSubscriptionId as string,
              reservation.operation.idempotencyKey || reservation.operation.operationKey
            )
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Provider subscription action outcome is unknown"
      await recordTransitionOperation({
        operationId: reservation.operation.id,
        attemptNumber: reservation.attemptNumber,
        status: "OUTCOME_UNKNOWN",
        code: "PROVIDER_SUBSCRIPTION_ACTION_OUTCOME_UNKNOWN",
        message,
      })
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "Provider subscription result is uncertain. No local success was recorded."
      )
    }
    try {
      assertProviderManagedResultIdentity(snapshot, result)
    } catch (error) {
      await recordTransitionOperation({
        operationId: reservation.operation.id,
        attemptNumber: reservation.attemptNumber,
        status: "OUTCOME_UNKNOWN",
        code: "PROVIDER_SUBSCRIPTION_ACTION_IDENTITY_UNCERTAIN",
        message: error instanceof Error ? error.message : "Provider identity mismatch",
        result,
      })
      transitionError(
        "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
        "Provider action returned an uncertain identity. No local success was recorded."
      )
    }
  }
  if (!providerManagedVaultResultConfirmed(input.action, result)) {
    await recordTransitionOperation({
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      status: "OUTCOME_UNKNOWN",
      code: "PROVIDER_SUBSCRIPTION_ACTION_NOT_CONFIRMED",
      message: "Provider did not confirm the requested subscription state",
      result,
    })
    transitionError(
      "VAULT_PROVIDER_ACTION_NOT_CONFIRMED",
      "Provider did not confirm the requested Vault subscription state"
    )
  }
  try {
    return await finalizeProviderManagedTransition({
      snapshot,
      action: input.action,
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      result,
      now: new Date(),
    })
  } catch (error) {
    await recordTransitionOperation({
      operationId: reservation.operation.id,
      attemptNumber: reservation.attemptNumber,
      status: "OUTCOME_UNKNOWN",
      code: "PROVIDER_SUBSCRIPTION_RESULT_PERSISTENCE_FAILED",
      message:
        error instanceof Error
          ? error.message
          : "Provider result could not be committed safely",
      result,
    })
    transitionError(
      "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
      "Provider confirmed the action, but local state could not be committed safely"
    )
  }
}

type LockedVaultTransitionAuthority =
  | Readonly<{
      kind: "EXACT"
      agreementId: string
      billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
    }>
  | Readonly<{
      kind: "TERMINAL_CANCEL_REPLAY"
      billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
      accessUntil: Date
    }>

async function resolveLockedVaultTransitionAuthority(input: {
  action: ProviderVaultSubscriptionTransitionAction
  studioId: string
  clientId: string
  vaultSubscriberId: string
  now: Date
}): Promise<LockedVaultTransitionAuthority> {
  return db.$transaction(async (tx) => {
    await lockVaultProviderTransition(tx, input.vaultSubscriberId)
    await lockAgreementRows(tx, input.vaultSubscriberId)
    const subscriber = await tx.vaultSubscriber.findFirst({
      where: {
        id: input.vaultSubscriberId,
        clientId: input.clientId,
        plan: { studioId: input.studioId },
      },
      select: {
        id: true,
        status: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        currentPeriodEnd: true,
      },
    })
    if (!subscriber) {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_NOT_FOUND",
        "Vault subscription was not found"
      )
    }
    const agreements = await tx.providerBillingAgreement.findMany({
      where: {
        vaultSubscriberId: subscriber.id,
        studioId: input.studioId,
      },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        version: true,
        billingMode: true,
        status: true,
        externalSubscriptionId: true,
        cancelAtPeriodEnd: true,
        providerAccountId: true,
      },
    })
    const authority = resolveSingleProviderBillingAuthority(agreements)
    if (authority.kind === "MISSING") {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_NOT_FOUND",
        "Provider Vault billing agreement was not found"
      )
    }
    if (authority.kind === "AMBIGUOUS") {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
        "Vault subscription has multiple possible billing authorities; no change was reported"
      )
    }
    if (authority.kind === "EXACT") {
      if (
        subscriber.stripeProcessor !== "PROVIDER_NEUTRAL" ||
        subscriber.stripeConnectedAccountId !==
          authority.authority.providerAccountId
      ) {
        transitionError(
          "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
          "Vault subscriber does not match its exact billing authority"
        )
      }
      return {
        kind: "EXACT",
        agreementId: authority.authority.id,
        billingMode: authority.authority.billingMode,
      }
    }

    const latestTerminalAgreement = authority.records[0]
    if (
      input.action === "CANCEL" &&
      subscriber.status === "cancelled" &&
      latestTerminalAgreement &&
      subscriber.stripeProcessor === "PROVIDER_NEUTRAL" &&
      subscriber.stripeConnectedAccountId ===
        latestTerminalAgreement.providerAccountId
    ) {
      return {
        kind: "TERMINAL_CANCEL_REPLAY",
        billingMode: latestTerminalAgreement.billingMode,
        accessUntil: subscriber.currentPeriodEnd,
      }
    }
    if (
      input.action === "RESUME" &&
      subscriber.currentPeriodEnd <= input.now
    ) {
      transitionError(
        "VAULT_PROVIDER_SUBSCRIPTION_PERIOD_ENDED",
        "Subscription period already ended. Purchase a new subscription to continue."
      )
    }
    transitionError(
      "VAULT_PROVIDER_SUBSCRIPTION_STATE_CONFLICT",
      "Terminal billing history cannot hide an active local Vault subscription or be resumed"
    )
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function transitionProviderNeutralVaultSubscription(input: {
  action: ProviderVaultSubscriptionTransitionAction
  studioId: string
  clientId: string
  vaultSubscriberId: string
  now?: Date
}) {
  const now = input.now || new Date()
  const authority = await resolveLockedVaultTransitionAuthority({
    ...input,
    now,
  })
  if (authority.kind === "TERMINAL_CANCEL_REPLAY") {
    return {
      action: input.action,
      billingMode: authority.billingMode,
      alreadyApplied: true,
      accessUntil: authority.accessUntil,
    }
  }
  const transition = {
    ...input,
    expectedAgreementId: authority.agreementId,
    now,
  }
  return authority.billingMode === "CURRENT_SCHEDULED"
    ? transitionCurrentScheduledVaultSubscription(transition)
    : transitionProviderManagedVaultSubscription(transition)
}
