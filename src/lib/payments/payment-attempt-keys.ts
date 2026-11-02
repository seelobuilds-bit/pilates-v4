const RETRY_SEPARATOR = ":retry-"

// Finished attempts can never take another payment, so a new tap must open a
// fresh checkout instead of replaying the closed one.
const CLOSED_ATTEMPT_STATUSES = new Set(["CANCELED", "TERMINAL_FAILED"])

// Still waiting for the customer to enter payment details. Nothing has been
// sent for confirmation yet, so it can be set aside when the customer changes
// what they are buying.
const REPLACEABLE_ATTEMPT_STATUS = "REQUIRES_ACTION"

export type CustomerPaymentAttemptOperation = {
  id: string
  operationKey: string
  status: string
  requestFingerprint: string
}

export type CustomerPaymentAttemptPlan = {
  operationKey: string
  replaceOperationId: string | null
}

export function mobileBookingOperationKeyBase(input: {
  studioId: string
  clientId: string
  paymentAttemptId: string
}) {
  return `mobile-booking:${input.studioId}:${input.clientId}:${input.paymentAttemptId}`
}

// Buy-a-pack ties its payment to the attempt id itself, so a fresh try needs
// a new id rather than a new key: "abc" -> "abc_r2" -> "abc_r3", kept inside
// the 100-character attempt limit.
export function nextCreditPurchaseAttemptId(attemptId: string) {
  const match = /^(.*)_r([1-9][0-9]{0,4})$/.exec(attemptId)
  const base = match ? match[1] : attemptId
  const next = match ? Number(match[2]) + 1 : 2
  const suffix = `_r${next}`
  return `${base.slice(0, 100 - suffix.length)}${suffix}`
}

export function paymentAttemptRetryKeyPrefix(baseKey: string) {
  return `${baseKey}${RETRY_SEPARATOR}`
}

function attemptSequence(baseKey: string, operationKey: string) {
  if (operationKey === baseKey) return 1
  const prefix = paymentAttemptRetryKeyPrefix(baseKey)
  if (!operationKey.startsWith(prefix)) return null
  const suffix = operationKey.slice(prefix.length)
  if (!/^[1-9][0-9]{0,5}$/.test(suffix)) return null
  return Number(suffix)
}

function keyForSequence(baseKey: string, sequence: number) {
  return sequence === 1
    ? baseKey
    : `${paymentAttemptRetryKeyPrefix(baseKey)}${sequence}`
}

/**
 * Apps and some web pages keep one payment attempt id (per class, offer or
 * course) until a purchase succeeds, so the same id comes back after a
 * checkout expired, failed, or the customer picked something else. Replaying
 * the old attempt would either fail or conflict and leave the customer stuck.
 *
 * - newest attempt closed: open the next numbered retry
 * - same request as the newest attempt: replay it (double taps stay one checkout)
 * - different request while the newest is still waiting for card details:
 *   set it aside and open the next retry
 * - anything already being confirmed: replay, so it is never paid twice
 */
export function planCustomerPaymentAttempt(input: {
  baseKey: string
  requestFingerprint: string
  existing: ReadonlyArray<CustomerPaymentAttemptOperation>
}): CustomerPaymentAttemptPlan {
  let latest:
    | (CustomerPaymentAttemptOperation & { sequence: number })
    | null = null
  for (const operation of input.existing) {
    const sequence = attemptSequence(input.baseKey, operation.operationKey)
    if (sequence === null) continue
    if (!latest || sequence > latest.sequence) {
      latest = { ...operation, sequence }
    }
  }
  if (!latest) return { operationKey: input.baseKey, replaceOperationId: null }
  const next = keyForSequence(input.baseKey, latest.sequence + 1)
  if (CLOSED_ATTEMPT_STATUSES.has(latest.status)) {
    return { operationKey: next, replaceOperationId: null }
  }
  if (latest.requestFingerprint === input.requestFingerprint) {
    return { operationKey: latest.operationKey, replaceOperationId: null }
  }
  if (latest.status === REPLACEABLE_ATTEMPT_STATUS) {
    return { operationKey: next, replaceOperationId: latest.id }
  }
  return { operationKey: latest.operationKey, replaceOperationId: null }
}
