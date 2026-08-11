import {
  paymentProviderAdapterCapabilityIsExecutable,
  paymentProviderAdapterSupportsManagedSubscriptionLifecycle,
  paymentProviderAdapterSupportsSavedMethodSetup,
  type PaymentProviderAdapter,
} from "./provider-adapter"
import { requiredCapabilitiesForRoutePurpose, type PaymentRoutePurpose } from "./payment-routing"
import type {
  PaymentProviderCapability,
  PaymentProviderName,
} from "./provider-types"

export const PAYMENT_PROVIDER_READINESS_FLOWS = [
  "HOSTED_WEB_CHECKOUT",
  "HOSTED_MOBILE_CHECKOUT",
  "EMBEDDED_WEB_CHECKOUT",
  "NATIVE_SDK_CHECKOUT",
  "SAVED_METHOD_SETUP",
  "RECURRING_ACQUISITION",
  "RECURRING_CHARGE",
  "REFUNDS",
  "PAYMENT_RECONCILIATION",
  "WEBHOOK_READINESS",
  "PROVIDER_MANAGED_SUBSCRIPTIONS",
] as const

export type PaymentProviderReadinessFlow =
  (typeof PAYMENT_PROVIDER_READINESS_FLOWS)[number]

export type PaymentProviderSandboxReadiness = "USABLE" | "NOT_AVAILABLE"
export type PaymentProviderLiveReadiness =
  | "USABLE"
  | "CERTIFICATION_GATED"
  | "NOT_AVAILABLE"

export type PaymentProviderFlowReadiness = Readonly<{
  flow: PaymentProviderReadinessFlow
  label: string
  description: string
  adapterImplemented: boolean
  clientImplemented: boolean
  sandboxStatus: PaymentProviderSandboxReadiness
  liveStatus: PaymentProviderLiveReadiness
  limitation: string | null
}>

export type PaymentProviderReadiness = Readonly<{
  provider: PaymentProviderName
  liveEnabled: boolean
  usableSandboxFlowCount: number
  totalFlowCount: number
  flows: readonly PaymentProviderFlowReadiness[]
}>

type FlowDefinition = Readonly<{
  flow: PaymentProviderReadinessFlow
  label: string
  description: string
  clientImplemented: boolean
}>

const FLOW_DEFINITIONS: readonly FlowDefinition[] = [
  {
    flow: "HOSTED_WEB_CHECKOUT",
    label: "Hosted web checkout",
    description: "Web booking opens the processor's secure hosted payment page.",
    clientImplemented: true,
  },
  {
    flow: "HOSTED_MOBILE_CHECKOUT",
    label: "Hosted mobile checkout",
    description: "The mobile app opens the same secure hosted redirect and confirms it server-side.",
    clientImplemented: true,
  },
  {
    flow: "EMBEDDED_WEB_CHECKOUT",
    label: "Embedded web checkout",
    description: "Payment fields are rendered inside Current's booking experience.",
    clientImplemented: true,
  },
  {
    flow: "NATIVE_SDK_CHECKOUT",
    label: "Native app checkout",
    description: "The mobile app renders the processor's native payment SDK.",
    clientImplemented: false,
  },
  {
    flow: "SAVED_METHOD_SETUP",
    label: "Save or replace a card",
    description: "Current creates a setup and verifies that exact setup before storing payment authority.",
    clientImplemented: true,
  },
  {
    flow: "RECURRING_ACQUISITION",
    label: "Start a recurring membership",
    description: "The first payment settles before Current verifies reusable authority in checkout or a required separate secure setup. Renewals stay off until verification succeeds.",
    clientImplemented: true,
  },
  {
    flow: "RECURRING_CHARGE",
    label: "Charge a scheduled renewal",
    description: "Current can charge an already verified customer, method, and mandate off-session.",
    clientImplemented: true,
  },
  {
    flow: "REFUNDS",
    label: "Full and partial refunds",
    description: "Refund writes have a safe, provider-confirmed settlement path.",
    clientImplemented: true,
  },
  {
    flow: "PAYMENT_RECONCILIATION",
    label: "Payment reconciliation",
    description: "Current can read processor payment state after delayed or uncertain outcomes.",
    clientImplemented: true,
  },
  {
    flow: "WEBHOOK_READINESS",
    label: "Verified webhooks",
    description: "Incoming events are authenticated and normalized before they change local state.",
    clientImplemented: true,
  },
  {
    flow: "PROVIDER_MANAGED_SUBSCRIPTIONS",
    label: "Processor-managed subscriptions",
    description: "The processor owns the schedule with verified cancel-at-period-end and resume behavior.",
    clientImplemented: true,
  },
] as const

function adapterHasExecutableCapability(
  adapter: PaymentProviderAdapter,
  capability: PaymentProviderCapability
) {
  return adapter.capabilities.has(capability) &&
    paymentProviderAdapterCapabilityIsExecutable(adapter, capability)
}

function adapterSupportsRoutePurpose(
  adapter: PaymentProviderAdapter,
  purpose: PaymentRoutePurpose
) {
  if (
    !requiredCapabilitiesForRoutePurpose(purpose).every((capability) =>
      adapterHasExecutableCapability(adapter, capability)
    )
  ) {
    return false
  }
  if (purpose === "SAVED_METHOD_SETUP") {
    return paymentProviderAdapterSupportsSavedMethodSetup(adapter)
  }
  if (purpose === "PROVIDER_SUBSCRIPTION") {
    return paymentProviderAdapterSupportsManagedSubscriptionLifecycle(adapter)
  }
  return true
}

