/**
 * Schema/runtime kill switch for the provider-neutral payment subsystem.
 *
 * This is deliberately separate from recurring-billing enablement. Until the
 * flag is explicitly true, automatic workers and public provider webhook
 * ingress must not query the new tables. It is not a general schema-compatibility
 * layer: the additive migration must still be verified before this application
 * version is deployed.
 */
export function providerPaymentInfrastructureEnabled(
  environment: Record<string, string | undefined> = process.env
) {
  return environment.PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED === "true"
}
