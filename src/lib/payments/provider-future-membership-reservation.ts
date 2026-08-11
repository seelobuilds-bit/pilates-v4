import {
  paymentLocationScopeKey,
  paymentProviderAccountHasUsableCredential,
  requiredCapabilitiesForRoutePurpose,
} from "./payment-routing"
import { providerAccountRetirementBlocksExecution } from "./provider-account-retirement"
import { resolveSingleProviderBillingAuthority } from "./provider-billing-authority"
import { assertStoredPaymentAuthority } from "./stored-payment-authority"
import {
  normalizePaymentCurrency,
  type PaymentProviderCapability,
  type PaymentProviderEnvironment,
  type PaymentProviderName,
} from "./provider-types"

type ProviderReferenceStatus =
  | "ACTIVE"
  | "INACTIVE"
  | "EXPIRED"
  | "REVOKED"
  | "DELETED"

type ProviderCredentialStatus =
  | "ACTIVE"
  | "ROTATING"
  | "REVOKED"
  | "EXPIRED"
  | "HISTORICAL"

type ProviderCapabilityStatus =
  | "AVAILABLE"
  | "PENDING"
  | "RESTRICTED"
  | "UNAVAILABLE"

type ProviderAccountStatus =
  | "DRAFT"
  | "VERIFYING"
  | "ACTION_REQUIRED"
  | "ACTIVE"
  | "RESTRICTED"
  | "REVOKED"
  | "DISABLED"

type ProviderRouteStatus = "DRAFT" | "ACTIVE" | "RETIRED"

type ProviderAgreementStatus =
  | "PENDING"
  | "ACTIVE"
  | "PAUSED"
  | "SUPERSEDED"
  | "CANCELED"
  | "BROKEN"

export type FutureMembershipProviderAccount = Readonly<{
  id: string
  studioId: string
  provider: PaymentProviderName
  environment: PaymentProviderEnvironment
  externalMerchantAccountId: string
  ownership: "STUDIO_OWNED" | "LEGACY_PLATFORM_MANAGED"
  connectionType: "OAUTH" | "API_CREDENTIALS" | "LEGACY_CONNECT"
  status: ProviderAccountStatus
  acceptsNewPayments: boolean
  defaultCurrency: string | null
  supportedCurrencies: readonly string[]
  metadata: unknown
  disabledAt: Date | null
  credentialVersions: Array<Readonly<{
    id: string
    providerAccountId: string
    authScheme: string
    status: ProviderCredentialStatus
    validFrom: Date
    expiresAt: Date | null
    revokedAt: Date | null
  }>>
  capabilities: Array<Readonly<{
    capability: PaymentProviderCapability
    status: ProviderCapabilityStatus
  }>>
  routes: Array<Readonly<{
    id: string
    studioId: string
    providerAccountId: string
    locationId: string | null
    locationScopeKey: string
    currency: string
    purpose:
      | "ON_SESSION"
      | "SAVED_METHOD_SETUP"
      | "OFF_SESSION"
      | "PROVIDER_SUBSCRIPTION"
      | "CARD_PRESENT"
    environment: PaymentProviderEnvironment
    version: number
    status: ProviderRouteStatus
    requiredCapabilities: readonly PaymentProviderCapability[]
    effectiveFrom: Date | null
    effectiveUntil: Date | null
  }>>
}>

