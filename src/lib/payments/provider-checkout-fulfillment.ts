import { parseProviderPackRenewalRequestMetadata } from "./provider-pack-renewal-plan"
import { parseProviderCheckoutRequestMetadata } from "./checkout-contract"

export type SucceededProviderCheckoutSettlementKind =
  | "BOOKING"
  | "CREDIT_PURCHASE"
  | "STORE_ORDER"
  | "VAULT"
  | "MEMBERSHIP_ARRANGEMENT"
  | "NO_LOCAL_SETTLEMENT"
  | "DEDICATED_FINALIZER_REQUIRED"
  | "UNCLASSIFIED"

/**
 * Gives every successful financial operation one explicit local-settlement
 * identity. Unknown metadata and purpose/type mismatches fail closed instead
 * of being mistaken for successful fulfillment.
 */
export function classifySucceededProviderCheckoutSettlement(operation: {
  type: string
  status: string
  requestMetadata: unknown
}): SucceededProviderCheckoutSettlementKind {
  if (operation.status !== "SUCCEEDED") return "UNCLASSIFIED"
  const metadata = parseProviderCheckoutRequestMetadata(
    operation.requestMetadata
  )
  if (!metadata) return "UNCLASSIFIED"
  if (metadata.purpose === "BOOKING") {
    return operation.type === "CREATE_PAYMENT" ? "BOOKING" : "UNCLASSIFIED"
  }
  if (
    metadata.purpose === "CREDIT_PURCHASE" ||
    metadata.purpose === "GIFT_CREDIT_PURCHASE"
  ) {
    return operation.type === "CREATE_PAYMENT"
      ? "CREDIT_PURCHASE"
      : "UNCLASSIFIED"
  }
  if (metadata.purpose === "STORE_ORDER") {
    return ["CREATE_PAYMENT", "CHARGE_SAVED_METHOD"].includes(operation.type)
      ? "STORE_ORDER"
      : "UNCLASSIFIED"
  }
  if (
    metadata.purpose === "VAULT_COURSE" ||
    metadata.purpose === "VAULT_PLAN_ACCESS"
  ) {
    return operation.type === "CREATE_PAYMENT" ? "VAULT" : "UNCLASSIFIED"
  }
  if (metadata.purpose === "MANUAL_CUSTOMER_ACTION") {
    return operation.type === "CREATE_PAYMENT"
      ? "NO_LOCAL_SETTLEMENT"
      : "UNCLASSIFIED"
  }
  if (metadata.purpose === "MEMBERSHIP_PAYMENT_METHOD_UPDATE") {
    return "DEDICATED_FINALIZER_REQUIRED"
  }
  if (metadata.purpose === "MEMBERSHIP_ARRANGEMENT") {
    return operation.type === "CREATE_PAYMENT"
      ? "MEMBERSHIP_ARRANGEMENT"
      : "UNCLASSIFIED"
  }
  return "UNCLASSIFIED"
}

/**
 * Applies the provider-neutral business settlement for a completed checkout.
 * Every downstream finalizer is transactionally idempotent, so the browser
 * return, a webhook, and reconciliation may all call this safely.
 */
export async function fulfillSucceededProviderCheckout(operation: {
  id: string
  type: string
  status: string
  requestMetadata: unknown
}) {
  const settlementKind = classifySucceededProviderCheckoutSettlement(operation)

  if (settlementKind === "BOOKING") {
    const { finalizeGenericBookingCheckout } = await import(
      "./provider-booking-finalization"
    )
    await finalizeGenericBookingCheckout(operation.id)
    return
  }

  if (settlementKind === "CREDIT_PURCHASE") {
    const { finalizeGenericCreditCheckout } = await import(
      "./provider-credit-purchase"
    )
    await finalizeGenericCreditCheckout(operation.id)
    return
  }

  if (settlementKind === "STORE_ORDER") {
    const { finalizeGenericStoreCheckoutSuccess } = await import(
      "./provider-store-order"
    )
    await finalizeGenericStoreCheckoutSuccess(operation.id)
    return
  }

  if (settlementKind === "VAULT") {
    const { finalizeGenericVaultCheckout } = await import(
      "./provider-vault-checkout"
    )
    await finalizeGenericVaultCheckout(operation.id)
    return
  }

  if (settlementKind === "MEMBERSHIP_ARRANGEMENT") {
    const { finalizeMembershipArrangementCheckout } = await import(
      "./membership-arrangement-finalization"
    )
    await finalizeMembershipArrangementCheckout(operation.id)
    return
  }

  if (settlementKind === "NO_LOCAL_SETTLEMENT") {
    // An explicitly-labelled manual payment is itself the intended result;
    // it does not grant a booking, credits, Vault access, or a store order.
    return
  }

  // A membership payment-method update must establish and verify reusable
  // authority in its dedicated recovery flow. Treating the payment alone as
  // fulfillment would silently leave the membership on its old method.
  if (settlementKind === "DEDICATED_FINALIZER_REQUIRED") {
    throw new Error(
      "CHECKOUT_SETTLEMENT_PURPOSE_REQUIRES_DEDICATED_FINALIZER"
    )
  }
  throw new Error("CHECKOUT_SETTLEMENT_IDENTITY_UNCLASSIFIED")
}

