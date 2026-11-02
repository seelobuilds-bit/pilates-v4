import type {
  PaymentProviderCapability,
  PaymentProviderName,
  ProviderCheckoutSession,
  ProviderCustomerRequest,
  ProviderCustomerResult,
  ProviderExecutionContext,
  ProviderPaymentMethod,
  ProviderPaymentMethodSetupRequest,
  ProviderPaymentMethodSetupResult,
  ProviderPaymentMethodSetupVerification,
  ProviderPaymentRequest,
  ProviderPaymentResult,
  ProviderReconciliationPage,
  ProviderReconciliationWindow,
  ProviderRefundRequest,
  ProviderRefundRetrieveRequest,
  ProviderRefundResult,
  ProviderSubscriptionRequest,
  ProviderSubscriptionResult,
  ProviderWebhookEvent,
  ProviderWebhookRequest,
} from "./provider-types"

export type ProviderAccountHealth = {
  valid: boolean
  chargesEnabled: boolean
  /** null means this provider's account API cannot verify payout state. */
  payoutsEnabled: boolean | null
  merchantId: string | null
  businessName: string | null
  country: string | null
  defaultCurrency: string | null
  problems: string[]
  capabilities: PaymentProviderCapability[]
}

export interface PaymentProviderAdapter {
  readonly provider: PaymentProviderName
  readonly capabilities: ReadonlySet<PaymentProviderCapability>
  /**
   * True only when the adapter's hosted payment flow can attach the payment
   * to an exact provider customer and establish a reusable off-session method.
   * General saved-method support is not sufficient (for example, a provider
   * may only vault cards through an embedded SDK).
   */
  readonly hostedCheckoutCanSavePaymentMethod?: true
  /** The embedded on-session checkout can establish recurring authority. */
  readonly embeddedCheckoutCanSavePaymentMethod?: true
  /**
   * The embedded customer-present checkout can save a method for a later
   * customer-confirmed purchase without granting unattended charge authority.
   */
  readonly embeddedCheckoutCanSaveCustomerPaymentMethod?: true
  /**
   * The provider's embedded SDK securely displays and confirms saved methods
   * itself (for example Stripe Payment Element with a Customer Session).
   * These adapters do not use CURRENT's server-side saved-method buttons.
   */
  readonly embeddedCheckoutManagesCustomerSavedPaymentMethods?: true
  /**
   * The processor can idempotently finish an already-approved setup by using
   * the immutable provider setup id as its own confirmation token. This is
   * intentionally opt-in: background recovery must remain read-only for every
   * adapter that cannot make that exact guarantee.
   */
  readonly paymentMethodSetupRecoveryToken?: "PROVIDER_SETUP_ID"
  /**
   * A signed webhook or other trusted server recovery may idempotently finish
   * an already-approved checkout after its canonical amount, currency, account
   * and provider reference have matched the pinned local operation.
   */
  readonly approvedCheckoutRecovery?: "IDEMPOTENT_COMPLETION"
  /**
   * Declares how an asynchronous refund reaches a verified terminal state.
   * Refund capabilities are ignored unless this observation path exists.
   */
  readonly refundSettlementObservation?: "RECONCILIATION" | "SIGNED_WEBHOOK"
  readonly providerSubscriptionLifecycle?: "IMMEDIATE_CANCEL_ONLY" | "PERIOD_END_CANCEL_RESUME"

  inspectAccount(context: ProviderExecutionContext): Promise<ProviderAccountHealth>

  createCheckoutSession?(
    context: ProviderExecutionContext,
    request: ProviderPaymentRequest
  ): Promise<ProviderCheckoutSession>

