import { createHash } from "node:crypto"
import {
  Prisma,
  type PaymentOperationStatus,
} from "@prisma/client"
import { db } from "@/lib/db"
import { providerSubscriptionOperationConfirmed } from "./provider-lifecycle-webhooks"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import type { ProviderSubscriptionResult } from "./provider-types"

/**
 * What a member (or the studio) reads when a membership couldn't be cancelled online.
 * The code and the technical message stay in the logs.
 */
export function bookingPlanCancellationPublicMessage(
  error: ProviderBookingPlanSubscriptionCancellationError,
  audience: "member" | "staff" = "member"
) {
  console.warn("[memberships] cancellation stopped", { code: error.code, message: error.message })
  if (error.code === "PROVIDER_BOOKING_PLAN_NOT_FOUND") {
    return audience === "member"
      ? "We couldn't find that membership. Refresh and try again."
      : "We couldn't find that membership. Refresh the page and try again."
  }
  if (error.code === "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN") {
    return audience === "member"
      ? "We couldn't confirm the cancellation with the card company. Nothing has changed yet. The studio has been asked to check it."
      : "We couldn't confirm the cancellation with the card company. Check the membership in a few minutes before trying again."
  }
  return audience === "member"
    ? "This membership can't be cancelled online right now. Nothing has changed. Please contact the studio and they'll sort it for you."
    : "This membership can't be cancelled automatically. Nothing has changed. Check its payments, then try again or contact Current support."
}

export class ProviderBookingPlanSubscriptionCancellationError extends Error {
  constructor(
    readonly code:
      | "PROVIDER_BOOKING_PLAN_NOT_FOUND"
      | "PROVIDER_BOOKING_PLAN_STATE_CONFLICT"
      | "PROVIDER_BOOKING_PLAN_ACCOUNT_LOST"
      | "PROVIDER_BOOKING_PLAN_CREDENTIAL_UNAVAILABLE"
      | "PROVIDER_BOOKING_PLAN_ACTION_UNSUPPORTED"
      | "PROVIDER_BOOKING_PLAN_ACTION_NOT_CONFIRMED"
      | "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
    message: string
  ) {
    super(message)
    this.name = "ProviderBookingPlanSubscriptionCancellationError"
  }
}

type ProviderManagedBookingPlanCancellationIdentity = Readonly<{
  planId: string
  studioId: string
  clientId: string
  agreementId: string
  agreementVersion: number
  providerAccountId: string
  externalMerchantAccountId: string
  externalSubscriptionId: string
  credentialVersionId: string
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
}>

export type CanonicalProviderManagedCancellationFailureCode =
  | "CANONICAL_READ_BEFORE_FAILED"
  | "CANONICAL_IDENTITY_BEFORE_MISMATCH"
  | "CANONICAL_CANCELLATION_ACTION_UNSUPPORTED"
  | "PROVIDER_CANCELLATION_RESPONSE_IDENTITY_MISMATCH"
  | "CANONICAL_READ_AFTER_FAILED"
  | "CANONICAL_IDENTITY_AFTER_MISMATCH"
  | "CANONICAL_CANCELLATION_NOT_CONFIRMED"

export class CanonicalProviderManagedCancellationError extends Error {
  constructor(
    readonly code: CanonicalProviderManagedCancellationFailureCode,
    readonly providerWriteAttempted: boolean,
    message: string
  ) {
    super(message)
    this.name = "CanonicalProviderManagedCancellationError"
  }
}

type ProviderCancellationReservation = Readonly<{
  operationId: string
  attemptNumber: number
  idempotencyKey: string
}>

const PROVIDER_CANCELLATION_IN_PROGRESS_STALE_MS = 5 * 60 * 1000

export type CanonicalProviderManagedCancellationResult<TReservation> = Readonly<{
  result: ProviderSubscriptionResult
  reservation: TReservation | null
  providerWriteAttempted: boolean
  providerActionError: string | null
}>

function sameInstant(left: Date | null, right: Date | null) {
  return left?.getTime() === right?.getTime()
}

export function providerManagedBookingPlanCancellationConfirmed(
  result: ProviderSubscriptionResult
) {
  return providerSubscriptionOperationConfirmed("CANCEL", result)
}

export function assertProviderManagedBookingPlanCancellationResultIdentity(
  identity: Pick<
    ProviderManagedBookingPlanCancellationIdentity,
    "externalSubscriptionId" | "currentPeriodStart" | "currentPeriodEnd"
  >,
  result: ProviderSubscriptionResult
) {
  if (
    result.providerSubscriptionId !== identity.externalSubscriptionId ||
    (result.currentPeriodStart &&
      identity.currentPeriodStart &&
      !sameInstant(result.currentPeriodStart, identity.currentPeriodStart)) ||
    (result.currentPeriodEnd &&
      identity.currentPeriodEnd &&
      !sameInstant(result.currentPeriodEnd, identity.currentPeriodEnd))
  ) {
    throw new Error(
      "Provider subscription response does not match the pinned membership agreement"
    )
  }
}

