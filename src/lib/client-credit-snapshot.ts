import type { ClientCreditSummary } from "@/lib/location-scoped-credits"

export type ClientCreditSnapshot = {
  status: "ready"
  totalUsableCredits: number
  locationScoped: boolean
  locations: Array<{
    locationId: string
    locationName: string
    usableCredits: number
  }>
  calculatedAt: string
}

export function createClientCreditSnapshot(
  summary: ClientCreditSummary,
  calculatedAt = new Date()
): ClientCreditSnapshot {
  return {
    status: "ready",
    totalUsableCredits: Math.max(0, Math.trunc(summary.total)),
    locationScoped: summary.locationScoped,
    locations: summary.balances.map((balance) => ({
      locationId: balance.locationId,
      locationName: balance.locationName,
      usableCredits: Math.max(0, Math.trunc(balance.credits)),
    })),
    calculatedAt: calculatedAt.toISOString(),
  }
}

/**
 * Transitional response fields keep existing app releases working while every
 * surface moves to the same named snapshot. They are derived from the snapshot
 * and must never be populated independently from Client.credits.
 */
export function clientCreditResponseFields(snapshot: ClientCreditSnapshot) {
  return {
    creditSnapshot: snapshot,
    credits: snapshot.totalUsableCredits,
    locationScopedCreditsEnabled: snapshot.locationScoped,
    creditBalances: snapshot.locations.map((location) => ({
      locationId: location.locationId,
      locationName: location.locationName,
      credits: location.usableCredits,
    })),
  }
}
