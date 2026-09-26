// "Customers choose which credits pay" (switch "booking.chooseCredits").
// The list is the balances that can pay today, in the automatic order; the first one is suggested.
// The customer's choice pays for as many places as it holds; any other places use the usual order.

export type CreditChoiceGrant = {
  id: string
  kind: string
  title: string
  remainingCredits: number
  expiresAt: Date | null
  locationId: string | null
  clientBookingPlanId?: string | null
}

export type CreditChoiceOption = {
  grantId: string
  title: string
  kind: string
  kindLabel: string
  remainingCredits: number
  expiresAt: string | null
  suggested: boolean
}

const KIND_LABELS: Record<string, string> = {
  PACK: "Class pack",
  MEMBERSHIP: "Membership",
  GIFT: "Gift",
  IMPORT: "Credits",
  MANUAL: "Added by the studio",
  REFUND: "Returned credits",
  LEGACY: "Credits",
}

export function creditKindLabel(kind: string | null | undefined) {
  return (kind && KIND_LABELS[kind]) || "Credits"
}

export function creditChoiceTitle(grant: Pick<CreditChoiceGrant, "title" | "kind">) {
  const title = (grant.title || "").trim()
  return title || creditKindLabel(grant.kind)
}

/** Options are only worth showing when there is a real choice. */
export function buildCreditChoiceOptions(grants: readonly CreditChoiceGrant[]): CreditChoiceOption[] {
  const usable = grants.filter((grant) => grant.remainingCredits > 0)
  if (usable.length < 2) return []
  return usable.map((grant, index) => ({
    grantId: grant.id,
    title: creditChoiceTitle(grant),
    kind: grant.kind,
    kindLabel: creditKindLabel(grant.kind),
    remainingCredits: grant.remainingCredits,
    expiresAt: grant.expiresAt ? grant.expiresAt.toISOString() : null,
    suggested: index === 0,
  }))
}

export function normalizeCreditGrantChoice(value: unknown) {
  if (typeof value !== "string") return null
  const id = value.trim()
  return /^[A-Za-z0-9_-]{6,64}$/.test(id) ? id : null
}

/**
 * Pins the chosen balance to the first places it can pay for. Returns null when the chosen balance
 * can no longer pay (the booking must then stop rather than quietly use another balance).
 */
export function pinChosenCreditGrant(input: {
  seatCount: number
  chosenGrantId: string
  spendableGrants: readonly Pick<CreditChoiceGrant, "id" | "remainingCredits">[]
}): Array<string | null> | null {
  const chosen = input.spendableGrants.find((grant) => grant.id === input.chosenGrantId)
  if (!chosen || chosen.remainingCredits <= 0) return null
  const pinned = Math.min(chosen.remainingCredits, Math.max(0, input.seatCount))
  return Array.from({ length: Math.max(0, input.seatCount) }, (_, index) => (index < pinned ? chosen.id : null))
}

/**
 * Card checkouts freeze which balances pay before the payment starts. This puts the customer's
 * choice first and keeps the automatic order for everything else.
 */
export function preferChosenGrantFirst<T extends { id: string }>(grants: readonly T[], chosenGrantId: string | null) {
  if (!chosenGrantId) return [...grants]
  const chosen = grants.find((grant) => grant.id === chosenGrantId)
  if (!chosen) return null
  return [chosen, ...grants.filter((grant) => grant.id !== chosenGrantId)]
}

export const CREDIT_CHOICE_UNAVAILABLE_MESSAGE =
  "The balance you chose can no longer pay for this booking. Nothing was taken. Refresh and choose again."
