export const LOCAL_AUTHORITY_ACTIVATION_REQUIRED =
  "LOCAL_AUTHORITY_ACTIVATION_REQUIRED" as const
export const LOCAL_AUTHORITY_ACTIVATION_REVIEW_REQUIRED =
  "LOCAL_AUTHORITY_ACTIVATION_REVIEW_REQUIRED" as const

export const LOCAL_AUTHORITY_ACTIVATION_RETRY_DELAY_MS = 60 * 1000
export const AGED_SETUP_CANONICAL_READ_DELAY_MS = 30 * 60 * 1000

export type SetupAuthorityRecoveryTarget = "PLAN" | "VAULT"

type SetupRecoveryOperation = Readonly<{
  id: string
  type: string
  status: string
  studioId: string
  providerAccountId: string
  credentialVersionId: string | null
  providerResourceId: string | null
  lastErrorCode?: string | null
  requestMetadata: unknown
  responseMetadata?: unknown
  updatedAt?: Date
}>

export type SetupRecoveryRequestIdentity = Readonly<{
  target: SetupAuthorityRecoveryTarget
  operationId: string
  studioId: string
  clientId: string
  parentId: string
  oldAgreementId: string
  oldAgreementVersion: number | null
  oldAgreementStatus: string | null
  oldProviderAccountId: string | null
  recoveryKind: "STANDARD" | "ACCOUNT_LOSS" | null
  providerAccountId: string
  credentialVersionId: string
  providerSetupId: string
  externalCustomerId: string
  setupRouteId: string
  offSessionRouteId: string
  environment: "SANDBOX" | "LIVE"
  consentVersion: number
  consentTextHash: string
  consentSource:
    | "web_account_payment_recovery"
    | "web_vault_payment_recovery"
  consentedAt: Date
  termsUrl: string
}>

export type CanonicalSetupAuthorityEvidence = SetupRecoveryRequestIdentity &
  Readonly<{
    provider: string
    accountScopeId: string
    externalPaymentMethodId: string
    externalMandateId: string
    methodType: string
    methodBrand: string | null
    methodLast4: string | null
    methodExpiryMonth: number | null
    methodExpiryYear: number | null
    methodStatus: "ACTIVE"
    methodReusable: true
  }>

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function exactReference(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  if (!normalized || normalized !== value || normalized.length > 255) {
    return null
  }
  if (/\p{Cc}/u.test(normalized)) return null
  return normalized
}

function nullableShortText(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== "string" || value.length > 64 || /\p{Cc}/u.test(value)) {
    return undefined
  }
  return value
}

function exactDate(value: unknown): Date | null {
  if (typeof value !== "string") return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime()) || date.toISOString() !== value) return null
  return date
}

export function localAuthorityActivationMarker(now: Date) {
  return {
    nextRetryAt: new Date(
      now.getTime() + LOCAL_AUTHORITY_ACTIVATION_RETRY_DELAY_MS
    ),
    lastErrorCode: LOCAL_AUTHORITY_ACTIVATION_REQUIRED,
    lastErrorMessage:
      "The processor setup succeeded and its exact local recurring authority still needs activation.",
  } as const
}

