import { Prisma } from "@prisma/client"

export const NON_TERMINAL_BILLING_AGREEMENT_STATUSES = [
  "PENDING",
  "ACTIVE",
  "PAUSED",
  "BROKEN",
] as const

export function storedMandateSupersessionDecision(input: {
  oldMandateId: string | null
  replacementMandateId: string
  otherNonTerminalAgreementCount: number
}) {
  if (
    !input.oldMandateId ||
    input.oldMandateId === input.replacementMandateId
  ) {
    return "NOT_REQUIRED" as const
  }
  if (
    !Number.isSafeInteger(input.otherNonTerminalAgreementCount) ||
    input.otherNonTerminalAgreementCount < 0
  ) {
    throw new Error("Stored mandate agreement count is invalid")
  }
  return input.otherNonTerminalAgreementCount > 0
    ? ("PRESERVED_SHARED" as const)
    : ("SUPERSEDE" as const)
}

/**
 * A mandate belongs to the customer/account authority, not to one location or
 * subscription. Lock every current reference before deciding whether the old
 * mandate can be terminalized. A location-scoped recovery must preserve it
 * while any other non-terminal agreement still depends on it.
 */
export async function supersedeStoredMandateOnlyWhenUnshared(
  tx: Prisma.TransactionClient,
  input: {
    studioId: string
    clientId: string
    oldAgreementId: string
    oldMandateId: string | null
    replacementMandateId: string
  }
) {
  if (
    !input.oldMandateId ||
    input.oldMandateId === input.replacementMandateId
  ) {
    return "NOT_REQUIRED" as const
  }

  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "StoredPaymentMandate" WHERE id = ${input.oldMandateId} AND "studioId" = ${input.studioId} AND "clientId" = ${input.clientId} FOR UPDATE`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "ProviderBillingAgreement" WHERE "storedPaymentMandateId" = ${input.oldMandateId} ORDER BY id FOR UPDATE`
  )
  const otherNonTerminalAgreementCount =
    await tx.providerBillingAgreement.count({
      where: {
        id: { not: input.oldAgreementId },
        studioId: input.studioId,
        storedPaymentMandateId: input.oldMandateId,
        status: { in: [...NON_TERMINAL_BILLING_AGREEMENT_STATUSES] },
      },
    })
  const decision = storedMandateSupersessionDecision({
    oldMandateId: input.oldMandateId,
    replacementMandateId: input.replacementMandateId,
    otherNonTerminalAgreementCount,
  })
  if (decision !== "SUPERSEDE") return decision

  const updated = await tx.storedPaymentMandate.updateMany({
    where: {
      id: input.oldMandateId,
      studioId: input.studioId,
      clientId: input.clientId,
      status: "ACTIVE",
      supersededById: null,
    },
    data: {
      status: "SUPERSEDED",
      supersededById: input.replacementMandateId,
    },
  })
  return updated.count === 1
    ? ("SUPERSEDED" as const)
    : ("ALREADY_TERMINAL" as const)
}