export type FutureMembershipProviderAgreement = Readonly<{
  id: string
  version: number
  studioId: string
  clientBookingPlanId: string | null
  vaultSubscriberId: string | null
  vaultBundleSubscriptionId: string | null
  providerAccountId: string
  providerCustomerId: string
  providerPaymentMethodId: string | null
  storedPaymentMandateId: string | null
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  externalSubscriptionId: string | null
  status: ProviderAgreementStatus
  effectiveFrom: Date | null
  effectiveUntil: Date | null
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  cancelAtPeriodEnd: boolean
  canceledAt: Date | null
  providerAccount: FutureMembershipProviderAccount
  providerCustomer: Readonly<{
    id: string
    providerAccountId: string
    studioId: string
    clientId: string
    externalCustomerId: string
    status: ProviderReferenceStatus
  }>
  providerPaymentMethod: Readonly<{
    id: string
    providerAccountId: string
    providerCustomerId: string
    studioId: string
    clientId: string
    externalPaymentMethodId: string
    status: ProviderReferenceStatus
    reusable: boolean
    revokedAt: Date | null
    deletedAt: Date | null
  }> | null
  storedPaymentMandate: Readonly<{
    id: string
    providerAccountId: string
    providerCustomerId: string
    providerPaymentMethodId: string
    studioId: string
    clientId: string
    usage: "RECURRING" | "UNSCHEDULED"
    status: "PENDING" | "ACTIVE" | "REVOKED" | "SUPERSEDED" | "EXPIRED"
    consentVersion: number
    termsTextHash: string
    consentedAt: Date | null
    expiresAt: Date | null
    revokedAt: Date | null
    supersededById: string | null
    initialPaymentId: string | null
    initialProviderTransactionId: string | null
    setupPaymentOperationId: string | null
    initialPayment: Readonly<{
      id: string
      studioId: string
      clientId: string
      status: string
      provider: PaymentProviderName | null
      providerAccountId: string | null
      providerTransactionId: string | null
      providerCustomerRefId: string | null
      providerPaymentMethodRefId: string | null
      refunds: readonly Readonly<{ id: string }>[]
      paymentOperations: readonly Readonly<{
        id: string
        studioId: string
        providerAccountId: string
        providerResourceId: string | null
        credentialVersion: Readonly<{ providerAccountId: string }> | null
      }>[]
    }> | null
    setupPaymentOperation: Readonly<{
      id: string
      type: string
      status: string
      studioId: string
      providerAccountId: string
      providerResourceId: string | null
      requestMetadata: unknown
      responseMetadata: unknown
      credentialVersion: Readonly<{ providerAccountId: string }> | null
    }> | null
  }> | null
}>

export type FutureMembershipProviderPlan = Readonly<{
  id: string
  studioId: string
  clientId: string
  kind: string
  stripeProcessor: string
  stripeSubscriptionId: string | null
  stripePaymentMethodId: string | null
  stripeConnectedAccountId: string | null
  stripeCustomerId: string | null
  currency: string
  locationId: string | null
  currentIntervalStart: Date | null
  currentIntervalEnd: Date | null
  nextChargeAt: Date | null
  providerBillingAgreements: readonly FutureMembershipProviderAgreement[]
}>

function sameDate(left: Date | null, right: Date | null) {
  return left?.getTime() === right?.getTime()
}

function dateIsValid(value: Date) {
  return Number.isFinite(value.getTime())
}

function normalizeCurrencyOrNull(value: string | null | undefined) {
  try {
    return normalizePaymentCurrency(value)
  } catch {
    return null
  }
}

function accountSupportsCurrency(
  account: FutureMembershipProviderAccount,
  currency: string
) {
  const supported = new Set(
    [account.defaultCurrency, ...account.supportedCurrencies]
      .map(normalizeCurrencyOrNull)
      .filter((value): value is string => Boolean(value))
  )
  return supported.has(currency)
}

function accountHasCapabilities(
  account: FutureMembershipProviderAccount,
  required: readonly PaymentProviderCapability[]
) {
  const available = new Set(
    account.capabilities
      .filter((capability) => capability.status === "AVAILABLE")
      .map((capability) => capability.capability)
  )
  return required.every((capability) => available.has(capability))
}

function routeIsExactAndAvailable(input: {
  route: FutureMembershipProviderAccount["routes"][number]
  account: FutureMembershipProviderAccount
  studioId: string
  locationId: string | null
  currency: string
  checkedAt: Date
  reservationIntervalStart: Date
}) {
  const {
    route,
    account,
    studioId,
    locationId,
    currency,
    checkedAt,
    reservationIntervalStart,
  } = input
  return (
    Boolean(route.id.trim()) &&
    Number.isSafeInteger(route.version) &&
    route.version > 0 &&
    route.studioId === studioId &&
    route.providerAccountId === account.id &&
    route.locationId === locationId &&
    route.locationScopeKey === paymentLocationScopeKey(locationId) &&
    normalizeCurrencyOrNull(route.currency) === currency &&
    route.purpose === "OFF_SESSION" &&
    route.environment === account.environment &&
    route.status === "ACTIVE" &&
    (!route.effectiveFrom || route.effectiveFrom <= checkedAt) &&
    (!route.effectiveUntil ||
      (route.effectiveUntil > checkedAt &&
        route.effectiveUntil > reservationIntervalStart)) &&
    accountHasCapabilities(account, [
      ...requiredCapabilitiesForRoutePurpose("OFF_SESSION"),
      ...route.requiredCapabilities,
    ])
  )
}