export function parseSetupRecoveryRequestIdentity(
  operation: SetupRecoveryOperation
): SetupRecoveryRequestIdentity | null {
  if (
    operation.type !== "SETUP_PAYMENT_METHOD" ||
    !operation.credentialVersionId ||
    !operation.providerResourceId
  ) {
    return null
  }
  const request = record(operation.requestMetadata)
  if (!request) return null
  const providerAccountId = exactReference(request.providerAccountId)
  const externalCustomerId = exactReference(request.externalCustomerId)
  const setupRouteId = exactReference(request.setupRouteId)
  const offSessionRouteId = exactReference(request.offSessionRouteId)
  const studioId = exactReference(request.studioId)
  const clientId = exactReference(request.clientId)
  const oldAgreementId = exactReference(request.oldAgreementId)
  const consentTextHash = exactReference(request.consentTextHash)
  const consentedAt = exactDate(request.consentedAt)
  const termsUrl = exactReference(request.termsUrl)
  const environment = request.environment
  if (
    studioId !== operation.studioId ||
    providerAccountId !== operation.providerAccountId ||
    !externalCustomerId ||
    !setupRouteId ||
    !offSessionRouteId ||
    setupRouteId === offSessionRouteId ||
    !clientId ||
    !oldAgreementId ||
    !consentTextHash ||
    !consentedAt ||
    !termsUrl ||
    (environment !== "SANDBOX" && environment !== "LIVE") ||
    request.usage !== "RECURRING" ||
    typeof request.consentVersion !== "number" ||
    !Number.isSafeInteger(request.consentVersion)
  ) {
    return null
  }

  if (request.purpose === "PLAN_PAYMENT_METHOD_REPLACEMENT") {
    const planId = exactReference(request.planId)
    const oldProviderAccountId = exactReference(request.oldProviderAccountId)
    const oldAgreementVersion = request.oldAgreementVersion
    const oldAgreementStatus = exactReference(request.oldAgreementStatus)
    const recoveryKind = request.recoveryKind
    if (
      !planId ||
      !oldProviderAccountId ||
      !Number.isSafeInteger(oldAgreementVersion) ||
      !oldAgreementStatus ||
      (recoveryKind !== "STANDARD" && recoveryKind !== "ACCOUNT_LOSS") ||
      request.routeId !== setupRouteId ||
      request.consentSource !== "web_account_payment_recovery"
    ) {
      return null
    }
    return {
      target: "PLAN",
      operationId: operation.id,
      studioId,
      clientId,
      parentId: planId,
      oldAgreementId,
      oldAgreementVersion: oldAgreementVersion as number,
      oldAgreementStatus,
      oldProviderAccountId,
      recoveryKind,
      providerAccountId,
      credentialVersionId: operation.credentialVersionId,
      providerSetupId: operation.providerResourceId,
      externalCustomerId,
      setupRouteId,
      offSessionRouteId,
      environment,
      consentVersion: request.consentVersion,
      consentTextHash,
      consentSource: "web_account_payment_recovery",
      consentedAt,
      termsUrl,
    }
  }

  if (request.purpose === "VAULT_PAYMENT_METHOD_REPLACEMENT") {
    const vaultSubscriberId = exactReference(request.vaultSubscriberId)
    if (
      !vaultSubscriberId ||
      request.consentSource !== "web_vault_payment_recovery"
    ) {
      return null
    }
    return {
      target: "VAULT",
      operationId: operation.id,
      studioId,
      clientId,
      parentId: vaultSubscriberId,
      oldAgreementId,
      oldAgreementVersion: null,
      oldAgreementStatus: null,
      oldProviderAccountId: null,
      recoveryKind: null,
      providerAccountId,
      credentialVersionId: operation.credentialVersionId,
      providerSetupId: operation.providerResourceId,
      externalCustomerId,
      setupRouteId,
      offSessionRouteId,
      environment,
      consentVersion: request.consentVersion,
      consentTextHash,
      consentSource: "web_vault_payment_recovery",
      consentedAt,
      termsUrl,
    }
  }
  return null
}

