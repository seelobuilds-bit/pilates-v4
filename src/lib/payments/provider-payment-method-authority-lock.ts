export function providerPaymentMethodAuthorityLockKey(input: {
  providerAccountId: string
  externalPaymentMethodId: string
}) {
  return [
    "provider-payment-method-authority",
    input.providerAccountId,
    input.externalPaymentMethodId,
  ].join(":")
}
