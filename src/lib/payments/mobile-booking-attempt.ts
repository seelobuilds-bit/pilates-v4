const RETRY_SEPARATOR = ":retry-"

// Finished attempts can never take another payment, so a new tap on the same
// class must open a fresh checkout instead of replaying the closed one.
const CLOSED_ATTEMPT_STATUSES = new Set(["CANCELED", "TERMINAL_FAILED"])

export function mobileBookingOperationKeyBase(input: {
  studioId: string
  clientId: string
  paymentAttemptId: string
}) {
  return `mobile-booking:${input.studioId}:${input.clientId}:${input.paymentAttemptId}`
}

export function mobileBookingRetryKeyPrefix(baseKey: string) {
  return `${baseKey}${RETRY_SEPARATOR}`
}

function attemptSequence(baseKey: string, operationKey: string) {
  if (operationKey === baseKey) return 1
  const prefix = mobileBookingRetryKeyPrefix(baseKey)
  if (!operationKey.startsWith(prefix)) return null
  const suffix = operationKey.slice(prefix.length)
  if (!/^[1-9][0-9]{0,5}$/.test(suffix)) return null
  return Number(suffix)
}

/**
 * The native apps keep one payment attempt id per class until a booking
 * succeeds. When that attempt's checkout expired or failed, the app sends the
 * same id again; replaying it fails (or conflicts if the selection changed),
 * so the member is stuck on that class. Pick the newest key for this attempt,
 * moving to the next retry key only once the newest one is closed.
 */
export function resolveMobileBookingOperationKey(input: {
  baseKey: string
  existing: ReadonlyArray<{ operationKey: string; status: string }>
}) {
  let latest: { sequence: number; status: string } | null = null
  for (const operation of input.existing) {
    const sequence = attemptSequence(input.baseKey, operation.operationKey)
    if (sequence === null) continue
    if (!latest || sequence > latest.sequence) {
      latest = { sequence, status: operation.status }
    }
  }
  if (!latest) return input.baseKey
  if (!CLOSED_ATTEMPT_STATUSES.has(latest.status)) {
    return latest.sequence === 1
      ? input.baseKey
      : `${mobileBookingRetryKeyPrefix(input.baseKey)}${latest.sequence}`
  }
  return `${mobileBookingRetryKeyPrefix(input.baseKey)}${latest.sequence + 1}`
}
