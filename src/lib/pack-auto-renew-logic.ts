export function resolvePackAutoRenewAttempt(
  paymentPrefix: string,
  priorAttempts: readonly { id: string; status: string }[]
) {
  const numbered = priorAttempts.flatMap((payment) => {
    if (!payment.id.startsWith(paymentPrefix)) return []
    const attemptNumber = Number(payment.id.slice(paymentPrefix.length))
    return Number.isSafeInteger(attemptNumber) && attemptNumber > 0
      ? [{ ...payment, attemptNumber }]
      : []
  })
  const unresolved = numbered
    .filter((payment) => payment.status !== "FAILED")
    .sort((left, right) => right.attemptNumber - left.attemptNumber)[0]
  if (unresolved) return unresolved.attemptNumber
  return numbered.reduce(
    (highest, payment) => Math.max(highest, payment.attemptNumber),
    0
  ) + 1
}