function exactInitialPaymentProof(input: {
  agreement: FutureMembershipProviderAgreement
  plan: FutureMembershipProviderPlan
}) {
  const { agreement, plan } = input
  const account = agreement.providerAccount
  const customer = agreement.providerCustomer
  const method = agreement.providerPaymentMethod
  const mandate = agreement.storedPaymentMandate
  const payment = mandate?.initialPayment
  if (!mandate?.initialPaymentId) return payment === null
  return Boolean(
    payment &&
      method &&
      payment.id === mandate.initialPaymentId &&
      payment.studioId === plan.studioId &&
      payment.clientId === plan.clientId &&
      payment.status === "SUCCEEDED" &&
      payment.provider === account.provider &&
      payment.providerAccountId === account.id &&
      payment.providerTransactionId === mandate.initialProviderTransactionId &&
      payment.providerCustomerRefId === customer.id &&
      payment.providerPaymentMethodRefId === method.id &&
      payment.refunds.length === 0 &&
      payment.paymentOperations.length === 1 &&
      payment.paymentOperations[0]?.studioId === plan.studioId &&
      payment.paymentOperations[0]?.providerAccountId === account.id &&
      payment.paymentOperations[0]?.providerResourceId ===
        mandate.initialProviderTransactionId &&
      payment.paymentOperations[0]?.credentialVersion?.providerAccountId ===
        account.id
  )
}

function storedAuthorityIsExact(input: {
  agreement: FutureMembershipProviderAgreement
  plan: FutureMembershipProviderPlan
  checkedAt: Date
}) {
  const { agreement, plan, checkedAt } = input
  const account = agreement.providerAccount
  const customer = agreement.providerCustomer
  const method = agreement.providerPaymentMethod
  const mandate = agreement.storedPaymentMandate
  if (
    !method ||
    !mandate ||
    customer.id !== agreement.providerCustomerId ||
    customer.providerAccountId !== account.id ||
    customer.studioId !== plan.studioId ||
    customer.clientId !== plan.clientId ||
    customer.status !== "ACTIVE" ||
    !customer.externalCustomerId.trim() ||
    method.id !== agreement.providerPaymentMethodId ||
    method.providerAccountId !== account.id ||
    method.providerCustomerId !== customer.id ||
    method.studioId !== plan.studioId ||
    method.clientId !== plan.clientId ||
    method.status !== "ACTIVE" ||
    !method.reusable ||
    Boolean(method.revokedAt || method.deletedAt) ||
    !method.externalPaymentMethodId.trim() ||
    mandate.id !== agreement.storedPaymentMandateId ||
    mandate.providerAccountId !== account.id ||
    mandate.providerCustomerId !== customer.id ||
    mandate.providerPaymentMethodId !== method.id ||
    mandate.studioId !== plan.studioId ||
    mandate.clientId !== plan.clientId ||
    mandate.status !== "ACTIVE" ||
    mandate.usage !== "RECURRING" ||
    Boolean(mandate.revokedAt || mandate.supersededById) ||
    !exactInitialPaymentProof({ agreement, plan })
  ) {
    return false
  }

  try {
    assertStoredPaymentAuthority({
      authority: {
        provider: account.provider,
        providerAccountId: account.id,
        providerAccountScopeId: account.externalMerchantAccountId,
        studioId: plan.studioId,
        clientId: plan.clientId,
        providerCustomerRefId: customer.id,
        externalProviderCustomerId: customer.externalCustomerId,
        providerPaymentMethodRefId: method.id,
        externalProviderPaymentMethodId: method.externalPaymentMethodId,
        mandateId: mandate.id,
        mandateStatus: mandate.status,
        mandateUsage: mandate.usage,
        consentVersion: mandate.consentVersion,
        termsTextHash: mandate.termsTextHash,
        consentedAt: mandate.consentedAt,
        expiresAt: mandate.expiresAt,
        initialPaymentId: mandate.initialPaymentId,
        initialPaymentStatus: mandate.initialPayment?.status || null,
        initialProviderTransactionId: mandate.initialProviderTransactionId,
        setupPaymentOperationId: mandate.setupPaymentOperationId,
        setupOperation: mandate.setupPaymentOperation
          ? {
              id: mandate.setupPaymentOperation.id,
              type: mandate.setupPaymentOperation.type,
              status: mandate.setupPaymentOperation.status,
              studioId: mandate.setupPaymentOperation.studioId,
              providerAccountId:
                mandate.setupPaymentOperation.providerAccountId,
              providerResourceId:
                mandate.setupPaymentOperation.providerResourceId,
              credentialProviderAccountId:
                mandate.setupPaymentOperation.credentialVersion
                  ?.providerAccountId || null,
              requestMetadata: mandate.setupPaymentOperation.requestMetadata,
              responseMetadata: mandate.setupPaymentOperation.responseMetadata,
            }
          : null,
        paymentMethodStatus: method.status,
        paymentMethodReusable: method.reusable,
      },
      expectedProvider: account.provider,
      expectedProviderAccountId: account.id,
      expectedClientId: plan.clientId,
      requiredUsage: "RECURRING",
      now: input.plan.nextChargeAt || checkedAt,
    })
    return true
  } catch {
    return false
  }
}