export function parseCanonicalSetupAuthorityEvidence(
  operation: SetupRecoveryOperation,
  now = new Date()
): CanonicalSetupAuthorityEvidence | null {
  if (
    operation.status !== "SUCCEEDED" ||
    operation.lastErrorCode !== LOCAL_AUTHORITY_ACTIVATION_REQUIRED
  ) {
    return null
  }
  const identity = parseSetupRecoveryRequestIdentity(operation)
  const response = record(operation.responseMetadata)
  if (!identity || !response) return null

  const provider = exactReference(response.provider)
  const accountScopeId = exactReference(response.accountScopeId)
  const externalPaymentMethodId = exactReference(
    response.providerPaymentMethodId
  )
  const externalMandateId = exactReference(response.providerMandateId)
  const methodType = exactReference(response.methodType)
  const methodBrand = nullableShortText(response.methodBrand)
  const methodLast4 = nullableShortText(response.methodLast4)
  const expiryMonth = response.methodExpiryMonth
  const expiryYear = response.methodExpiryYear
  const expiryIsNull = expiryMonth === null && expiryYear === null
  const expiryIsValid =
    Number.isSafeInteger(expiryMonth) &&
    Number.isSafeInteger(expiryYear) &&
    (expiryMonth as number) >= 1 &&
    (expiryMonth as number) <= 12 &&
    (expiryYear as number) >= 2000 &&
    (expiryYear as number) <= 9999
  const expiryBoundary = expiryIsValid
    ? new Date(Date.UTC(expiryYear as number, expiryMonth as number, 1))
    : null

  if (
    response.canonicalReadVerified !== true ||
    !provider ||
    !accountScopeId ||
    !externalPaymentMethodId ||
    !externalMandateId ||
    !methodType ||
    methodType !== methodType.toUpperCase() ||
    methodBrand === undefined ||
    methodLast4 === undefined ||
    (methodBrand !== null &&
      (!methodBrand ||
        methodBrand !== methodBrand.trim().toLowerCase())) ||
    (methodLast4 !== null &&
      (!methodLast4 ||
        methodLast4 !== methodLast4.trim() ||
        methodLast4.length > 8)) ||
    (!expiryIsNull && !expiryIsValid) ||
    (expiryBoundary !== null && expiryBoundary <= now) ||
    response.providerSetupId !== identity.providerSetupId ||
    response.providerCustomerId !== identity.externalCustomerId ||
    response.providerAccountId !== identity.providerAccountId ||
    response.credentialVersionId !== identity.credentialVersionId ||
    response.setupRouteId !== identity.setupRouteId ||
    response.offSessionRouteId !== identity.offSessionRouteId ||
    response.environment !== identity.environment ||
    response.usage !== "RECURRING" ||
    response.methodStatus !== "ACTIVE" ||
    response.methodReusable !== true ||
    response.consentVersion !== identity.consentVersion ||
    response.consentTextHash !== identity.consentTextHash ||
    response.consentSource !== identity.consentSource ||
    response.consentedAt !== identity.consentedAt.toISOString() ||
    response.termsUrl !== identity.termsUrl ||
    response.activationTarget !== identity.target ||
    response.parentId !== identity.parentId ||
    response.oldAgreementId !== identity.oldAgreementId ||
    response.noChargeCreated !== true
  ) {
    return null
  }
  if (
    identity.target === "PLAN" &&
    (response.oldAgreementVersion !== identity.oldAgreementVersion ||
      response.oldAgreementStatus !== identity.oldAgreementStatus ||
      response.oldProviderAccountId !== identity.oldProviderAccountId ||
      response.recoveryKind !== identity.recoveryKind)
  ) {
    return null
  }

  return {
    ...identity,
    provider,
    accountScopeId,
    externalPaymentMethodId,
    externalMandateId,
    methodType,
    methodBrand,
    methodLast4,
    methodExpiryMonth: expiryIsValid ? (expiryMonth as number) : null,
    methodExpiryYear: expiryIsValid ? (expiryYear as number) : null,
    methodStatus: "ACTIVE",
    methodReusable: true,
  }
}

export type SetupAuthorityRecoveryBatchItem = SetupRecoveryOperation &
  Readonly<{ updatedAt: Date }>

