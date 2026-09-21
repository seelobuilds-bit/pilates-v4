import { ClientCreditGrantKind } from "@prisma/client"
import { grantClientCredits } from "@/lib/location-scoped-credits"

// When a booking is cancelled with the credit due back, but the pack or membership
// period it came from has expired since it was booked, the credit cannot return to
// its source. The client gets one fresh credit instead, valid for a limited time.
export const EXPIRED_CREDIT_REPLACEMENT_DAYS = 30
// Contains "cancellation" so cancellation summaries count it as a returned credit.
export const EXPIRED_CREDIT_REPLACEMENT_REASON = "expired_credit_cancellation_replacement"

type CreditTx = Parameters<typeof grantClientCredits>[0]

export function getExpiredCreditReplacementExpiry(now: Date) {
  return new Date(now.getTime() + EXPIRED_CREDIT_REPLACEMENT_DAYS * 24 * 60 * 60 * 1000)
}

export async function grantExpiredCreditReplacement(
  tx: CreditTx,
  input: {
    studio: Parameters<typeof grantClientCredits>[1]["studio"]
    studioId: string
    clientId: string
    locationId: string | null
    bookingId: string
    originalGrantId: string | null
    source: string
    now?: Date
  }
) {
  const now = input.now ?? new Date()

  // One replacement per booking, however many times the cancellation is replayed.
  const existing = await tx.clientCreditLedger.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      bookingId: input.bookingId,
      reason: EXPIRED_CREDIT_REPLACEMENT_REASON,
    },
    select: { id: true },
  })
  if (existing) return { kind: "ALREADY_GRANTED" as const }

  const expiresAt = getExpiredCreditReplacementExpiry(now)
  // Deliberately not linked to the original payment: that payment's own grant and
  // refund accounting must keep seeing exactly the credits it paid for.
  await grantClientCredits(tx, {
    studio: input.studio,
    studioId: input.studioId,
    clientId: input.clientId,
    locationId: input.locationId,
    amount: 1,
    ledger: {
      reason: EXPIRED_CREDIT_REPLACEMENT_REASON,
      source: input.source,
      bookingId: input.bookingId,
    },
    grant: {
      kind: ClientCreditGrantKind.REFUND,
      title: `Replacement credit (valid ${EXPIRED_CREDIT_REPLACEMENT_DAYS} days)`,
      startsAt: now,
      expiresAt,
      metadata: {
        originalBookingId: input.bookingId,
        originalGrantId: input.originalGrantId,
        replacesExpiredGrantCredit: true,
      },
    },
  })

  return { kind: "GRANTED" as const, expiresAt }
}