/**
 * Read-only eligibility mirror for a future membership reservation. It does
 * not make a provider or database call; callers must pass the complete stored
 * authority graph and then re-run this predicate after locking the parent
 * plan before they write a reservation.
 */
export function providerNeutralFutureMembershipRenewalIsRunnable(input: {
  plan: FutureMembershipProviderPlan
  reservationIntervalStart: Date
  checkedAt?: Date
}) {
  const checkedAt = input.checkedAt || new Date()
  const { plan, reservationIntervalStart } = input
  if (
    !dateIsValid(checkedAt) ||
    !dateIsValid(reservationIntervalStart) ||
    reservationIntervalStart <= checkedAt ||
    plan.kind !== "MEMBERSHIP" ||
    plan.stripeProcessor !== "PROVIDER_NEUTRAL" ||
    plan.stripeSubscriptionId !== null ||
    plan.stripePaymentMethodId !== null ||
    plan.stripeConnectedAccountId !== null ||
    plan.stripeCustomerId !== null ||
    !sameDate(plan.nextChargeAt, reservationIntervalStart) ||
    !sameDate(plan.currentIntervalEnd, reservationIntervalStart) ||
    !plan.currentIntervalStart ||
    !dateIsValid(plan.currentIntervalStart) ||
    plan.currentIntervalStart >= reservationIntervalStart
  ) {
    return false
  }

  const currency = normalizeCurrencyOrNull(plan.currency)
  if (!currency) return false
  const authority = resolveSingleProviderBillingAuthority(
    plan.providerBillingAgreements
  )
  if (authority.kind !== "EXACT") return false
  const agreement = authority.authority
  if (
    agreement.status !== "ACTIVE" ||
    agreement.billingMode !== "CURRENT_SCHEDULED" ||
    agreement.studioId !== plan.studioId ||
    agreement.clientBookingPlanId !== plan.id ||
    agreement.vaultSubscriberId !== null ||
    agreement.vaultBundleSubscriptionId !== null ||
    agreement.externalSubscriptionId !== null ||
    agreement.cancelAtPeriodEnd ||
    agreement.canceledAt !== null ||
    !agreement.effectiveFrom ||
    agreement.effectiveFrom > reservationIntervalStart ||
    (agreement.effectiveUntil !== null &&
      agreement.effectiveUntil <= reservationIntervalStart) ||
    !sameDate(agreement.currentPeriodStart, plan.currentIntervalStart) ||
    !sameDate(agreement.currentPeriodEnd, plan.currentIntervalEnd)
  ) {
    return false
  }

  const account = agreement.providerAccount
  const baseCapabilities = requiredCapabilitiesForRoutePurpose("OFF_SESSION")
  if (
    account.id !== agreement.providerAccountId ||
    account.studioId !== plan.studioId ||
    !account.externalMerchantAccountId.trim() ||
    account.ownership !== "STUDIO_OWNED" ||
    account.connectionType === "LEGACY_CONNECT" ||
    account.status !== "ACTIVE" ||
    !account.acceptsNewPayments ||
    account.disabledAt !== null ||
    providerAccountRetirementBlocksExecution(account.metadata) ||
    !paymentProviderAccountHasUsableCredential(account, checkedAt) ||
    !paymentProviderAccountHasUsableCredential(
      account,
      reservationIntervalStart
    ) ||
    !account.credentialVersions
      .filter((credential) => credential.status === "ACTIVE")
      .every((credential) => credential.providerAccountId === account.id) ||
    !accountSupportsCurrency(account, currency) ||
    !accountHasCapabilities(account, baseCapabilities) ||
    !storedAuthorityIsExact({ agreement, plan, checkedAt })
  ) {
    return false
  }

  const matchingRoutes = account.routes.filter((route) =>
    routeIsExactAndAvailable({
      route,
      account,
      studioId: plan.studioId,
      locationId: plan.locationId,
      currency,
      checkedAt,
      reservationIntervalStart,
    })
  )
  return matchingRoutes.length === 1
}