function adapterFlowSupport(
  adapter: PaymentProviderAdapter | null,
  flow: PaymentProviderReadinessFlow
) {
  if (!adapter) return false
  switch (flow) {
    case "HOSTED_WEB_CHECKOUT":
    case "HOSTED_MOBILE_CHECKOUT":
      return adapterSupportsRoutePurpose(adapter, "ON_SESSION")
    case "EMBEDDED_WEB_CHECKOUT":
      return adapterHasExecutableCapability(adapter, "EMBEDDED_CHECKOUT")
    case "NATIVE_SDK_CHECKOUT":
      return adapterHasExecutableCapability(adapter, "NATIVE_CHECKOUT")
    case "SAVED_METHOD_SETUP":
      return adapterSupportsRoutePurpose(adapter, "SAVED_METHOD_SETUP")
    case "RECURRING_ACQUISITION":
      return (adapter.hostedCheckoutCanSavePaymentMethod === true ||
          paymentProviderAdapterSupportsSavedMethodSetup(adapter)) &&
        typeof adapter.retrievePayment === "function" &&
        adapterSupportsRoutePurpose(adapter, "ON_SESSION") &&
        adapterSupportsRoutePurpose(adapter, "OFF_SESSION") &&
        adapterSupportsRoutePurpose(adapter, "SAVED_METHOD_SETUP")
    case "RECURRING_CHARGE":
      return adapterSupportsRoutePurpose(adapter, "OFF_SESSION")
    case "REFUNDS":
      return adapterHasExecutableCapability(adapter, "FULL_REFUNDS") &&
        adapterHasExecutableCapability(adapter, "PARTIAL_REFUNDS")
    case "PAYMENT_RECONCILIATION":
      return adapterHasExecutableCapability(adapter, "PAYMENT_RECONCILIATION")
    case "WEBHOOK_READINESS":
      return adapterHasExecutableCapability(adapter, "WEBHOOKS")
    case "PROVIDER_MANAGED_SUBSCRIPTIONS":
      return adapterSupportsRoutePurpose(adapter, "PROVIDER_SUBSCRIPTION")
  }
}

function limitationFor(input: {
  definition: FlowDefinition
  adapter: PaymentProviderAdapter | null
  adapterImplemented: boolean
}) {
  if (!input.adapter) {
    return "No executable adapter is registered on this server."
  }
  if (
    input.definition.flow === "WEBHOOK_READINESS" &&
    input.adapter.provider === "PAYPAL_BRAINTREE" &&
    input.adapterImplemented
  ) {
    return "Braintree webhook verification requires the studio's public/private key pair; OAuth credentials are not accepted."
  }
  if (
    input.adapter.provider === "SUMUP" &&
    ["SAVED_METHOD_SETUP", "RECURRING_ACQUISITION", "RECURRING_CHARGE"].includes(
      input.definition.flow
    )
  ) {
    return "This flow is account-gated: SumUp must approve saved-card tokenisation and recurring payments, then the exact account must pass a real sandbox setup and off-session charge before complete routing is enabled."
  }
  if (input.adapterImplemented && !input.definition.clientImplemented) {
    return "The adapter can create this presentation, but Current's booking clients do not consume it yet."
  }
  if (!input.adapterImplemented) {
    switch (input.definition.flow) {
      case "HOSTED_WEB_CHECKOUT":
      case "HOSTED_MOBILE_CHECKOUT":
        return "Current's booking clients require a hosted redirect plus verified webhooks; this adapter cannot provide that complete route yet."
      case "SAVED_METHOD_SETUP":
        return "Exact setup creation, exact verification, and a reusable off-session method are not all implemented."
      case "RECURRING_ACQUISITION":
        return "Neither checkout nor a separate secure setup can establish and verify reusable authority on matching saved-method and renewal routes."
      case "RECURRING_CHARGE":
        return "The complete customer, saved-method, off-session charge, and webhook route is not executable."
      case "REFUNDS":
        return "Refund creation is not counted until both full and partial refunds have a verified terminal-state path."
      case "PAYMENT_RECONCILIATION":
        return "The adapter does not expose an executable payment reconciliation reader."
      case "WEBHOOK_READINESS":
        return "The adapter does not yet authenticate and normalize processor events."
      case "PROVIDER_MANAGED_SUBSCRIPTIONS":
        return "Verified cancel-at-period-end and resume behavior is not implemented end to end."
      default:
        return "This adapter presentation is not implemented."
    }
  }
  return null
}

export function buildPaymentProviderReadiness(input: {
  provider: PaymentProviderName
  adapter: PaymentProviderAdapter | null
  liveEnabled: boolean
}): PaymentProviderReadiness {
  const flows = FLOW_DEFINITIONS.map((definition) => {
    const adapterImplemented = adapterFlowSupport(input.adapter, definition.flow)
    const usable = adapterImplemented && definition.clientImplemented
    return Object.freeze({
      ...definition,
      adapterImplemented,
      sandboxStatus: usable ? ("USABLE" as const) : ("NOT_AVAILABLE" as const),
      liveStatus: usable
        ? input.liveEnabled
          ? ("USABLE" as const)
          : ("CERTIFICATION_GATED" as const)
        : ("NOT_AVAILABLE" as const),
      limitation: limitationFor({ definition, adapter: input.adapter, adapterImplemented }),
    })
  })
  return Object.freeze({
    provider: input.provider,
    liveEnabled: input.liveEnabled,
    usableSandboxFlowCount: flows.filter((flow) => flow.sandboxStatus === "USABLE").length,
    totalFlowCount: flows.length,
    flows: Object.freeze(flows),
  })
}