/**
 * Provider-call-only state machine. It deliberately has no database imports in
 * its dependencies so its ordering and fail-closed behaviour can be tested
 * with mocks. The caller reserves the durable operation only when the initial
 * exact read proves that a provider write is still required.
 */
export async function runCanonicalProviderManagedBookingPlanCancellation<
  TReservation extends { idempotencyKey: string },
>(input: {
  identity: Pick<
    ProviderManagedBookingPlanCancellationIdentity,
    "externalSubscriptionId" | "currentPeriodStart" | "currentPeriodEnd"
  >
  retrieve: () => Promise<ProviderSubscriptionResult>
  reserve: () => Promise<TReservation>
  cancelAtPeriodEnd?: (
    idempotencyKey: string
  ) => Promise<ProviderSubscriptionResult>
}): Promise<CanonicalProviderManagedCancellationResult<TReservation>> {
  let before: ProviderSubscriptionResult
  try {
    before = await input.retrieve()
  } catch (error) {
    throw new CanonicalProviderManagedCancellationError(
      "CANONICAL_READ_BEFORE_FAILED",
      false,
      error instanceof Error
        ? error.message
        : "Provider subscription could not be read before cancellation"
    )
  }
  try {
    assertProviderManagedBookingPlanCancellationResultIdentity(
      input.identity,
      before
    )
  } catch (error) {
    throw new CanonicalProviderManagedCancellationError(
      "CANONICAL_IDENTITY_BEFORE_MISMATCH",
      false,
      error instanceof Error ? error.message : "Provider identity did not match"
    )
  }
  if (providerManagedBookingPlanCancellationConfirmed(before)) {
    return {
      result: before,
      reservation: null,
      providerWriteAttempted: false,
      providerActionError: null,
    }
  }
  if (!input.cancelAtPeriodEnd) {
    throw new CanonicalProviderManagedCancellationError(
      "CANONICAL_CANCELLATION_ACTION_UNSUPPORTED",
      false,
      "This provider cannot cancel a subscription at the end of its billing period"
    )
  }

  const reservation = await input.reserve()
  let providerActionError: string | null = null
  let providerActionIdentityError: string | null = null
  try {
    // This response is intentionally not accepted as final proof. A second
    // exact retrieve below must independently confirm the target state.
    const actionResult = await input.cancelAtPeriodEnd(reservation.idempotencyKey)
    try {
      assertProviderManagedBookingPlanCancellationResultIdentity(
        input.identity,
        actionResult
      )
    } catch (error) {
      providerActionIdentityError =
        error instanceof Error
          ? error.message
          : "Provider cancellation response identity did not match"
    }
  } catch (error) {
    providerActionError =
      error instanceof Error
        ? error.message
        : "Provider cancellation request returned an uncertain outcome"
  }

  let after: ProviderSubscriptionResult
  try {
    after = await input.retrieve()
  } catch (error) {
    throw new CanonicalProviderManagedCancellationError(
      "CANONICAL_READ_AFTER_FAILED",
      true,
      error instanceof Error
        ? error.message
        : "Provider subscription could not be read after cancellation"
    )
  }
  try {
    assertProviderManagedBookingPlanCancellationResultIdentity(
      input.identity,
      after
    )
  } catch (error) {
    throw new CanonicalProviderManagedCancellationError(
      "CANONICAL_IDENTITY_AFTER_MISMATCH",
      true,
      error instanceof Error ? error.message : "Provider identity did not match"
    )
  }
  if (providerActionIdentityError) {
    throw new CanonicalProviderManagedCancellationError(
      "PROVIDER_CANCELLATION_RESPONSE_IDENTITY_MISMATCH",
      true,
      providerActionIdentityError
    )
  }
  if (!providerManagedBookingPlanCancellationConfirmed(after)) {
    throw new CanonicalProviderManagedCancellationError(
      "CANONICAL_CANCELLATION_NOT_CONFIRMED",
      true,
      providerActionError
        ? `Provider cancellation could not be confirmed: ${providerActionError}`
        : "Provider did not confirm cancellation at period end"
    )
  }
  return {
    result: after,
    reservation,
    providerWriteAttempted: true,
    providerActionError,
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

function cancellationError(
  code: ProviderBookingPlanSubscriptionCancellationError["code"],
  message: string
): never {
  throw new ProviderBookingPlanSubscriptionCancellationError(code, message)
}

async function loadProviderManagedBookingPlanCancellationSnapshot(input: {
  planId: string
  agreementId: string
  studioId: string
  clientId: string
}) {
  const agreements = await db.providerBillingAgreement.findMany({
    where: {
      clientBookingPlanId: input.planId,
      studioId: input.studioId,
      clientBookingPlan: {
        id: input.planId,
        studioId: input.studioId,
        clientId: input.clientId,
        kind: "MEMBERSHIP",
      },
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    include: {
      clientBookingPlan: true,
      providerAccount: true,
      providerCustomer: true,
    },
  })
  if (agreements.length === 0) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_NOT_FOUND",
      "Provider-managed membership was not found"
    )
  }
  const authority = resolveSingleProviderBillingAuthority(agreements)
  if (
    authority.kind !== "EXACT" ||
    authority.authority.id !== input.agreementId
  ) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Membership does not have exactly one verified current billing authority"
    )
  }
  const agreement = authority.authority
  if (!agreement.clientBookingPlan) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Provider-managed membership parent identity is incomplete"
    )
  }
  const plan = agreement.clientBookingPlan
  if (
    agreement.billingMode !== "PROVIDER_MANAGED" ||
    !agreement.externalSubscriptionId ||
    agreement.vaultSubscriberId ||
    agreement.vaultBundleSubscriptionId ||
    agreement.providerAccount.studioId !== input.studioId ||
    agreement.providerAccount.ownership !== "STUDIO_OWNED" ||
    agreement.providerCustomer.providerAccountId !== agreement.providerAccountId ||
    agreement.providerCustomer.studioId !== input.studioId ||
    agreement.providerCustomer.clientId !== input.clientId ||
    plan.stripeProcessor !== "PROVIDER_NEUTRAL" ||
    plan.stripeSubscriptionId
  ) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Provider-managed membership identity is incomplete or inconsistent"
    )
  }
  if (providerTransitionMode(agreement.providerAccount.metadata) === "ACCOUNT_LOST") {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_ACCOUNT_LOST",
      "The original provider account is marked lost; no cancellation was reported"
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
      credentialVersion: {
        select: { id: true, providerAccountId: true },
      },
    },
  })
  if (
    !creationOperation?.credentialVersion ||
    creationOperation.credentialVersion.providerAccountId !==
      agreement.providerAccountId ||
    (creationOperation.providerResourceId &&
      creationOperation.providerResourceId !== agreement.externalSubscriptionId)
  ) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_CREDENTIAL_UNAVAILABLE",
      "The original provider subscription credential was not recorded exactly"
    )
  }
  return {
    agreement,
    plan,
    credentialVersionId: creationOperation.credentialVersion.id,
    creationOperationId: creationOperation.id,
  }
}