type SavedMethodSettlementIdentity = Readonly<{
  id: string
  type: string
  status: string
  paymentId: string | null
  providerBillingAgreementId: string | null
  requestMetadata: unknown
  providerBillingAgreement: Readonly<{
    id: string
    billingMode: string
    clientBookingPlanId: string | null
    vaultSubscriberId: string | null
    vaultBundleSubscriptionId: string | null
  }> | null
  membershipBillingAttempt: Readonly<{
    paymentId: string | null
    paymentOperationId: string | null
    providerBillingAgreementId: string | null
    clientBookingPlanId: string
  }> | null
}>

export type SavedMethodSettlementKind =
  | "MEMBERSHIP_RENEWAL"
  | "PACK_RENEWAL"
  | "VAULT_RENEWAL"
  | "STORE_ORDER"
  | "NO_LOCAL_SETTLEMENT"
  | "UNCLASSIFIED"

function requestPurpose(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null
  }
  const purpose = (metadata as Record<string, unknown>).purpose
  return typeof purpose === "string" ? purpose : null
}

function isExactManualSavedMethodChargeMetadata(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return false
  }
  const record = metadata as Record<string, unknown>
  return (
    record.version === 1 &&
    record.purpose === "MANUAL_CUSTOMER_ACTION" &&
    typeof record.clientReturnUrl === "string" &&
    record.clientReturnUrl.length > 0 &&
    record.clientCancelUrl === null &&
    (record.locationId === null || typeof record.locationId === "string") &&
    typeof record.storedPaymentMandateId === "string" &&
    record.storedPaymentMandateId.length > 0
  )
}

/**
 * Classifies only persisted, mutually exclusive saved-method identities. The
 * downstream finalizer re-reads and locks the same records before granting an
 * entitlement, so this dispatch cannot replace its full identity checks.
 */
export function classifySucceededSavedMethodSettlement(
  operation: SavedMethodSettlementIdentity
): SavedMethodSettlementKind {
  if (
    operation.type !== "CHARGE_SAVED_METHOD" ||
    operation.status !== "SUCCEEDED" ||
    !operation.paymentId
  ) {
    return "UNCLASSIFIED"
  }

  const agreement = operation.providerBillingAgreement
  const attempt = operation.membershipBillingAttempt
  const exactAgreement =
    Boolean(agreement) &&
    agreement!.id === operation.providerBillingAgreementId &&
    agreement!.billingMode === "CURRENT_SCHEDULED"
  const parentCount = agreement
    ? Number(Boolean(agreement.clientBookingPlanId)) +
      Number(Boolean(agreement.vaultSubscriberId)) +
      Number(Boolean(agreement.vaultBundleSubscriptionId))
    : 0

  if (
    exactAgreement &&
    parentCount === 1 &&
    agreement!.clientBookingPlanId &&
    !agreement!.vaultSubscriberId &&
    !agreement!.vaultBundleSubscriptionId &&
    attempt?.paymentOperationId === operation.id &&
    attempt.paymentId === operation.paymentId &&
    attempt.providerBillingAgreementId === agreement!.id &&
    attempt.clientBookingPlanId === agreement!.clientBookingPlanId
  ) {
    return "MEMBERSHIP_RENEWAL"
  }

  const packRenewal = parseProviderPackRenewalRequestMetadata(
    operation.requestMetadata
  )
  if (
    exactAgreement &&
    parentCount === 1 &&
    agreement!.clientBookingPlanId &&
    !agreement!.vaultSubscriberId &&
    !agreement!.vaultBundleSubscriptionId &&
    !attempt &&
    packRenewal?.plan.planId === agreement!.clientBookingPlanId &&
    packRenewal.plan.providerBillingAgreementId === agreement!.id
  ) {
    return "PACK_RENEWAL"
  }

  if (
    exactAgreement &&
    parentCount === 1 &&
    agreement!.vaultSubscriberId &&
    !agreement!.clientBookingPlanId &&
    !agreement!.vaultBundleSubscriptionId &&
    !attempt
  ) {
    return "VAULT_RENEWAL"
  }

  if (
    !operation.providerBillingAgreementId &&
    !agreement &&
    !attempt &&
    requestPurpose(operation.requestMetadata) === "STORE_ORDER"
  ) {
    return "STORE_ORDER"
  }


  if (
    !operation.providerBillingAgreementId &&
    !agreement &&
    !attempt &&
    isExactManualSavedMethodChargeMetadata(operation.requestMetadata)
  ) {
    return "NO_LOCAL_SETTLEMENT"
  }

  return "UNCLASSIFIED"
}

