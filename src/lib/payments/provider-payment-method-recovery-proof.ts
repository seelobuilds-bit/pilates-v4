export const PROVIDER_PAYMENT_METHOD_RECOVERY_PURPOSES = [
  "PLAN_PAYMENT_METHOD_REPLACEMENT",
  "VAULT_PAYMENT_METHOD_REPLACEMENT",
] as const

export type ProviderPaymentMethodRecoveryPurpose =
  (typeof PROVIDER_PAYMENT_METHOD_RECOVERY_PURPOSES)[number]

export function isProviderPaymentMethodRecoveryPurpose(
  value: unknown
): value is ProviderPaymentMethodRecoveryPurpose {
  return PROVIDER_PAYMENT_METHOD_RECOVERY_PURPOSES.includes(
    value as ProviderPaymentMethodRecoveryPurpose
  )
}