type ProviderManagedBookingPlanCancellationSnapshot = Awaited<
  ReturnType<typeof loadProviderManagedBookingPlanCancellationSnapshot>
>

function snapshotIdentity(
  snapshot: ProviderManagedBookingPlanCancellationSnapshot
): ProviderManagedBookingPlanCancellationIdentity {
  return {
    planId: snapshot.plan.id,
    studioId: snapshot.agreement.studioId,
    clientId: snapshot.plan.clientId,
    agreementId: snapshot.agreement.id,
    agreementVersion: snapshot.agreement.version,
    providerAccountId: snapshot.agreement.providerAccountId,
    externalMerchantAccountId:
      snapshot.agreement.providerAccount.externalMerchantAccountId,
    externalSubscriptionId: snapshot.agreement.externalSubscriptionId as string,
    credentialVersionId: snapshot.credentialVersionId,
    currentPeriodStart: snapshot.agreement.currentPeriodStart,
    currentPeriodEnd: snapshot.agreement.currentPeriodEnd,
  }
}

async function lockProviderManagedBookingPlanCancellation(
  tx: Prisma.TransactionClient,
  snapshot: ProviderManagedBookingPlanCancellationSnapshot
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${snapshot.plan.id} AND "studioId" = ${snapshot.agreement.studioId} AND "clientId" = ${snapshot.plan.clientId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "clientBookingPlanId" = ${snapshot.plan.id} AND "studioId" = ${snapshot.agreement.studioId} FOR UPDATE`
  )
  const agreements = await tx.providerBillingAgreement.findMany({
    where: {
      clientBookingPlanId: snapshot.plan.id,
      studioId: snapshot.agreement.studioId,
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    include: {
      clientBookingPlan: true,
      providerAccount: true,
      providerCustomer: true,
    },
  })
  const authority = resolveSingleProviderBillingAuthority(agreements)
  const agreement =
    authority.kind === "EXACT" ? authority.authority : null
  const creationOperation = await tx.paymentOperation.findFirst({
    where: {
      id: snapshot.creationOperationId,
      providerBillingAgreementId: snapshot.agreement.id,
      providerAccountId: snapshot.agreement.providerAccountId,
      credentialVersionId: snapshot.credentialVersionId,
      type: "CREATE_SUBSCRIPTION",
      status: "SUCCEEDED",
    },
    include: {
      credentialVersion: {
        select: { id: true, providerAccountId: true },
      },
    },
  })
  const plan = agreement?.clientBookingPlan
  if (
    !agreement ||
    !plan ||
    agreement.id !== snapshot.agreement.id ||
    agreement.version !== snapshot.agreement.version ||
    agreement.billingMode !== "PROVIDER_MANAGED" ||
    agreement.providerAccountId !== snapshot.agreement.providerAccountId ||
    agreement.externalSubscriptionId !== snapshot.agreement.externalSubscriptionId ||
    !sameInstant(
      agreement.currentPeriodStart,
      snapshot.agreement.currentPeriodStart
    ) ||
    !sameInstant(agreement.currentPeriodEnd, snapshot.agreement.currentPeriodEnd) ||
    agreement.vaultSubscriberId ||
    agreement.vaultBundleSubscriptionId ||
    agreement.providerAccount.studioId !== snapshot.agreement.studioId ||
    agreement.providerAccount.externalMerchantAccountId !==
      snapshot.agreement.providerAccount.externalMerchantAccountId ||
    agreement.providerCustomer.providerAccountId !== agreement.providerAccountId ||
    agreement.providerCustomer.clientId !== snapshot.plan.clientId ||
    plan.id !== snapshot.plan.id ||
    plan.studioId !== snapshot.plan.studioId ||
    plan.clientId !== snapshot.plan.clientId ||
    plan.kind !== "MEMBERSHIP" ||
    plan.stripeProcessor !== "PROVIDER_NEUTRAL" ||
    plan.stripeSubscriptionId ||
    !creationOperation?.credentialVersion ||
    creationOperation.credentialVersion.providerAccountId !==
      agreement.providerAccountId
  ) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Provider-managed membership identity changed during cancellation"
    )
  }
  if (providerTransitionMode(agreement.providerAccount.metadata) === "ACCOUNT_LOST") {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_ACCOUNT_LOST",
      "The original provider account was lost before cancellation completed"
    )
  }
  return { agreement, plan }
}

function operationPrefix(snapshot: ProviderManagedBookingPlanCancellationSnapshot) {
  return `booking-plan-subscription-cancel:${snapshot.agreement.id}:`
}

function operationFingerprint(
  snapshot: ProviderManagedBookingPlanCancellationSnapshot,
  sequence: number
) {
  const identity = snapshotIdentity(snapshot)
  return createHash("sha256")
    .update(JSON.stringify({ version: 1, ...identity, sequence }))
    .digest("hex")
}

function operationIdempotencyKey(operationKey: string) {
  return `current_${createHash("sha256").update(operationKey).digest("hex")}`
}

function operationSequence(operationKey: string, prefix: string) {
  const sequence = Number(operationKey.slice(prefix.length))
  return Number.isSafeInteger(sequence) && sequence > 0 ? sequence : null
}

async function reserveProviderManagedBookingPlanCancellation(
  snapshot: ProviderManagedBookingPlanCancellationSnapshot,
  now: Date
): Promise<ProviderCancellationReservation> {
  return db.$transaction(async (tx) => {
    const loaded = await lockProviderManagedBookingPlanCancellation(tx, snapshot)
    const prefix = operationPrefix(snapshot)
    let latest = await tx.paymentOperation.findFirst({
      where: {
        providerBillingAgreementId: loaded.agreement.id,
        operationKey: { startsWith: prefix },
        type: "CANCEL_SUBSCRIPTION",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
    if (latest?.status === "IN_PROGRESS") {
      const stillRunning =
        !latest.lastAttemptAt ||
        latest.lastAttemptAt.getTime() >
          now.getTime() - PROVIDER_CANCELLATION_IN_PROGRESS_STALE_MS
      if (stillRunning) {
        cancellationError(
          "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
          "A provider cancellation is already in progress and must be reconciled"
        )
      }
      // The operation lease was abandoned. The exact read immediately before
      // this transaction still showed an uncancelled subscription, so retrying
      // the same provider idempotency key is safer than leaving billing stuck.
      await tx.paymentOperation.update({
        where: { id: latest.id },
        data: {
          status: "RETRYABLE_FAILED",
          completedAt: null,
          lastErrorCode: "PROVIDER_SUBSCRIPTION_STALE_OPERATION_NOT_APPLIED",
          lastErrorMessage:
            "Stale in-progress cancellation was not present in canonical provider state",
        },
      })
      await tx.paymentOperationAttempt.updateMany({
        where: {
          operationId: latest.id,
          attemptNumber: latest.attemptCount,
          status: "IN_PROGRESS",
        },
        data: {
          status: "RETRYABLE_FAILED",
          completedAt: now,
          errorCode: "PROVIDER_SUBSCRIPTION_STALE_OPERATION_NOT_APPLIED",
          errorMessage:
            "Stale in-progress cancellation was not present in canonical provider state",
        },
      })
      latest = { ...latest, status: "RETRYABLE_FAILED" }
    }
    if (latest?.status === "OUTCOME_UNKNOWN") {
      // The exact canonical read immediately before this transaction proved
      // that the earlier uncertain request has not yet reached the target.
      await tx.paymentOperation.update({
        where: { id: latest.id },
        data: {
          status: "RETRYABLE_FAILED",
          completedAt: null,
          lastErrorCode: "PROVIDER_SUBSCRIPTION_ACTION_NOT_APPLIED",
          lastErrorMessage:
            "Canonical provider state did not confirm the previous cancellation",
        },
      })
      await tx.paymentOperationAttempt.updateMany({
        where: {
          operationId: latest.id,
          attemptNumber: latest.attemptCount,
          status: "OUTCOME_UNKNOWN",
        },
        data: {
          status: "RETRYABLE_FAILED",
          completedAt: now,
          errorCode: "PROVIDER_SUBSCRIPTION_ACTION_NOT_APPLIED",
          errorMessage:
            "Canonical provider state did not confirm the previous cancellation",
        },
      })
      latest = { ...latest, status: "RETRYABLE_FAILED" }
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
      cancellationError(
        "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
        "Another provider subscription operation is unresolved"
      )
    }

    let operation =
      latest &&
      (latest.status === "RESERVED" || latest.status === "RETRYABLE_FAILED")
        ? latest
        : null
    if (operation) {
      const sequence = operationSequence(operation.operationKey, prefix)
      if (
        !sequence ||
        operation.providerAccountId !== snapshot.agreement.providerAccountId ||
        operation.credentialVersionId !== snapshot.credentialVersionId ||
        operation.requestFingerprint !== operationFingerprint(snapshot, sequence)
      ) {
        cancellationError(
          "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
          "Retried cancellation is not pinned to the same membership identity"
        )
      }
    } else {
      const sequence =
        (await tx.paymentOperation.count({
          where: {
            providerBillingAgreementId: loaded.agreement.id,
            operationKey: { startsWith: prefix },
            type: "CANCEL_SUBSCRIPTION",
          },
        })) + 1
      const operationKey = `${prefix}${sequence}`
      operation = await tx.paymentOperation.create({
        data: {
          providerAccountId: loaded.agreement.providerAccountId,
          credentialVersionId: snapshot.credentialVersionId,
          providerBillingAgreementId: loaded.agreement.id,
          studioId: loaded.agreement.studioId,
          operationKey,
          type: "CANCEL_SUBSCRIPTION",
          status: "RESERVED",
          requestFingerprint: operationFingerprint(snapshot, sequence),
          idempotencyKey: operationIdempotencyKey(operationKey),
          requestMetadata: {
            version: 1,
            action: "CANCEL_AT_PERIOD_END",
            clientBookingPlanId: loaded.plan.id,
            clientId: loaded.plan.clientId,
            providerAccountId: loaded.agreement.providerAccountId,
            externalSubscriptionId: loaded.agreement.externalSubscriptionId,
          },
        },
      })
    }
    if (!operation.idempotencyKey) {
      cancellationError(
        "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
        "Provider cancellation is missing its pinned idempotency key"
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
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: "IN_PROGRESS",
        attemptCount: attemptNumber,
        lastAttemptAt: now,
        completedAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    })
    return {
      operationId: operation.id,
      attemptNumber,
      idempotencyKey: operation.idempotencyKey,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

function providerResultMetadata(
  result: ProviderSubscriptionResult,
  extra?: Prisma.InputJsonObject
): Prisma.InputJsonObject {
  return {
    providerSubscriptionId: result.providerSubscriptionId,
    status: result.status,
    currentPeriodStart: result.currentPeriodStart?.toISOString() || null,
    currentPeriodEnd: result.currentPeriodEnd?.toISOString() || null,
    cancelAtPeriodEnd: result.cancelAtPeriodEnd,
    canonicalProviderConfirmation: true,
    ...extra,
  }
}

async function applyCanonicalCancellation(
  tx: Prisma.TransactionClient,
  input: {
    loaded: Awaited<ReturnType<typeof lockProviderManagedBookingPlanCancellation>>
    result: ProviderSubscriptionResult
    now: Date
  }
) {
  if (!providerManagedBookingPlanCancellationConfirmed(input.result)) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_ACTION_NOT_CONFIRMED",
      "Provider did not confirm cancellation at period end"
    )
  }
  const providerEnded =
    input.result.status === "CANCELED" || input.result.status === "ENDED"
  await tx.providerBillingAgreement.update({
    where: { id: input.loaded.agreement.id },
    data: {
      status: providerEnded
        ? "CANCELED"
        : input.loaded.agreement.status === "BROKEN"
          ? "BROKEN"
          : "ACTIVE",
      cancelAtPeriodEnd: true,
      canceledAt: input.loaded.agreement.canceledAt || input.now,
    },
  })
}

async function finalizeCanonicalCancellationWithoutProviderWrite(input: {
  snapshot: ProviderManagedBookingPlanCancellationSnapshot
  result: ProviderSubscriptionResult
  now: Date
}) {
  return db.$transaction(async (tx) => {
    const loaded = await lockProviderManagedBookingPlanCancellation(
      tx,
      input.snapshot
    )
    assertProviderManagedBookingPlanCancellationResultIdentity(
      snapshotIdentity(input.snapshot),
      input.result
    )
    const prefix = operationPrefix(input.snapshot)
    let operation = await tx.paymentOperation.findFirst({
      where: {
        providerBillingAgreementId: loaded.agreement.id,
        operationKey: { startsWith: prefix },
        type: "CANCEL_SUBSCRIPTION",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
    if (
      operation &&
      (operation.providerAccountId !== loaded.agreement.providerAccountId ||
        operation.credentialVersionId !== input.snapshot.credentialVersionId)
    ) {
      cancellationError(
        "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
        "Existing cancellation is pinned to a different provider identity"
      )
    }
    const metadata = providerResultMetadata(input.result, {
      canonicalReadBeforeWrite: true,
      recoveredOutcomeUnknown: operation?.status === "OUTCOME_UNKNOWN",
    })
    if (operation?.status === "SUCCEEDED") {
      await applyCanonicalCancellation(tx, {
        loaded,
        result: input.result,
        now: input.now,
      })
      return {
        alreadyApplied: true as const,
        accessUntil:
          loaded.agreement.currentPeriodEnd ||
          loaded.plan.currentIntervalEnd ||
          loaded.plan.nextChargeAt,
      }
    }
    if (!operation || operation.status === "TERMINAL_FAILED" || operation.status === "CANCELED") {
      const sequence =
        (await tx.paymentOperation.count({
          where: {
            providerBillingAgreementId: loaded.agreement.id,
            operationKey: { startsWith: prefix },
            type: "CANCEL_SUBSCRIPTION",
          },
        })) + 1
      const operationKey = `${prefix}${sequence}`
      operation = await tx.paymentOperation.create({
        data: {
          providerAccountId: loaded.agreement.providerAccountId,
          credentialVersionId: input.snapshot.credentialVersionId,
          providerBillingAgreementId: loaded.agreement.id,
          studioId: loaded.agreement.studioId,
          operationKey,
          type: "CANCEL_SUBSCRIPTION",
          status: "SUCCEEDED",
          requestFingerprint: operationFingerprint(input.snapshot, sequence),
          idempotencyKey: operationIdempotencyKey(operationKey),
          attemptCount: 1,
          lastAttemptAt: input.now,
          completedAt: input.now,
          providerResourceId: input.result.providerSubscriptionId,
          requestMetadata: {
            version: 1,
            action: "CANCEL_AT_PERIOD_END",
            clientBookingPlanId: loaded.plan.id,
            canonicalReadBeforeWrite: true,
          },
          responseMetadata: metadata,
        },
      })
      await tx.paymentOperationAttempt.create({
        data: {
          operationId: operation.id,
          attemptNumber: 1,
          status: "SUCCEEDED",
          completedAt: input.now,
          providerResourceId: input.result.providerSubscriptionId,
          responseMetadata: metadata,
        },
      })
    } else {
      await tx.paymentOperation.update({
        where: { id: operation.id },
        data: {
          status: "SUCCEEDED",
          completedAt: input.now,
          providerResourceId: input.result.providerSubscriptionId,
          lastErrorCode: null,
          lastErrorMessage: null,
          responseMetadata: metadata,
        },
      })
      await tx.paymentOperationAttempt.updateMany({
        where: {
          operationId: operation.id,
          attemptNumber: operation.attemptCount,
          status: { not: "SUCCEEDED" },
        },
        data: {
          status: "SUCCEEDED",
          completedAt: input.now,
          providerResourceId: input.result.providerSubscriptionId,
          errorCode: null,
          errorMessage: null,
          responseMetadata: metadata,
        },
      })
    }
    await applyCanonicalCancellation(tx, {
      loaded,
      result: input.result,
      now: input.now,
    })
    return {
      alreadyApplied: true as const,
      accessUntil:
        loaded.agreement.currentPeriodEnd ||
        loaded.plan.currentIntervalEnd ||
        loaded.plan.nextChargeAt,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function finalizeClaimedCanonicalCancellation(input: {
  snapshot: ProviderManagedBookingPlanCancellationSnapshot
  reservation: ProviderCancellationReservation
  result: ProviderSubscriptionResult
  providerActionError: string | null
  now: Date
}) {
  return db.$transaction(async (tx) => {
    const loaded = await lockProviderManagedBookingPlanCancellation(
      tx,
      input.snapshot
    )
    assertProviderManagedBookingPlanCancellationResultIdentity(
      snapshotIdentity(input.snapshot),
      input.result
    )
    const operation = await tx.paymentOperation.findFirst({
      where: {
        id: input.reservation.operationId,
        providerBillingAgreementId: loaded.agreement.id,
        providerAccountId: loaded.agreement.providerAccountId,
        credentialVersionId: input.snapshot.credentialVersionId,
        type: "CANCEL_SUBSCRIPTION",
      },
    })
    if (!operation || operation.status !== "IN_PROGRESS") {
      cancellationError(
        "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
        "Provider cancellation no longer owns the exact in-flight operation"
      )
    }
    const metadata = providerResultMetadata(input.result, {
      canonicalReadAfterWrite: true,
      recoveredAfterProviderActionError: Boolean(input.providerActionError),
      providerActionError: input.providerActionError?.slice(0, 500) || null,
    })
    await applyCanonicalCancellation(tx, {
      loaded,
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
        responseMetadata: metadata,
      },
    })
    await tx.paymentOperationAttempt.update({
      where: {
        operationId_attemptNumber: {
          operationId: operation.id,
          attemptNumber: input.reservation.attemptNumber,
        },
      },
      data: {
        status: "SUCCEEDED",
        completedAt: input.now,
        providerResourceId: input.result.providerSubscriptionId,
        responseMetadata: metadata,
      },
    })
    return {
      alreadyApplied: false as const,
      accessUntil:
        loaded.agreement.currentPeriodEnd ||
        loaded.plan.currentIntervalEnd ||
        loaded.plan.nextChargeAt,
    }
  }, { maxWait: 10_000, timeout: 30_000 })
}

async function recordProviderManagedCancellationFailure(input: {
  reservation: ProviderCancellationReservation
  status: Extract<
    PaymentOperationStatus,
    "RETRYABLE_FAILED" | "TERMINAL_FAILED" | "OUTCOME_UNKNOWN"
  >
  code: string
  message: string
}) {
  const completedAt =
    input.status === "RETRYABLE_FAILED" ? null : new Date()
  await db.$transaction(async (tx) => {
    const operation = await tx.paymentOperation.findUnique({
      where: { id: input.reservation.operationId },
    })
    if (!operation || operation.status !== "IN_PROGRESS") return
    await tx.paymentOperation.update({
      where: { id: operation.id },
      data: {
        status: input.status,
        completedAt,
        lastErrorCode: input.code,
        lastErrorMessage: input.message.slice(0, 500),
      },
    })
    await tx.paymentOperationAttempt.update({
      where: {
        operationId_attemptNumber: {
          operationId: operation.id,
          attemptNumber: input.reservation.attemptNumber,
        },
      },
      data: {
        status: input.status,
        completedAt: completedAt || new Date(),
        errorCode: input.code,
        errorMessage: input.message.slice(0, 500),
      },
    })
  })
}

async function resolvePinnedProviderExecution(
  snapshot: ProviderManagedBookingPlanCancellationSnapshot,
  now: Date
) {
  let execution
  try {
    // Existing subscriptions must remain manageable after their account has
    // been retired for new sales, so this pinned action does not route through
    // the studio's current location route or require acceptsNewPayments.
    execution = await getPaymentProviderExecutionResolver().resolve({
      providerAccountId: snapshot.agreement.providerAccountId,
      credentialVersionId: snapshot.credentialVersionId,
      expectedStudioId: snapshot.agreement.studioId,
      locationId: null,
      purpose: "PINNED_OPERATION",
      now,
    })
  } catch (error) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_CREDENTIAL_UNAVAILABLE",
      error instanceof Error
        ? error.message
        : "The original provider subscription credential is unavailable"
    )
  }
  if (
    execution.credentialVersionId !== snapshot.credentialVersionId ||
    execution.context.account.providerAccountId !==
      snapshot.agreement.providerAccountId ||
    execution.context.account.studioId !== snapshot.agreement.studioId ||
    execution.context.account.externalMerchantAccountId !==
      snapshot.agreement.providerAccount.externalMerchantAccountId
  ) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_STATE_CONFLICT",
      "Provider execution is not pinned to the original membership account"
    )
  }
  if (!execution.adapter.retrieveSubscription) {
    cancellationError(
      "PROVIDER_BOOKING_PLAN_ACTION_UNSUPPORTED",
      "This provider cannot canonically verify its subscription state"
    )
  }
  return execution
}

export async function cancelProviderManagedBookingPlanSubscription(input: {
  planId: string
  agreementId: string
  studioId: string
  clientId: string
  now?: Date
}) {
  const now = input.now || new Date()
  const snapshot =
    await loadProviderManagedBookingPlanCancellationSnapshot(input)
  const identity = snapshotIdentity(snapshot)
  const execution = await resolvePinnedProviderExecution(snapshot, now)
  let reservation: ProviderCancellationReservation | null = null
  let canonicalResult: CanonicalProviderManagedCancellationResult<ProviderCancellationReservation>
  try {
    canonicalResult =
      await runCanonicalProviderManagedBookingPlanCancellation({
        identity,
        retrieve: () =>
          execution.adapter.retrieveSubscription!(
            execution.context,
            identity.externalSubscriptionId
          ),
        reserve: async () => {
          reservation =
            await reserveProviderManagedBookingPlanCancellation(snapshot, now)
          return reservation
        },
        cancelAtPeriodEnd:
          execution.adapter.providerSubscriptionLifecycle ===
            "PERIOD_END_CANCEL_RESUME" &&
          execution.adapter.cancelSubscription
            ? (idempotencyKey) =>
                execution.adapter.cancelSubscription!(
                  execution.context,
                  identity.externalSubscriptionId,
                  true,
                  idempotencyKey
                )
            : undefined,
      })
  } catch (error) {
    if (error instanceof CanonicalProviderManagedCancellationError) {
      if (reservation) {
        await recordProviderManagedCancellationFailure({
          reservation,
          status: error.providerWriteAttempted
            ? "OUTCOME_UNKNOWN"
            : "RETRYABLE_FAILED",
          code: error.code,
          message: error.message,
        })
      }
      if (error.providerWriteAttempted) {
        cancellationError(
          "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
          "Provider cancellation is uncertain. No local cancellation success was recorded."
        )
      }
      cancellationError(
        error.code === "CANONICAL_IDENTITY_BEFORE_MISMATCH"
          ? "PROVIDER_BOOKING_PLAN_ACTION_NOT_CONFIRMED"
          : error.code === "CANONICAL_CANCELLATION_ACTION_UNSUPPORTED"
            ? "PROVIDER_BOOKING_PLAN_ACTION_UNSUPPORTED"
            : "PROVIDER_BOOKING_PLAN_CREDENTIAL_UNAVAILABLE",
        error.message
      )
    }
    throw error
  }

  try {
    const committed = canonicalResult.reservation
      ? await finalizeClaimedCanonicalCancellation({
          snapshot,
          reservation: canonicalResult.reservation,
          result: canonicalResult.result,
          providerActionError: canonicalResult.providerActionError,
          now: new Date(),
        })
      : await finalizeCanonicalCancellationWithoutProviderWrite({
          snapshot,
          result: canonicalResult.result,
          now: new Date(),
        })
    return {
      billingMode: "PROVIDER_MANAGED" as const,
      alreadyApplied: committed.alreadyApplied,
      accessUntil: committed.accessUntil,
    }
  } catch (error) {
    if (canonicalResult.reservation) {
      await recordProviderManagedCancellationFailure({
        reservation: canonicalResult.reservation,
        status: "OUTCOME_UNKNOWN",
        code: "PROVIDER_SUBSCRIPTION_RESULT_PERSISTENCE_FAILED",
        message:
          error instanceof Error
            ? error.message
            : "Verified provider cancellation could not be committed safely",
      }).catch(() => undefined)
      cancellationError(
        "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
        "Provider cancellation was confirmed, but no local cancellation success was recorded."
      )
    }
    if (error instanceof ProviderBookingPlanSubscriptionCancellationError) {
      throw error
    }
    cancellationError(
      "PROVIDER_BOOKING_PLAN_ACTION_OUTCOME_UNKNOWN",
      "Provider cancellation was confirmed, but no local cancellation success was recorded."
    )
  }
}