export function classifyUnsuccessfulSavedMethodSettlement(
  operation: SavedMethodSettlementIdentity
) {
  if (
    operation.type !== "CHARGE_SAVED_METHOD" ||
    !["TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"].includes(
      operation.status
    ) ||
    !operation.paymentId
  ) {
    return "UNCLASSIFIED" as const
  }
  const agreement = operation.providerBillingAgreement
  const attempt = operation.membershipBillingAttempt
  const parentCount = agreement
    ? Number(Boolean(agreement.clientBookingPlanId)) +
      Number(Boolean(agreement.vaultSubscriberId)) +
      Number(Boolean(agreement.vaultBundleSubscriptionId))
    : 0
  if (agreement &&
    agreement.id === operation.providerBillingAgreementId &&
    agreement.billingMode === "CURRENT_SCHEDULED" &&
    parentCount === 1 &&
    agreement.clientBookingPlanId &&
    !agreement.vaultSubscriberId &&
    !agreement.vaultBundleSubscriptionId &&
    attempt?.paymentOperationId === operation.id &&
    attempt.paymentId === operation.paymentId &&
    attempt.providerBillingAgreementId === agreement.id &&
    attempt.clientBookingPlanId === agreement.clientBookingPlanId) {
    return "MEMBERSHIP_RENEWAL" as const
  }
  const packRenewal = parseProviderPackRenewalRequestMetadata(
    operation.requestMetadata
  )
  if (
    agreement &&
    agreement.id === operation.providerBillingAgreementId &&
    agreement.billingMode === "CURRENT_SCHEDULED" &&
    parentCount === 1 &&
    agreement.clientBookingPlanId &&
    !agreement.vaultSubscriberId &&
    !agreement.vaultBundleSubscriptionId &&
    !attempt &&
    packRenewal?.plan.planId === agreement.clientBookingPlanId &&
    packRenewal.plan.providerBillingAgreementId === agreement.id
  ) {
    return "PACK_RENEWAL" as const
  }
  if (
    agreement &&
    agreement.id === operation.providerBillingAgreementId &&
    agreement.billingMode === "CURRENT_SCHEDULED" &&
    parentCount === 1 &&
    agreement.vaultSubscriberId &&
    !agreement.clientBookingPlanId &&
    !agreement.vaultBundleSubscriptionId &&
    !attempt
  ) {
    return "VAULT_RENEWAL" as const
  }
  if (
    !operation.providerBillingAgreementId &&
    !agreement &&
    !attempt &&
    isExactManualSavedMethodChargeMetadata(operation.requestMetadata)
  ) {
    return "NO_LOCAL_SETTLEMENT" as const
  }
  return "UNCLASSIFIED" as const
}

