import { db } from "@/lib/db"
import { creditChoiceTitle, creditKindLabel } from "@/lib/booking-credit-choice"

// Which pack or membership paid for a booking, read from the credit history the booking wrote
// (one debit per place, each naming the balance it came from).

export type PaidWithSource = { title: string; kind: string; kindLabel: string; places: number }

type LedgerDebit = {
  bookingId: string | null
  clientCreditGrant: { id: string; title: string; kind: string } | null
}

export function summarizePaidWith(debits: readonly LedgerDebit[]): PaidWithSource[] {
  const byGrant = new Map<string, PaidWithSource>()
  for (const debit of debits) {
    const grant = debit.clientCreditGrant
    if (!grant) continue
    const existing = byGrant.get(grant.id)
    if (existing) {
      existing.places += 1
      continue
    }
    byGrant.set(grant.id, {
      title: creditChoiceTitle(grant),
      kind: grant.kind,
      kindLabel: creditKindLabel(grant.kind),
      places: 1,
    })
  }
  return [...byGrant.values()]
}

export function describePaidWith(sources: readonly PaidWithSource[]) {
  if (sources.length === 0) return null
  return sources
    .map((source) => (sources.length > 1 || source.places > 1 ? `${source.title} (${source.places})` : source.title))
    .join(", ")
}

async function loadDebits(bookingIds: readonly string[]) {
  if (bookingIds.length === 0) return []
  return db.clientCreditLedger.findMany({
    where: { bookingId: { in: [...bookingIds] }, delta: { lt: 0 }, clientCreditGrantId: { not: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      bookingId: true,
      clientCreditGrant: { select: { id: true, title: true, kind: true } },
    },
  })
}

/** Everything that paid for a group of places booked together. */
export async function loadBookingPaidWith(bookingIds: readonly string[]) {
  return summarizePaidWith(await loadDebits(bookingIds))
}

/** Booking id → what paid for that one place (only places paid from a balance). */
export async function loadPaidWithByBooking(bookingIds: readonly string[]) {
  const debits = await loadDebits(bookingIds)
  const result = new Map<string, PaidWithSource>()
  for (const debit of debits) {
    if (!debit.bookingId || result.has(debit.bookingId)) continue
    const [source] = summarizePaidWith([debit])
    if (source) result.set(debit.bookingId, source)
  }
  return result
}
