import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "./db"
import {
  creditGrantPaymentEligibilityWhere,
  decrementClientCredit,
  decrementClientCreditGrant,
  getClientCreditSummary,
  incrementClientCredit,
  isCreditPaymentSnapshotEligible,
  type ClientCreditSummary,
} from "./location-scoped-credits"

const MAX_MANUAL_CREDIT_DELTA = 500
const MAX_OPERATION_ID_LENGTH = 128

export class ManualCreditAdjustmentError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message)
    this.name = "ManualCreditAdjustmentError"
  }
}

export function parseManualCreditDelta(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return null
  if (parsed === 0 || Math.abs(parsed) > MAX_MANUAL_CREDIT_DELTA) return null
  return parsed
}

export function parseManualCreditOperationId(value: unknown) {
  if (typeof value !== "string") return null
  const operationId = value.trim()
  if (!operationId || operationId.length > MAX_OPERATION_ID_LENGTH) return null
  return operationId
}

export async function runSerializableManualCreditTransaction<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>
) {
  const maxAttempts = 3

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await db.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      })
    } catch (error) {
      const retryable =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034"
      if (!retryable || attempt === maxAttempts) throw error
    }
  }

  throw new Error("Failed to serialize manual credit adjustment")
}

function metadataRequestedDelta(metadata: Prisma.JsonValue | null) {
  if (!metadata || Array.isArray(metadata) || typeof metadata !== "object") return null
  const value = metadata.requestedDelta
  return typeof value === "number" && Number.isInteger(value) ? value : null
}

async function findExistingOperation(
  tx: Prisma.TransactionClient,
  input: {
    studioId: string
    clientId: string
    operationId: string
    source: string
  }
) {
  return tx.clientCreditLedger.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      source: input.source,
      metadata: {
        path: ["manualCreditOperationId"],
        equals: input.operationId,
      },
    },
    orderBy: { createdAt: "asc" },
    select: { metadata: true },
  })
}