/** Runs the non-financial cleanup/settlement attached to a terminal checkout. */
export async function settleTerminalProviderCheckout(operation: {
  id: string
  type: string
  status: string
  requestMetadata: unknown
}) {
  if (operation.status === "SUCCEEDED") {
    if (operation.type === "CHARGE_SAVED_METHOD") {
      const { db } = await import("@/lib/db")
      const persisted = await db.paymentOperation.findUnique({
        where: { id: operation.id },
        select: {
          id: true,
          type: true,
          status: true,
          paymentId: true,
          providerBillingAgreementId: true,
          requestMetadata: true,
          providerBillingAgreement: {
            select: {
              id: true,
              billingMode: true,
              clientBookingPlanId: true,
              vaultSubscriberId: true,
              vaultBundleSubscriptionId: true,
            },
          },
          membershipBillingAttempt: {
            select: {
              paymentId: true,
              paymentOperationId: true,
              providerBillingAgreementId: true,
              clientBookingPlanId: true,
            },
          },
        },
      })
      if (!persisted) {
        throw new Error("SAVED_METHOD_SETTLEMENT_OPERATION_NOT_FOUND")
      }

      const settlementKind = classifySucceededSavedMethodSettlement(persisted)
      if (settlementKind === "MEMBERSHIP_RENEWAL") {
        const { settleSucceededProviderNeutralMembershipRenewalOperation } =
          await import("./provider-recurring-billing-service")
        const settlement =
          await settleSucceededProviderNeutralMembershipRenewalOperation({
            paymentOperationId: persisted.id,
          })
        if (
          settlement.kind !== "SETTLED" &&
          settlement.kind !== "ALREADY_SETTLED"
        ) {
          throw new Error("MEMBERSHIP_ENTITLEMENT_REVIEW_REQUIRED")
        }
        return
      }
      if (settlementKind === "PACK_RENEWAL") {
        const { settleSucceededProviderNeutralPackRenewalOperation } =
          await import("./provider-pack-recurring-billing-service")
        const settlement =
          await settleSucceededProviderNeutralPackRenewalOperation({
            paymentOperationId: persisted.id,
          })
        if (
          settlement.kind !== "SETTLED" &&
          settlement.kind !== "ALREADY_SETTLED"
        ) {
          throw new Error("PACK_ENTITLEMENT_REVIEW_REQUIRED")
        }
        return
      }
      if (settlementKind === "VAULT_RENEWAL") {
        const { settleSucceededProviderVaultRenewal } = await import(
          "./provider-vault-recurring-billing-service"
        )
        await settleSucceededProviderVaultRenewal(persisted.id)
        return
      }
      if (settlementKind === "STORE_ORDER") {
        await fulfillSucceededProviderCheckout(persisted)
        return
      }
      if (settlementKind === "NO_LOCAL_SETTLEMENT") return
      throw new Error("SAVED_METHOD_SETTLEMENT_IDENTITY_UNCLASSIFIED")
    }
    await fulfillSucceededProviderCheckout(operation)
    return
  }
  if (
    operation.type === "CHARGE_SAVED_METHOD" &&
    ["TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"].includes(
      operation.status
    )
  ) {
    const { db } = await import("@/lib/db")
    const persisted = await db.paymentOperation.findUnique({
      where: { id: operation.id },
      select: {
        id: true,
        type: true,
        status: true,
        paymentId: true,
        providerBillingAgreementId: true,
        requestMetadata: true,
        providerBillingAgreement: {
          select: {
            id: true,
            billingMode: true,
            clientBookingPlanId: true,
            vaultSubscriberId: true,
            vaultBundleSubscriptionId: true,
          },
        },
        membershipBillingAttempt: {
          select: {
            paymentId: true,
            paymentOperationId: true,
            providerBillingAgreementId: true,
            clientBookingPlanId: true,
          },
        },
      },
    })
    if (!persisted) {
      throw new Error("SAVED_METHOD_FAILURE_OPERATION_NOT_FOUND")
    }
    const settlementKind =
      classifyUnsuccessfulSavedMethodSettlement(persisted)
    if (settlementKind === "MEMBERSHIP_RENEWAL") {
      const { settleFailedProviderNeutralMembershipRenewalOperation } =
        await import("./provider-recurring-billing-service")
      await settleFailedProviderNeutralMembershipRenewalOperation({
        paymentOperationId: persisted.id,
      })
      return
    }
    if (settlementKind === "PACK_RENEWAL") {
      const { settleFailedProviderNeutralPackRenewalOperation } =
        await import("./provider-pack-recurring-billing-service")
      await settleFailedProviderNeutralPackRenewalOperation({
        paymentOperationId: persisted.id,
      })
      return
    }
    if (settlementKind === "VAULT_RENEWAL") {
      const { settleFailedProviderVaultRenewalOperation } = await import(
        "./provider-vault-recurring-billing-service"
      )
      await settleFailedProviderVaultRenewalOperation({
        paymentOperationId: persisted.id,
      })
      return
    }
    if (settlementKind === "NO_LOCAL_SETTLEMENT") return
    const metadata = parseProviderCheckoutRequestMetadata(
      persisted.requestMetadata
    )
    if (metadata?.purpose === "STORE_ORDER") {
      const { finalizeGenericStoreCheckoutFailure } = await import(
        "./provider-store-order"
      )
      await finalizeGenericStoreCheckoutFailure(persisted.id)
      return
    }
    throw new Error("SAVED_METHOD_FAILURE_SETTLEMENT_IDENTITY_UNCLASSIFIED")
  }
  if (
    operation.type !== "CREATE_PAYMENT" ||
    (operation.status !== "TERMINAL_FAILED" && operation.status !== "CANCELED")
  ) {
    return
  }
  const metadata = parseProviderCheckoutRequestMetadata(operation.requestMetadata)
  if (!metadata) {
    throw new Error("CHECKOUT_FAILURE_SETTLEMENT_IDENTITY_UNCLASSIFIED")
  }
  if (metadata.purpose === "STORE_ORDER") {
    const { settleGenericStoreCheckout } = await import("./provider-store-order")
    await settleGenericStoreCheckout(operation.id)
  }
}