  /**
   * Replace an embedded placeholder that has not created any provider payment
   * with one provider-hosted payment. This is intentionally opt-in: adapters
   * must prove that the embedded reference is only a local placeholder and
   * reuse the checkout's existing idempotency identity.
   */
  replaceUntouchedEmbeddedCheckoutWithHosted?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: ProviderPaymentRequest
  ): Promise<ProviderCheckoutSession>

  retrievePayment?(
    context: ProviderExecutionContext,
    providerPaymentId: string
  ): Promise<ProviderPaymentResult>

  /**
   * Complete a customer-approved hosted checkout when the processor requires a
   * separate merchant-side capture after approval (for example PayPal Orders).
   * General recovery stays read-only; a signed customer return or an adapter's
   * explicit idempotent-completion contract may authorize this exact write.
   */
  completeCheckoutPayment?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    idempotencyKey: string
  ): Promise<ProviderPaymentResult>

  /**
   * Completes a two-stage embedded checkout using a one-time token generated
   * by the provider's PCI iframe (for example Square or Mollie Components).
   */
  completeEmbeddedCheckout?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    providerConfirmationToken: string,
    request: ProviderPaymentRequest
  ): Promise<ProviderPaymentResult>

  /**
   * Pay the checkout's already-created immutable provider resource with a
   * customer-selected saved method. The adapter must identify this as a
   * customer-initiated transaction and return any SCA challenge URL.
   */
  completeCustomerInitiatedSavedPayment?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: ProviderPaymentRequest
  ): Promise<ProviderPaymentResult>

  /**
   * Read-only recovery for a customer-present saved-card request whose create
   * response was interrupted. Implementations must only look up the one
   * already-created payment and must never replay the payment write.
   */
  recoverCustomerInitiatedSavedPayment?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    request: ProviderPaymentRequest
  ): Promise<ProviderPaymentResult | null>

  capturePayment?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    amountMinor: number | null,
    idempotencyKey: string
  ): Promise<ProviderPaymentResult>

  cancelPayment?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    idempotencyKey: string
  ): Promise<ProviderPaymentResult>

  chargeSavedPaymentMethod?(
    context: ProviderExecutionContext,
    request: ProviderPaymentRequest
  ): Promise<ProviderPaymentResult>

  createRefund?(
    context: ProviderExecutionContext,
    request: ProviderRefundRequest
  ): Promise<ProviderRefundResult>

  /**
   * Read one already-created refund by its immutable provider identifiers.
   * This must be a read-only provider call and must never create or retry a
   * refund as a side effect.
   */
  retrieveRefund?(
    context: ProviderExecutionContext,
    request: ProviderRefundRetrieveRequest
  ): Promise<ProviderRefundResult>

  /**
   * List refunds attached to one exact provider payment. This is the preferred
   * recovery path when a refund create call may have succeeded but its response
   * (and therefore the provider refund id) was lost. Implementations must make
   * read-only calls and prove every returned refund belongs to this payment and
   * the configured provider account/location.
   */
  listPaymentRefunds?(
    context: ProviderExecutionContext,
    providerPaymentId: string,
    identity?: Readonly<{
      refundAttemptId: string
      idempotencyKey: string | null
    }>
  ): Promise<ProviderRefundResult[]>

  createCustomer?(
    context: ProviderExecutionContext,
    request: ProviderCustomerRequest
  ): Promise<ProviderCustomerResult>

  createPaymentMethodSetup?(
    context: ProviderExecutionContext,
    request: ProviderPaymentMethodSetupRequest
  ): Promise<ProviderPaymentMethodSetupResult>

  /**
   * Exchanges a short-lived, browser-generated confirmation token for a
   * permanent provider-side payment method. Providers that perform the whole
   * setup inside their own hosted flow omit this method.
   */
  completePaymentMethodSetup?(
    context: ProviderExecutionContext,
    providerSetupId: string,
    providerConfirmationToken: string,
    request: ProviderPaymentMethodSetupRequest
  ): Promise<ProviderPaymentMethodSetupVerification>

  /**
   * Read the exact setup back from the provider. Omission is intentional for
   * adapters that cannot prove customer, usage and method identity.
   */
  retrievePaymentMethodSetup?(
    context: ProviderExecutionContext,
    providerSetupId: string
  ): Promise<ProviderPaymentMethodSetupVerification>

  listPaymentMethods?(
    context: ProviderExecutionContext,
    providerCustomerId: string
  ): Promise<ProviderPaymentMethod[]>

  deletePaymentMethod?(
    context: ProviderExecutionContext,
    providerPaymentMethodId: string
  ): Promise<void>

  createSubscription?(
    context: ProviderExecutionContext,
    request: ProviderSubscriptionRequest
  ): Promise<ProviderSubscriptionResult>

  retrieveSubscription?(
    context: ProviderExecutionContext,
    providerSubscriptionId: string
  ): Promise<ProviderSubscriptionResult>

  cancelSubscription?(
    context: ProviderExecutionContext,
    providerSubscriptionId: string,
    atPeriodEnd: boolean,
    idempotencyKey: string
  ): Promise<ProviderSubscriptionResult>

  /**
   * Remove a provider-managed end-of-period cancellation when the processor
   * exposes a verifiable resume operation. Adapters must omit this capability
   * when the provider cannot confirm the resulting subscription state.
   */
  resumeSubscription?(
    context: ProviderExecutionContext,
    providerSubscriptionId: string,
    idempotencyKey: string
  ): Promise<ProviderSubscriptionResult>

  verifyAndNormalizeWebhook?(
    context: ProviderExecutionContext,
    request: ProviderWebhookRequest
  ): Promise<ProviderWebhookEvent[]>

  // For processors with no dashboard "send test event" (SumUp): create a
  // resource that is never charged and return the exact notification body the
  // processor would send for it, so the owner can finish webhook setup before
  // the account takes its first real payment.
  createWebhookConnectionCheck?(
    context: ProviderExecutionContext,
    input: { currency: string }
  ): Promise<{ rawBody: string }>

  reconcile?(
    context: ProviderExecutionContext,
    window: ProviderReconciliationWindow
  ): Promise<ProviderReconciliationPage>
}

