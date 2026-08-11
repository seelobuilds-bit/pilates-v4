export type ProviderBillingAuthorityRecord = Readonly<{
  id: string
  version: number
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  status:
    | "PENDING"
    | "ACTIVE"
    | "PAUSED"
    | "SUPERSEDED"
    | "CANCELED"
    | "BROKEN"
  externalSubscriptionId: string | null
  cancelAtPeriodEnd: boolean
}>

export type ProviderBillingAuthorityResolution<
  T extends ProviderBillingAuthorityRecord,
> =
  | Readonly<{ kind: "MISSING"; records: readonly T[] }>
  | Readonly<{ kind: "EXACT"; authority: T; records: readonly T[] }>
  | Readonly<{ kind: "TERMINAL_REPLAY"; records: readonly T[] }>
  | Readonly<{
      kind: "AMBIGUOUS"
      authorities: readonly T[]
      records: readonly T[]
    }>

/**
 * Local status can only prove that CURRENT's own scheduler no longer has
 * authority. A provider-managed subscription may remain live remotely after a
 * local SUPERSEDED/BROKEN/PAUSED label, so every non-terminal provider-managed
 * agreement remains a possible charging authority until a canonical provider
 * result records CANCELED.
 */
export function providerBillingAgreementMayStillCharge(
  agreement: ProviderBillingAuthorityRecord
) {
  if (agreement.billingMode === "PROVIDER_MANAGED") {
    return (
      agreement.status !== "CANCELED" ||
      !agreement.externalSubscriptionId?.trim()
    )
  }
  // An external subscription on a supposedly CURRENT-scheduled agreement is
  // an invalid cross-mode identity, not safe terminal history.
  if (agreement.externalSubscriptionId?.trim()) return true
  return (
    agreement.status === "PENDING" ||
    agreement.status === "ACTIVE" ||
    agreement.status === "PAUSED" ||
    agreement.status === "BROKEN"
  )
}

export function resolveSingleProviderBillingAuthority<
  T extends ProviderBillingAuthorityRecord,
>(records: readonly T[]): ProviderBillingAuthorityResolution<T> {
  const frozenRecords = Object.freeze([...records])
  if (records.length === 0) {
    return Object.freeze({ kind: "MISSING" as const, records: frozenRecords })
  }
  const ids = new Set<string>()
  for (const record of records) {
    if (
      !record.id.trim() ||
      ids.has(record.id) ||
      !Number.isSafeInteger(record.version) ||
      record.version < 1
    ) {
      return Object.freeze({
        kind: "AMBIGUOUS" as const,
        authorities: frozenRecords,
        records: frozenRecords,
      })
    }
    ids.add(record.id)
  }
  const authorities = Object.freeze(
    records.filter(providerBillingAgreementMayStillCharge)
  )
  if (authorities.length === 1) {
    return Object.freeze({
      kind: "EXACT" as const,
      authority: authorities[0],
      records: frozenRecords,
    })
  }
  if (authorities.length === 0) {
    return Object.freeze({
      kind: "TERMINAL_REPLAY" as const,
      records: frozenRecords,
    })
  }
  return Object.freeze({
    kind: "AMBIGUOUS" as const,
    authorities,
    records: frozenRecords,
  })
}
