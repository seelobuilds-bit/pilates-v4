import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { ProviderCredentialVaultPort } from "./provider-account-service"
import {
  assessProviderAccountRetirement,
  parseProviderAccountRetirementRequest,
  providerAccountRetirementConfirmation,
  providerAccountRetirementExternalRequirements,
  storedProviderAccountRetirement,
  type ProviderAccountRetirementDependencySnapshot,
} from "./provider-account-retirement"
import { storedProviderAccountTransitionMode } from "./provider-switch-operation"

export type ProviderAccountRetirementErrorCode =
  | "INVALID_INPUT"
  | "ACCOUNT_NOT_FOUND"
  | "ACCOUNT_STATE_CONFLICT"
  | "ACCOUNT_DEPENDENCIES_ACTIVE"
  | "LOCAL_CREDENTIAL_REVOCATION_FAILED"
  | "RETIREMENT_ATTEMPT_CONFLICT"

const SAFE_MESSAGES: Readonly<Record<ProviderAccountRetirementErrorCode, string>> = {
  INVALID_INPUT: "The provider account retirement request is invalid.",
  ACCOUNT_NOT_FOUND: "Payment provider account not found.",
  ACCOUNT_STATE_CONFLICT:
    "Only a studio-owned account that completed a planned switch can be permanently retired.",
  ACCOUNT_DEPENDENCIES_ACTIVE:
    "This account still has unresolved payment, refund, dispute, subscription, saved-method, or webhook work.",
  LOCAL_CREDENTIAL_REVOCATION_FAILED:
    "Local credential destruction did not complete. Webhook ingress remains disabled; retry this retirement after the secure vault recovers.",
  RETIREMENT_ATTEMPT_CONFLICT:
    "The retirement state changed while credentials were being destroyed. Review the account before retrying.",
}

const MAX_RETIREMENT_DISPUTE_REVIEW_ITEMS = 100

export class ProviderAccountRetirementError extends Error {
  constructor(
    readonly code: ProviderAccountRetirementErrorCode,
    readonly blockingReasons: readonly string[] = []
  ) {
    super(SAFE_MESSAGES[code])
    this.name = "ProviderAccountRetirementError"
  }
}

const ACCOUNT_SELECT = {
  id: true,
  studioId: true,
  provider: true,
  connectionType: true,
  ownership: true,
  status: true,
  acceptsNewPayments: true,
  metadata: true,
  credentialVersions: {
    orderBy: { version: "desc" as const },
    select: {
      id: true,
      credentialRef: true,
      status: true,
      revokedAt: true,
    },
  },
  webhookEndpoints: {
    select: {
      id: true,
      signingSecretRef: true,
      status: true,
      disabledAt: true,
    },
  },
} as const

type RetirementAccount = Prisma.PaymentProviderAccountGetPayload<{
  select: typeof ACCOUNT_SELECT
}>

type RetirementClient = Pick<
  Prisma.TransactionClient,
  | "paymentProviderAccount"
  | "paymentProviderCredentialVersion"
  | "paymentProviderAccountCapability"
  | "paymentRoute"
  | "payment"
  | "paymentOperation"
  | "providerBillingAgreement"
  | "membershipBillingAttempt"
  | "paymentRefund"
  | "paymentDispute"
  | "providerWebhookEvent"
  | "providerWebhookEndpoint"
  | "providerPaymentMethod"
  | "storedPaymentMandate"
>

function validIdentifier(value: unknown) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 100 &&
    !/\p{Cc}/u.test(value)
  )
}

function jsonObject(value: Prisma.JsonValue | null): Prisma.JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Prisma.JsonObject)
    : {}
}

function retirementMetadata(
  current: Prisma.JsonValue | null,
  retirement: Prisma.InputJsonObject
): Prisma.InputJsonObject {
  return { ...jsonObject(current), providerRetirement: retirement }
}

function existingRetirementMetadata(value: Prisma.JsonValue | null) {
  const object = jsonObject(value)
  const retirement = object.providerRetirement
  return retirement && typeof retirement === "object" && !Array.isArray(retirement)
    ? (retirement as Prisma.JsonObject)
    : {}
}

