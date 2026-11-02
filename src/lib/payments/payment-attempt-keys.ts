import { createHash } from "node:crypto"

const RETRY_SEPARATOR = ":retry-"
const MAX_READABLE_BASE_KEY_LENGTH = 180

// A provider can still capture a checkout in the minutes before it is marked
// canceled; the webhook catch-up runs every 5 minutes. Only move on from a
// canceled attempt once any late payment would have been recorded on it.
export const CANCELED_ATTEMPT_SETTLE_MS = 10 * 60 * 1000

export type CustomerPaymentAttemptOperation = {
  operationKey: string
  status: string
  updatedAt: Date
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

// Operation keys are capped at 200 characters, so very long base keys get a
// hashed retry prefix.
export function paymentAttemptRetryKeyPrefix(baseKey: string) {
  if (baseKey.length <= MAX_READABLE_BASE_KEY_LENGTH) {
    return `${baseKey}${RETRY_SEPARATOR}`
  }
  const digest = createHash("sha256").update(baseKey).digest("hex")
  return `attempt-retry:${digest}${RETRY_SEPARATOR}`
}

function attemptSequence(baseKey: string, operationKey: string) {
  if (operationKey === baseKey) return 1
  const prefix = paymentAttemptRetryKeyPrefix(baseKey)
  if (!operationKey.startsWith(prefix)) return null
  const suffix = operationKey.slice(prefix.length)
  if (!/^[1-9][0-9]{0,5}$/.test(suffix)) return null
  return Number(suffix)
}

export function isCustomerPaymentAttemptClosed(
  operation: { status: string; updatedAt: Date },
  now: Date
) {
  if (operation.status === "TERMINAL_FAILED") return true
  return (
    operation.status === "CANCELED" &&
    now.getTime() - operation.updatedAt.getTime() >= CANCELED_ATTEMPT_SETTLE_MS
  )
}

/**
 * Apps and some web pages keep one payment attempt id (per class, offer or
 * course) until a purchase succeeds, so the same id comes back after a
 * checkout expired or was declined. Replaying that closed attempt left the
 * customer stuck on an error.
 *
 * Only a closed attempt moves on to the next numbered retry key. Anything
 * still open or being confirmed is replayed, so a customer can never end up
 * with two live checkouts for one attempt.
 */
export function planCustomerPaymentAttempt(input: {
  baseKey: string
  existing: ReadonlyArray<CustomerPaymentAttemptOperation>
  now: Date
  moveOnFromClosed?: boolean
}) {
  let latest: (CustomerPaymentAttemptOperation & { sequence: number }) | null =
    null
  for (const operation of input.existing) {
    const sequence = attemptSequence(input.baseKey, operation.operationKey)
    if (sequence === null) continue
    if (!latest || sequence > latest.sequence) {
      latest = { ...operation, sequence }
    }
  }
  if (!latest) return input.baseKey
  if (
    input.moveOnFromClosed !== false &&
    isCustomerPaymentAttemptClosed(latest, input.now)
  ) {
    return `${paymentAttemptRetryKeyPrefix(input.baseKey)}${latest.sequence + 1}`
  }
  return latest.operationKey
}
