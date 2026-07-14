export const VAULT_REBILL_MAX_ATTEMPTS = 5

export function resolveVaultSubscriptionPrice(input: {
  interval: string
  monthlyPrice: number
  quarterlyPrice: number | null
  yearlyPrice: number | null
}) {
  switch (input.interval.trim().toLowerCase()) {
    case "monthly":
      return input.monthlyPrice
    case "quarterly":
      if (input.quarterlyPrice === null) throw new Error("Quarterly Vault price is missing")
      return input.quarterlyPrice
    case "yearly":
      if (input.yearlyPrice === null) throw new Error("Yearly Vault price is missing")
      return input.yearlyPrice
    default:
      throw new Error(`Unsupported Vault billing interval: ${input.interval}`)
  }
}

export function resolveVaultRebillingAttempt(input: {
  billingInProgress: boolean
  billingAttemptCount: number
}) {
  const current = Math.max(0, Math.trunc(input.billingAttemptCount || 0))
  const attemptNumber = input.billingInProgress ? current : current + 1
  if (attemptNumber < 1 || attemptNumber > VAULT_REBILL_MAX_ATTEMPTS) {
    throw new Error("Vault rebilling attempts are exhausted")
  }
  return { attemptNumber, shouldIncrement: !input.billingInProgress }
}