export type SetupAuthorityRecoveryBatchResult = Readonly<{
  scanned: number
  localCandidates: number
  canonicalReadCandidates: number
  activated: number
  reviewed: number
  failed: number
  providerReadsStarted: number
  items: ReadonlyArray<{
    operationId: string
    target: SetupAuthorityRecoveryTarget | "UNKNOWN"
    outcome: "ACTIVATED" | "REVIEW_REQUIRED" | "FAILED"
    reason: string | null
  }>
}>

/**
 * Pure bounded coordinator. SUCCEEDED rows are always dispatched to the
 * local-only callback. The only provider-capable callback is explicitly named
 * `retrieveCanonicalRead`, receives only aged REQUIRES_ACTION rows, and is
 * separately bounded from charge budgets.
 */
export async function runBoundedSetupAuthorityRecovery(input: {
  items: SetupAuthorityRecoveryBatchItem[]
  now: Date
  localLimit: number
  canonicalReadLimit: number
  replayLocal: (identity: SetupRecoveryRequestIdentity) => Promise<void>
  retrieveCanonicalRead: (
    identity: SetupRecoveryRequestIdentity
  ) => Promise<void>
  markReview: (
    operationId: string,
    reason: string
  ) => Promise<void>
}): Promise<SetupAuthorityRecoveryBatchResult> {
  const result = {
    scanned: input.items.length,
    localCandidates: 0,
    canonicalReadCandidates: 0,
    activated: 0,
    reviewed: 0,
    failed: 0,
    providerReadsStarted: 0,
    items: [] as Array<{
      operationId: string
      target: SetupAuthorityRecoveryTarget | "UNKNOWN"
      outcome: "ACTIVATED" | "REVIEW_REQUIRED" | "FAILED"
      reason: string | null
    }>,
  }
  let localRemaining = Math.max(0, Math.floor(input.localLimit))
  let readsRemaining = Math.max(0, Math.floor(input.canonicalReadLimit))

  for (const item of input.items) {
    const identity = parseSetupRecoveryRequestIdentity(item)
    const target = identity?.target || "UNKNOWN"
    if (!identity) {
      await input.markReview(item.id, "SETUP_RECOVERY_IDENTITY_INVALID")
      result.reviewed += 1
      result.items.push({
        operationId: item.id,
        target,
        outcome: "REVIEW_REQUIRED",
        reason: "SETUP_RECOVERY_IDENTITY_INVALID",
      })
      continue
    }

    if (
      item.status === "SUCCEEDED" &&
      item.lastErrorCode === LOCAL_AUTHORITY_ACTIVATION_REQUIRED
    ) {
      result.localCandidates += 1
      if (localRemaining <= 0) continue
      localRemaining -= 1
      try {
        await input.replayLocal(identity)
        result.activated += 1
        result.items.push({
          operationId: item.id,
          target,
          outcome: "ACTIVATED",
          reason: null,
        })
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message.slice(0, 500)
            : "LOCAL_AUTHORITY_ACTIVATION_FAILED"
        await input.markReview(item.id, reason)
        result.failed += 1
        result.items.push({
          operationId: item.id,
          target,
          outcome: "FAILED",
          reason,
        })
      }
      continue
    }

    if (
      item.status === "REQUIRES_ACTION" &&
      item.updatedAt.getTime() + AGED_SETUP_CANONICAL_READ_DELAY_MS <=
        input.now.getTime()
    ) {
      result.canonicalReadCandidates += 1
      if (readsRemaining <= 0) continue
      readsRemaining -= 1
      result.providerReadsStarted += 1
      try {
        await input.retrieveCanonicalRead(identity)
        result.activated += 1
        result.items.push({
          operationId: item.id,
          target,
          outcome: "ACTIVATED",
          reason: null,
        })
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message.slice(0, 500)
            : "CANONICAL_SETUP_READ_FAILED"
        await input.markReview(item.id, reason)
        result.reviewed += 1
        result.items.push({
          operationId: item.id,
          target,
          outcome: "REVIEW_REQUIRED",
          reason,
        })
      }
    }
  }
  return result
}