export async function applyManualCreditAdjustment(
  tx: Prisma.TransactionClient,
  input: {
    studio: {
      id: string
      locationScopedCreditsEnabled: boolean
    }
    clientId: string
    delta: number
    operationId: string
    source: "studio_manual_credit_adjustment" | "teacher_manual_credit_adjustment"
    actor: {
      userId: string
      role: string
      teacherId?: string | null
    }
    location?: { id: string; name: string } | null
  }
): Promise<ClientCreditSummary> {
  const delta = parseManualCreditDelta(input.delta)
  if (delta === null) {
    throw new ManualCreditAdjustmentError("Enter a valid credit amount")
  }
  if (!parseManualCreditOperationId(input.operationId)) {
    throw new ManualCreditAdjustmentError("Invalid manual credit operation id")
  }

  const location = input.location || null
  if (input.studio.locationScopedCreditsEnabled && !location) {
    throw new ManualCreditAdjustmentError("Location is required")
  }
  if (!input.studio.locationScopedCreditsEnabled && location) {
    throw new ManualCreditAdjustmentError(
      "Location credits are not enabled for this studio"
    )
  }

  // The caller runs at SERIALIZABLE isolation and retries serialization
  // failures. Do not lock Client before selecting a purchased grant: refund
  // flows use Payment -> Grant -> balance, and Client -> Payment would invert
  // that global order and can deadlock.
  const existingClient = await tx.client.findFirst({
    where: { id: input.clientId, studioId: input.studio.id },
    select: { id: true },
  })
  if (!existingClient) {
    throw new ManualCreditAdjustmentError("Client not found", 404)
  }

  const existingOperation = await findExistingOperation(tx, {
    studioId: input.studio.id,
    clientId: input.clientId,
    operationId: input.operationId,
    source: input.source,
  })
  if (existingOperation) {
    if (metadataRequestedDelta(existingOperation.metadata) !== delta) {
      throw new ManualCreditAdjustmentError(
        "This manual credit operation id was already used for a different adjustment",
        409
      )
    }
    return getClientCreditSummary(tx, {
      studio: input.studio,
      studioId: input.studio.id,
      clientId: input.clientId,
    })
  }

  const metadata: Prisma.InputJsonObject = {
    manualCreditOperationId: input.operationId,
    requestedDelta: delta,
    adjustedByUserId: input.actor.userId,
    adjustedByRole: input.actor.role,
    ...(input.actor.teacherId ? { adjustedByTeacherId: input.actor.teacherId } : {}),
    ...(location ? { locationName: location.name } : {}),
  }
  const scopeWhere = {
    studioId: input.studio.id,
    clientId: input.clientId,
    ...(location ? { locationId: location.id } : {}),
  }
  const grantHistory = await tx.clientCreditGrant.count({ where: scopeWhere })

  // The first grant-backed write preserves a genuine legacy cache exactly
  // once. Once grant history exists, an old cache must never be materialized
  // again because it can include expired or refunded value.
  if (grantHistory === 0) {
    const legacyCredits = location
      ? Math.max(
          0,
          (
            await tx.clientLocationCreditBalance.findUnique({
              where: {
                clientId_locationId: {
                  clientId: input.clientId,
                  locationId: location.id,
                },
              },
              select: { credits: true },
            })
          )?.credits || 0
        )
      : Math.max(
          0,
          (
            await tx.client.findUniqueOrThrow({
              where: { id: input.clientId },
              select: { credits: true },
            })
          ).credits
        )

    if (legacyCredits > 0) {
      await incrementClientCredit(tx, {
        studio: input.studio,
        studioId: input.studio.id,
        clientId: input.clientId,
        locationId: location?.id,
        amount: legacyCredits,
        reconcileFastBalanceWithGrants: true,
        ledger: {
          reason: location
            ? `Legacy ${location.name} credit balance converted: +${legacyCredits}`
            : `Legacy credit balance converted: +${legacyCredits}`,
          source: `${input.source}_migration`,
          metadata: {
            ...metadata,
            migratedLegacyCredits: legacyCredits,
          },
        },
        grant: {
          kind: ClientCreditGrantKind.LEGACY,
          title: location ? `Legacy ${location.name} credit balance` : "Legacy credit balance",
          metadata: {
            ...metadata,
            migratedLegacyCredits: legacyCredits,
          },
        },
      })
    }
  }

  const locationSuffix = location ? ` ${location.name}` : ""
  if (delta > 0) {
    await incrementClientCredit(tx, {
      studio: input.studio,
      studioId: input.studio.id,
      clientId: input.clientId,
      locationId: location?.id,
      amount: delta,
      reconcileFastBalanceWithGrants: true,
      ledger: {
        reason: `Manual credit adjustment: +${delta}${locationSuffix}`,
        source: input.source,
        metadata,
      },
      grant: {
        kind: ClientCreditGrantKind.MANUAL,
        title: location
          ? `Manual ${location.name} credit adjustment`
          : "Manual credit adjustment",
        metadata,
      },
    })
  } else {
    const amountToRemove = Math.abs(delta)
    let plannedGrantIds: string[] | null = null

    if (grantHistory > 0) {
      const now = new Date()
      const candidates = await tx.clientCreditGrant.findMany({
        where: {
          ...scopeWhere,
          status: "ACTIVE",
          remainingCredits: { gt: 0 },
          startsAt: { lte: now },
          AND: [
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
            creditGrantPaymentEligibilityWhere(),
          ],
        },
        orderBy: [{ expiresAt: "asc" }, { grantedAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          paymentId: true,
          remainingCredits: true,
          payment: {
            select: {
              amount: true,
              currency: true,
              status: true,
              refunds: {
                select: { amountMinor: true, currency: true, status: true },
              },
            },
          },
        },
      })
      plannedGrantIds = []
      for (const candidate of candidates) {
        if (!isCreditPaymentSnapshotEligible(candidate.payment)) continue
        const remainingNeeded = amountToRemove - plannedGrantIds.length
        if (remainingNeeded <= 0) break
        const units = Math.min(candidate.remainingCredits, remainingNeeded)
        for (let index = 0; index < units; index += 1) {
          plannedGrantIds.push(candidate.id)
        }
      }
      if (plannedGrantIds.length !== amountToRemove) {
        throw new ManualCreditAdjustmentError(
          location
            ? `Not enough ${location.name} credits to remove ${amountToRemove}`
            : `Not enough credits to remove ${amountToRemove}`
        )
      }

      // Lock every source Payment and Grant before the first debit updates the
      // client's cached balance. This preserves Payment -> Grant -> Client even
      // when one bulk adjustment spans several purchased grants.
      const selectedIds = new Set(plannedGrantIds)
      const selectedCandidates = candidates.filter((candidate) => selectedIds.has(candidate.id))
      const paymentIds = Array.from(
        new Set(
          selectedCandidates
            .map((candidate) => candidate.paymentId)
            .filter((paymentId): paymentId is string => Boolean(paymentId))
        )
      ).sort()
      for (const paymentId of paymentIds) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
        )
      }
      for (const grantId of Array.from(selectedIds).sort()) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE id = ${grantId} FOR UPDATE`
        )
      }
    }

    for (let adjustmentIndex = 0; adjustmentIndex < amountToRemove; adjustmentIndex += 1) {
      const ledger = {
        reason: `Manual credit adjustment: -1${locationSuffix}`,
        source: input.source,
        metadata: {
          ...metadata,
          adjustmentIndex,
          adjustmentBatchSize: amountToRemove,
        },
      }
      const debit = plannedGrantIds
        ? await decrementClientCreditGrant(tx, {
            studio: input.studio,
            studioId: input.studio.id,
            clientId: input.clientId,
            locationId: location?.id,
            grantId: plannedGrantIds[adjustmentIndex],
            reconcileFastBalanceWithGrants: true,
            ledger,
          })
        : await decrementClientCredit(tx, {
        studio: input.studio,
        studioId: input.studio.id,
        clientId: input.clientId,
        locationId: location?.id,
        reconcileFastBalanceWithGrants: true,
            ledger,
          })
      if (!debit.ok) {
        throw new ManualCreditAdjustmentError(
          location
            ? `Not enough ${location.name} credits to remove ${amountToRemove}`
            : `Not enough credits to remove ${amountToRemove}`
        )
      }
    }
  }

  return getClientCreditSummary(tx, {
    studio: input.studio,
    studioId: input.studio.id,
    clientId: input.clientId,
  })
}