async function accountForRetirement(
  client: Pick<Prisma.TransactionClient, "paymentProviderAccount">,
  studioId: string,
  accountId: string
) {
  return client.paymentProviderAccount.findFirst({
    where: { id: accountId, studioId },
    select: ACCOUNT_SELECT,
  })
}

async function retirementSnapshot(
  client: RetirementClient,
  providerAccountId: string
): Promise<ProviderAccountRetirementDependencySnapshot> {
  const [
    activeRoutes,
    unsettledPayments,
    openOperations,
    activeBillingAgreements,
    unresolvedBillingAttempts,
    pendingRefunds,
    unresolvedDisputes,
    unresolvedDisputeEvents,
    unresolvedWebhookEvents,
    activeSavedMethods,
    activeMandates,
    activeWebhookEndpoints,
  ] = await Promise.all([
    client.paymentRoute.count({
      where: { providerAccountId, status: "ACTIVE" },
    }),
    client.payment.count({
      where: { providerAccountId, status: { in: ["PENDING", "PROCESSING"] } },
    }),
    client.paymentOperation.count({
      where: {
        providerAccountId,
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
    }),
    client.providerBillingAgreement.count({
      where: {
        providerAccountId,
        status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
      },
    }),
    client.membershipBillingAttempt.count({
      where: {
        providerBillingAgreement: { providerAccountId },
        OR: [
          { status: { in: ["SCHEDULED", "PROCESSING"] } },
          { status: { in: ["FAILED", "SKIPPED"] }, resolvedAt: null },
        ],
      },
    }),
    client.paymentRefund.count({
      where: {
        providerAccountId,
        status: { in: ["REQUESTING", "PENDING", "REQUIRES_ACTION"] },
      },
    }),
    client.paymentDispute.count({
      where: {
        providerAccountId,
        status: { notIn: ["WON", "LOST", "CANCELED"] },
      },
    }),
    client.providerWebhookEvent.count({
      where: {
        providerAccountId,
        status: {
          in: ["RECEIVED", "PROCESSING", "RETRYABLE_FAILED", "DEAD_LETTER"],
        },
        OR: [
          {
            payload: {
              path: ["_current", "resourceType"],
              equals: "DISPUTE",
            },
          },
          {
            eventType: { startsWith: "DISPUTE_", mode: "insensitive" },
          },
        ],
      },
    }),
    client.providerWebhookEvent.count({
      where: {
        providerAccountId,
        status: {
          in: ["RECEIVED", "PROCESSING", "RETRYABLE_FAILED", "DEAD_LETTER"],
        },
      },
    }),
    client.providerPaymentMethod.count({
      where: { providerAccountId, status: "ACTIVE" },
    }),
    client.storedPaymentMandate.count({
      where: { providerAccountId, status: { in: ["PENDING", "ACTIVE"] } },
    }),
    client.providerWebhookEndpoint.count({
      where: {
        providerAccountId,
        status: { in: ["PENDING", "ACTIVE", "ROTATING"] },
      },
    }),
  ])
  return Object.freeze({
    activeRoutes,
    unsettledPayments,
    openOperations,
    activeBillingAgreements,
    unresolvedBillingAttempts,
    pendingRefunds,
    unresolvedDisputes,
    unresolvedDisputeEvents,
    unresolvedWebhookEvents,
    activeSavedMethods,
    activeMandates,
    activeWebhookEndpoints,
  })
}

function assertRetirementAccountState(account: RetirementAccount) {
  if (
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "DISABLED" ||
    account.acceptsNewPayments ||
    storedProviderAccountTransitionMode(account.metadata) !== "PLANNED_SWITCH"
  ) {
    throw new ProviderAccountRetirementError("ACCOUNT_STATE_CONFLICT")
  }
}

function uniqueCredentialRefs(account: RetirementAccount) {
  return Object.freeze(
    [...new Set([
      ...account.credentialVersions.map((credential) => credential.credentialRef),
      ...account.webhookEndpoints.map((endpoint) => endpoint.signingSecretRef),
    ])]
  )
}

export class ProviderAccountRetirementService {
  constructor(
    private readonly database: PrismaClient,
    private readonly vault: ProviderCredentialVaultPort,
    private readonly now: () => Date = () => new Date(),
    private readonly attemptId: () => string = randomUUID
  ) {}

  async preview(studioId: string, accountId: string) {
    if (!validIdentifier(studioId) || !validIdentifier(accountId)) {
      throw new ProviderAccountRetirementError("INVALID_INPUT")
    }
    const account = await accountForRetirement(this.database, studioId, accountId)
    if (!account) throw new ProviderAccountRetirementError("ACCOUNT_NOT_FOUND")
    const [snapshot, disputeItems, unresolvedDisputeEvents] = await Promise.all([
      retirementSnapshot(this.database, account.id),
      this.database.paymentDispute.findMany({
        where: {
          providerAccountId: account.id,
          status: { notIn: ["WON", "LOST", "CANCELED"] },
        },
        orderBy: [{ openedAt: "asc" }, { id: "asc" }],
        take: MAX_RETIREMENT_DISPUTE_REVIEW_ITEMS,
        select: {
          id: true,
          paymentId: true,
          providerDisputeId: true,
          providerPaymentId: true,
          status: true,
          providerStatus: true,
          amountMinor: true,
          currency: true,
          reason: true,
          evidenceDueAt: true,
          openedAt: true,
          lastProviderEventCreatedAt: true,
        },
      }),
      this.database.providerWebhookEvent.findMany({
        where: {
          providerAccountId: account.id,
          status: {
            in: ["RECEIVED", "PROCESSING", "RETRYABLE_FAILED", "DEAD_LETTER"],
          },
          OR: [
            {
              payload: {
                path: ["_current", "resourceType"],
                equals: "DISPUTE",
              },
            },
            {
              eventType: { startsWith: "DISPUTE_", mode: "insensitive" },
            },
          ],
        },
        orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
        take: MAX_RETIREMENT_DISPUTE_REVIEW_ITEMS,
        select: {
          id: true,
          providerEventId: true,
          eventType: true,
          status: true,
          receivedAt: true,
          lastErrorCode: true,
        },
      }),
    ])
    const assessment = assessProviderAccountRetirement(snapshot)
    const retirement = storedProviderAccountRetirement(account.metadata)
    const eligible =
      (account.status === "DISABLED" &&
        account.acceptsNewPayments === false &&
        account.ownership === "STUDIO_OWNED" &&
        account.connectionType !== "LEGACY_CONNECT" &&
        storedProviderAccountTransitionMode(account.metadata) === "PLANNED_SWITCH") ||
      (account.status === "REVOKED" && retirement?.phase === "COMPLETE")
    return Object.freeze({
      accountId: account.id,
      provider: account.provider,
      accountStatus: account.status,
      retirementPhase: retirement?.phase || null,
      eligible,
      requiredConfirmation: providerAccountRetirementConfirmation(account.id),
      dependencySnapshot: snapshot,
      disputeReview: Object.freeze({
        verificationMode: "LOCAL_LEDGER_ONLY_OWNER_ATTESTATION_REQUIRED" as const,
        items: Object.freeze(disputeItems),
        itemsTruncated: snapshot.unresolvedDisputes > disputeItems.length,
        unresolvedInboxItems: Object.freeze(unresolvedDisputeEvents),
        unresolvedInboxItemsTruncated:
          snapshot.unresolvedDisputeEvents > unresolvedDisputeEvents.length,
      }),
      assessment,
      externalCleanup: providerAccountRetirementExternalRequirements({
        provider: account.provider,
        connectionType: account.connectionType,
      }),
    })
  }

  async finalize(input: {
    studioId: string
    userId: string
    accountId: string
    request: unknown
  }) {
    if (
      !validIdentifier(input.studioId) ||
      !validIdentifier(input.userId) ||
      !validIdentifier(input.accountId)
    ) {
      throw new ProviderAccountRetirementError("INVALID_INPUT")
    }
    let request: ReturnType<typeof parseProviderAccountRetirementRequest>
    try {
      request = parseProviderAccountRetirementRequest(input.request, input.accountId)
    } catch {
      throw new ProviderAccountRetirementError("INVALID_INPUT")
    }
    const startedAt = this.now()
    const prepared = await this.database.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.accountId} AND "studioId" = ${input.studioId} FOR UPDATE`
      )
      const account = await accountForRetirement(tx, input.studioId, input.accountId)
      if (!account) throw new ProviderAccountRetirementError("ACCOUNT_NOT_FOUND")
      const storedRetirement = storedProviderAccountRetirement(account.metadata)
      if (
        account.status === "REVOKED" &&
        storedRetirement?.phase === "COMPLETE"
      ) {
        return Object.freeze({
          kind: "ALREADY_COMPLETE" as const,
          accountId: account.id,
          attemptId: storedRetirement.attemptId,
          completedAt: storedRetirement.completedAt!,
        })
      }
      assertRetirementAccountState(account)
      const snapshot = await retirementSnapshot(tx, account.id)
      const assessment = assessProviderAccountRetirement(snapshot)
      if (!assessment.readyForLocalFinalization) {
        throw new ProviderAccountRetirementError(
          "ACCOUNT_DEPENDENCIES_ACTIVE",
          assessment.blockingReasons
        )
      }
      if (storedRetirement?.phase === "COMPLETE") {
        throw new ProviderAccountRetirementError("ACCOUNT_STATE_CONFLICT")
      }
      const attemptId = storedRetirement?.attemptId || this.attemptId()
      await tx.providerWebhookEndpoint.updateMany({
        where: {
          providerAccountId: account.id,
          status: { in: ["PENDING", "ACTIVE", "ROTATING"] },
        },
        data: { status: "DISABLED", disabledAt: startedAt },
      })
      await tx.paymentProviderAccountCapability.updateMany({
        where: { providerAccountId: account.id },
        data: { status: "UNAVAILABLE", verifiedAt: null },
      })
      // Webhook ingestion takes a row-level share lock on its endpoint before
      // inserting an inbox event. Disabling the endpoint above therefore
      // drains any request that had already passed the HTTP lookup. Recheck
      // after that drain so a late inbox event cannot be skipped before local
      // credentials are destroyed.
      const gatedSnapshot = await retirementSnapshot(tx, account.id)
      const gatedAssessment = assessProviderAccountRetirement(gatedSnapshot)
      const gatedBlockingReasons = [
        ...gatedAssessment.blockingReasons,
        ...(gatedSnapshot.activeWebhookEndpoints > 0
          ? (["activeWebhookEndpoints"] as const)
          : []),
      ]
      if (gatedBlockingReasons.length > 0) {
        throw new ProviderAccountRetirementError(
          "ACCOUNT_DEPENDENCIES_ACTIVE",
          gatedBlockingReasons
        )
      }
      await tx.paymentProviderAccount.update({
        where: { id: account.id },
        data: {
          acceptsNewPayments: false,
          metadata: retirementMetadata(account.metadata, {
            phase: "CREDENTIALS_REVOKING",
            attemptId,
            requestedAt: startedAt.toISOString(),
            requestedByUserId: input.userId,
            completedAt: null,
            localWebhookIngressDisabledAt: startedAt.toISOString(),
            externalCleanupVerification:
              "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED",
            providerVerified: false,
            evidenceReference: request.evidenceReference,
            acknowledgements: request.acknowledgements,
            dependencySnapshot: gatedSnapshot,
            deletesFinancialHistory: false,
            deletesSavedMethodLineage: false,
          }),
        },
      })
      return Object.freeze({
        kind: "REVOKE_CREDENTIALS" as const,
        accountId: account.id,
        attemptId,
        credentialRefs: uniqueCredentialRefs(account),
      })
    })

    if (prepared.kind === "ALREADY_COMPLETE") {
      return Object.freeze({
        accountId: prepared.accountId,
        accountStatus: "REVOKED" as const,
        retirementPhase: "COMPLETE" as const,
        completedAt: prepared.completedAt,
        idempotentReplay: true,
        providerVerified: false as const,
        externalCleanupVerification:
          "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED" as const,
        financialHistoryDeleted: false as const,
        savedMethodLineageDeleted: false as const,
      })
    }

    try {
      for (const credentialRef of prepared.credentialRefs) {
        await this.vault.revoke(credentialRef)
      }
    } catch {
      throw new ProviderAccountRetirementError(
        "LOCAL_CREDENTIAL_REVOCATION_FAILED"
      )
    }

    const completedAt = this.now()
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "PaymentProviderAccount" WHERE id = ${input.accountId} AND "studioId" = ${input.studioId} FOR UPDATE`
      )
      const account = await accountForRetirement(tx, input.studioId, input.accountId)
      if (!account) throw new ProviderAccountRetirementError("ACCOUNT_NOT_FOUND")
      const storedRetirement = storedProviderAccountRetirement(account.metadata)
      if (
        account.status === "REVOKED" &&
        storedRetirement?.phase === "COMPLETE"
      ) {
        return Object.freeze({
          accountId: account.id,
          accountStatus: "REVOKED" as const,
          retirementPhase: "COMPLETE" as const,
          completedAt: storedRetirement.completedAt!,
          idempotentReplay: true,
          providerVerified: false as const,
          externalCleanupVerification:
            "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED" as const,
          financialHistoryDeleted: false as const,
          savedMethodLineageDeleted: false as const,
        })
      }
      if (
        account.status !== "DISABLED" ||
        storedRetirement?.phase !== "CREDENTIALS_REVOKING" ||
        storedRetirement.attemptId !== prepared.attemptId
      ) {
        throw new ProviderAccountRetirementError("RETIREMENT_ATTEMPT_CONFLICT")
      }
      const finalSnapshot = await retirementSnapshot(tx, account.id)
      const finalAssessment = assessProviderAccountRetirement(finalSnapshot)
      const finalBlockingReasons = [
        ...finalAssessment.blockingReasons,
        ...(finalSnapshot.activeWebhookEndpoints > 0
          ? (["activeWebhookEndpoints"] as const)
          : []),
      ]
      if (finalBlockingReasons.length > 0) {
        throw new ProviderAccountRetirementError(
          "ACCOUNT_DEPENDENCIES_ACTIVE",
          finalBlockingReasons
        )
      }
      await tx.paymentProviderCredentialVersion.updateMany({
        where: {
          providerAccountId: account.id,
          OR: [{ status: { not: "REVOKED" } }, { revokedAt: null }],
        },
        data: { status: "REVOKED", revokedAt: completedAt },
      })
      await tx.providerWebhookEndpoint.updateMany({
        where: { providerAccountId: account.id, status: { not: "DISABLED" } },
        data: { status: "DISABLED", disabledAt: completedAt },
      })
      await tx.paymentProviderAccountCapability.updateMany({
        where: { providerAccountId: account.id },
        data: { status: "UNAVAILABLE", verifiedAt: null },
      })
      await tx.paymentProviderAccount.update({
        where: { id: account.id },
        data: {
          status: "REVOKED",
          acceptsNewPayments: false,
          metadata: retirementMetadata(account.metadata, {
            ...existingRetirementMetadata(account.metadata),
            phase: "COMPLETE",
            attemptId: prepared.attemptId,
            completedAt: completedAt.toISOString(),
            completedByUserId: input.userId,
            finalDependencySnapshot: finalSnapshot,
            externalCleanupVerification:
              "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED",
            providerVerified: false,
            financialHistoryDeleted: false,
            savedMethodLineageDeleted: false,
          }),
        },
      })
      return Object.freeze({
        accountId: account.id,
        accountStatus: "REVOKED" as const,
        retirementPhase: "COMPLETE" as const,
        completedAt: completedAt.toISOString(),
        idempotentReplay: false,
        providerVerified: false as const,
        externalCleanupVerification:
          "OWNER_ATTESTED_NOT_PROVIDER_VERIFIED" as const,
        financialHistoryDeleted: false as const,
        savedMethodLineageDeleted: false as const,
      })
    })
  }
}