export function paymentProviderSetupConfirmationToken(input: {
  adapter: PaymentProviderAdapter
  providerSetupId: string
  providerConfirmationToken?: string | null
}) {
  if (input.providerConfirmationToken) return input.providerConfirmationToken
  return input.adapter.paymentMethodSetupRecoveryToken === "PROVIDER_SETUP_ID"
    ? input.providerSetupId
    : null
}

export async function resolveProviderPaymentMethodSetup(input: {
  adapter: PaymentProviderAdapter
  context: ProviderExecutionContext
  providerSetupId: string
  providerConfirmationToken?: string | null
  request: ProviderPaymentMethodSetupRequest
}) {
  const confirmationToken = paymentProviderSetupConfirmationToken(input)
  if (input.adapter.completePaymentMethodSetup && confirmationToken) {
    return input.adapter.completePaymentMethodSetup(
      input.context,
      input.providerSetupId,
      confirmationToken,
      input.request
    )
  }
  if (!input.adapter.retrievePaymentMethodSetup) {
    throw new Error("The payment provider cannot verify this saved-method setup")
  }
  return input.adapter.retrievePaymentMethodSetup(
    input.context,
    input.providerSetupId
  )
}

export async function completeApprovedProviderCheckout(input: {
  adapter: PaymentProviderAdapter
  context: ProviderExecutionContext
  providerPaymentId: string
  idempotencyKey: string
  result: ProviderPaymentResult
  explicitCustomerReturn?: boolean
}) {
  const canComplete =
    input.explicitCustomerReturn === true ||
    input.adapter.approvedCheckoutRecovery === "IDEMPOTENT_COMPLETION"
  if (
    canComplete &&
    input.result.status === "REQUIRES_ACTION" &&
    input.result.rawReference?.completionReady === true &&
    input.adapter.completeCheckoutPayment
  ) {
    return input.adapter.completeCheckoutPayment(
      input.context,
      input.providerPaymentId,
      input.idempotencyKey
    )
  }
  return input.result
}

export function paymentProviderAdapterCapabilityIsExecutable(
  adapter: PaymentProviderAdapter,
  capability: PaymentProviderCapability
): boolean {
  switch (capability) {
    case "ACCOUNT_CONNECTION":
    case "ACCOUNT_HEALTH":
      return typeof adapter.inspectAccount === "function"
    case "HOSTED_CHECKOUT":
    case "EMBEDDED_CHECKOUT":
    case "NATIVE_CHECKOUT":
      return typeof adapter.createCheckoutSession === "function"
    case "PAYMENTS":
      return typeof adapter.createCheckoutSession === "function" ||
        typeof adapter.chargeSavedPaymentMethod === "function"
    case "MANUAL_CAPTURE":
      return typeof adapter.capturePayment === "function" &&
        typeof adapter.cancelPayment === "function"
    case "FULL_REFUNDS":
    case "PARTIAL_REFUNDS":
      return typeof adapter.createRefund === "function" &&
        (adapter.refundSettlementObservation === "RECONCILIATION"
          ? typeof adapter.retrieveRefund === "function" ||
            typeof adapter.listPaymentRefunds === "function" ||
            typeof adapter.reconcile === "function"
          : adapter.refundSettlementObservation === "SIGNED_WEBHOOK"
            ? typeof adapter.verifyAndNormalizeWebhook === "function"
            : false)
    case "CUSTOMERS":
      return typeof adapter.createCustomer === "function"
    case "SAVED_PAYMENT_METHODS":
      return typeof adapter.listPaymentMethods === "function" &&
        typeof adapter.deletePaymentMethod === "function"
    case "OFF_SESSION_PAYMENTS":
      return typeof adapter.chargeSavedPaymentMethod === "function"
    case "PROVIDER_SUBSCRIPTIONS":
      return paymentProviderAdapterSupportsManagedSubscriptionLifecycle(adapter)
    case "WEBHOOKS":
      return typeof adapter.verifyAndNormalizeWebhook === "function"
    case "PAYMENT_RECONCILIATION":
      return typeof adapter.reconcile === "function"
    case "TERMINAL":
      return false
  }
  return false
}

export function paymentProviderAdapterSupportsSavedMethodSetup(
  adapter: PaymentProviderAdapter
) {
  return typeof adapter.createPaymentMethodSetup === "function" &&
    typeof adapter.retrievePaymentMethodSetup === "function" &&
    typeof adapter.chargeSavedPaymentMethod === "function"
}

export function paymentProviderAdapterSupportsManagedSubscriptionLifecycle(
  adapter: PaymentProviderAdapter
) {
  return adapter.providerSubscriptionLifecycle === "PERIOD_END_CANCEL_RESUME" &&
    typeof adapter.createSubscription === "function" &&
    typeof adapter.retrieveSubscription === "function" &&
    typeof adapter.cancelSubscription === "function" &&
    typeof adapter.resumeSubscription === "function"
}
