import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildSubscriptionReconciliationReport,
  calculateMissedCycles,
  type ReconciliationBookingPlanInput,
  type ReconciliationPaymentInput,
  type ReconciliationProviderBillingAgreementInput,
  type ReconciliationProviderAccountInput,
} from "../../src/lib/subscription-reconciliation"
import {
  collectSubscriptionReconciliationData,
  parseSubscriptionReconciliationArguments,
  SUBSCRIPTION_RECONCILIATION_READ_ONLY_STATEMENT,
} from "../report-subscription-reconciliation"

const asOf = new Date("2026-08-04T12:00:00.000Z")

assert.deepEqual(
  calculateMissedCycles({
    asOf,
    nextChargeAt: "2026-07-01T12:00:00.000Z",
    billingInterval: "month",
    billingIntervalCount: 1,
    expectedToRenew: true,
    isProviderManaged: false,
    isBalanceTriggeredPack: false,
  }),
  {
    count: 2,
    firstDueAt: "2026-07-01T12:00:00.000Z",
    lastDueAt: "2026-08-01T12:00:00.000Z",
    nextUndueAt: "2026-09-01T12:00:00.000Z",
    truncated: false,
    basis: "LOCAL_SCHEDULE",
  },
)

assert.equal(
  calculateMissedCycles({
    asOf,
    expectedToRenew: true,
    isProviderManaged: true,
    isBalanceTriggeredPack: false,
  }).basis,
  "PROVIDER_MANAGED_NOT_QUERIED",
)
assert.equal(
  calculateMissedCycles({
    asOf,
    expectedToRenew: true,
    isProviderManaged: false,
    isBalanceTriggeredPack: true,
  }).basis,
  "BALANCE_TRIGGERED_NOT_SCHEDULED",
)
assert.equal(
  calculateMissedCycles({
    asOf,
    expectedToRenew: false,
    isProviderManaged: false,
    isBalanceTriggeredPack: false,
  }).count,
  0,
)

const studio = { id: "studio_1", name: "Example Studio", subdomain: "example" }
const client = {
  id: "client_1",
  email: "member@example.com",
  firstName: "Example",
  lastName: "Member",
  isActive: true,
  credits: 4,
}
const succeededPayment = {
  id: "payment_1",
  amount: 5000,
  currency: "eur",
  status: "SUCCEEDED",
  createdAt: "2026-06-01T12:00:00.000Z",
  stripePaymentIntentId: "pi_paid",
  stripeConnectedAccountId: "acct_studio",
  stripeProcessor: "PRIMARY",
}

function providerAccount(input: {
  id: string
  provider: string
  externalMerchantAccountId: string
}): ReconciliationProviderAccountInput {
  return { ...input, status: "ACTIVE" }
}

function providerAgreement(input: {
  id: string
  billingMode: "CURRENT_SCHEDULED" | "PROVIDER_MANAGED"
  status?: string
  provider?: string
  accountId?: string
  merchantAccountId?: string
  customerId?: string
  externalCustomerId?: string
  paymentMethodId?: string | null
  externalPaymentMethodId?: string | null
  externalSubscriptionId?: string | null
  operationStatus?: string | null
  operationPayment?: ReconciliationPaymentInput | null
}): ReconciliationProviderBillingAgreementInput {
  const account = providerAccount({
    id: input.accountId || `provider_account_${input.id}`,
    provider: input.provider || "RYFT",
    externalMerchantAccountId: input.merchantAccountId || `merchant_${input.id}`,
  })
  const operationStatus = input.operationStatus || null
  return {
    id: input.id,
    version: 1,
    billingMode: input.billingMode,
    externalSubscriptionId: input.externalSubscriptionId ?? null,
    status: input.status || "ACTIVE",
    effectiveFrom: "2026-05-01T12:00:00.000Z",
    currentPeriodStart: "2026-07-01T12:00:00.000Z",
    currentPeriodEnd: "2026-08-01T12:00:00.000Z",
    cancelAtPeriodEnd: false,
    createdAt: "2026-05-01T12:00:00.000Z",
    updatedAt: "2026-07-01T12:00:00.000Z",
    providerAccount: account,
    providerCustomer: {
      id: input.customerId || `provider_customer_${input.id}`,
      externalCustomerId: input.externalCustomerId || `customer_${input.id}`,
      status: "ACTIVE",
    },
    providerPaymentMethod: input.paymentMethodId === null
      ? null
      : {
          id: input.paymentMethodId || `provider_method_${input.id}`,
          externalPaymentMethodId:
            input.externalPaymentMethodId || `method_${input.id}`,
          status: "ACTIVE",
          reusable: true,
        },
    storedPaymentMandate: {
      id: `mandate_${input.id}`,
      externalMandateId: `external_mandate_${input.id}`,
      usage: "RECURRING",
      status: "ACTIVE",
    },
    operations: operationStatus
      ? [
          {
            id: `operation_${input.id}`,
            type: "CHARGE_SAVED_METHOD",
            status: operationStatus,
            providerResourceId: `resource_${input.id}`,
            providerRequestId: `request_${input.id}`,
            amountMinor: 5000,
            currency: "eur",
            lastAttemptAt: "2026-07-01T12:01:00.000Z",
            createdAt: "2026-07-01T12:00:00.000Z",
            updatedAt: "2026-07-01T12:01:00.000Z",
            providerAccount: account,
            providerBillingAgreement: { id: input.id },
            payment: input.operationPayment || null,
          },
        ]
      : [],
  }
}

const currentScheduledAgreement = providerAgreement({
  id: "agreement_current",
  billingMode: "CURRENT_SCHEDULED",
  provider: "RYFT",
  accountId: "provider_account_ryft",
  merchantAccountId: "ryft_merchant_studio",
  customerId: "provider_customer_ryft",
  externalCustomerId: "ryft_customer_member",
  paymentMethodId: "provider_method_ryft",
  externalPaymentMethodId: "ryft_method_member",
})

const providerManagedAgreement = providerAgreement({
  id: "agreement_managed",
  billingMode: "PROVIDER_MANAGED",
  provider: "SQUARE",
  accountId: "provider_account_square",
  merchantAccountId: "square_location_studio",
  customerId: "provider_customer_square",
  externalCustomerId: "square_customer_member",
  paymentMethodId: null,
  externalSubscriptionId: "square_subscription_member",
  operationStatus: "OUTCOME_UNKNOWN",
})

function bookingPlan(
  overrides: Partial<ReconciliationBookingPlanInput> = {},
): ReconciliationBookingPlanInput {
  return {
    id: "plan_internal",
    kind: "MEMBERSHIP",
    status: "active",
    title: "Ten classes monthly",
    autoRenew: true,
    creditsPerInterval: 10,
    pricePerCycle: 50,
    currency: "eur",
    billingInterval: "month",
    billingIntervalCount: 1,
    currentIntervalStart: "2026-06-01T12:00:00.000Z",
    currentIntervalEnd: "2026-07-01T12:00:00.000Z",
    // Dunning may move nextChargeAt to a retry window. The billing attempt's
    // original unpaid period must remain the reconciliation anchor.
    nextChargeAt: "2026-07-04T12:00:00.000Z",
    stripePaymentMethodId: "pm_saved",
    stripeConnectedAccountId: "acct_studio",
    stripeCustomerId: "cus_member",
    stripeProcessor: "PRIMARY",
    locationId: "location_1",
    locationName: "Main Studio",
    source: "booking_checkout",
    createdAt: "2026-05-01T12:00:00.000Z",
    updatedAt: "2026-07-02T12:00:00.000Z",
    studio,
    client,
    billingAttempts: [
      {
        id: "attempt_1",
        billingPeriodStart: "2026-07-01T12:00:00.000Z",
        billingPeriodEnd: "2026-08-01T12:00:00.000Z",
        attemptNumber: 1,
        scheduledFor: "2026-07-01T12:00:00.000Z",
        attemptedAt: "2026-07-01T12:01:00.000Z",
        status: "FAILED",
        declineCode: "insufficient_funds",
        failureBucket: "SOFT",
        retryDecision: "RETRY_SCHEDULED",
      },
    ],
    creditGrants: [
      {
        id: "grant_1",
        kind: "MEMBERSHIP",
        status: "ACTIVE",
        totalCredits: 10,
        remainingCredits: 4,
        startsAt: "2026-06-01T12:00:00.000Z",
        grantedAt: "2026-06-01T12:00:00.000Z",
        paymentId: succeededPayment.id,
        payment: succeededPayment,
      },
    ],
    creditLedger: [
      {
        id: "ledger_debit",
        delta: -6,
        reason: "booking_credit",
        createdAt: "2026-06-15T12:00:00.000Z",
      },
      {
        id: "ledger_reservation",
        delta: 0,
        reason: "membership_future_booking",
        createdAt: "2026-07-10T12:00:00.000Z",
        bookingId: "booking_future",
        booking: {
          id: "booking_future",
          status: "CONFIRMED",
          classSession: {
            startTime: "2026-08-15T09:00:00.000Z",
            location: { id: "location_1", name: "Main Studio" },
          },
        },
      },
    ],
    ...overrides,
  }
}

const report = buildSubscriptionReconciliationReport({
  asOf,
  studioFilter: "example",
  includePersonalData: false,
  bookingPlans: [
    bookingPlan({ providerBillingAgreements: [currentScheduledAgreement] }),
    bookingPlan({
      id: "plan_pack",
      kind: "PACK",
      title: "Auto pack",
      nextChargeAt: null,
      billingInterval: null,
      billingIntervalCount: null,
      billingAttempts: [],
      creditGrants: [],
      creditLedger: [],
    }),
    bookingPlan({
      id: "plan_provider",
      stripeSubscriptionId: null,
      stripePaymentMethodId: null,
      stripeConnectedAccountId: null,
      stripeCustomerId: null,
      providerBillingAgreements: [providerManagedAgreement],
      billingAttempts: [],
      creditGrants: [],
      creditLedger: [],
    }),
    bookingPlan({
      id: "plan_unknown",
      providerBillingAgreements: [
        providerAgreement({
          id: "agreement_ambiguous_current",
          billingMode: "CURRENT_SCHEDULED",
        }),
        providerAgreement({
          id: "agreement_ambiguous_managed",
          billingMode: "PROVIDER_MANAGED",
          provider: "MOLLIE",
          externalSubscriptionId: "mollie_subscription_ambiguous",
        }),
      ],
      billingAttempts: [],
      creditGrants: [],
      creditLedger: [],
    }),
    bookingPlan({
      id: "plan_imported_cancelled",
      kind: "PACK",
      status: "cancelled",
      title: "Imported historical pack",
      autoRenew: false,
      cancelledAt: "2026-01-01T12:00:00.000Z",
      source: "legitfit_import",
      sourceFile: "members.csv",
      sourceRow: 42,
      nextChargeAt: null,
      billingInterval: null,
      billingIntervalCount: null,
      billingAttempts: [],
      creditGrants: [],
      creditLedger: [],
    }),
  ],
  vaultSubscribers: [
    {
      id: "vault_1",
      status: "active",
      interval: "monthly",
      startedAt: "2026-01-01T00:00:00.000Z",
      currentPeriodStart: "2026-06-01T00:00:00.000Z",
      currentPeriodEnd: "2026-07-01T00:00:00.000Z",
      stripeSubscriptionId: null,
      stripeConnectedAccountId: null,
      stripeProcessor: "PRIMARY",
      paidAmount: 2000,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
      providerBillingAgreements: [
        providerAgreement({
          id: "agreement_vault_paused",
          billingMode: "CURRENT_SCHEDULED",
          status: "PAUSED",
          provider: "CHECKOUT_COM",
          operationStatus: "SUCCEEDED",
          operationPayment: {
            ...succeededPayment,
            id: "payment_vault_provider",
            stripePaymentIntentId: null,
            stripeConnectedAccountId: null,
            stripeProcessor: null,
            provider: "CHECKOUT_COM",
            providerTransactionId: "pay_checkout_vault",
          },
        }),
      ],
      client,
      plan: { id: "vault_plan", name: "Vault", currency: "eur", studio },
    },
  ],
  vaultBundleSubscriptions: [
    {
      id: "bundle_sub_1",
      status: "cancelled",
      startedAt: "2025-01-01T00:00:00.000Z",
      currentPeriodStart: "2025-01-01T00:00:00.000Z",
      currentPeriodEnd: "2025-02-01T00:00:00.000Z",
      cancelledAt: "2025-02-01T00:00:00.000Z",
      stripeSubscriptionId: "sub_bundle",
      providerBillingAgreements: [
        providerAgreement({
          id: "agreement_bundle_broken",
          billingMode: "PROVIDER_MANAGED",
          status: "BROKEN",
          provider: "ADYEN",
          externalSubscriptionId: "adyen_subscription_bundle",
        }),
      ],
      client,
      bundle: {
        id: "bundle_1",
        title: "Course bundle",
        currency: "eur",
        subscriptionInterval: "monthly",
        studio,
      },
    },
  ],
})

const refundedPayment: ReconciliationPaymentInput = {
  ...succeededPayment,
  id: "payment_refunded",
  status: "REFUNDED",
}
const refundedReport = buildSubscriptionReconciliationReport({
  asOf,
  studioFilter: "example",
  includePersonalData: false,
  bookingPlans: [
    bookingPlan({
      id: "plan_refunded_credits",
      billingAttempts: [],
      creditLedger: [],
      creditGrants: [
        {
          id: "grant_refunded",
          kind: "MEMBERSHIP",
          status: "ACTIVE",
          totalCredits: 10,
          remainingCredits: 10,
          startsAt: "2026-06-01T12:00:00.000Z",
          grantedAt: "2026-06-01T12:00:00.000Z",
          paymentId: refundedPayment.id,
          payment: refundedPayment,
        },
      ],
    }),
  ],
  vaultSubscribers: [
    {
      id: "vault_refunded",
      status: "active",
      interval: "monthly",
      startedAt: "2026-01-01T00:00:00.000Z",
      currentPeriodStart: "2026-08-01T00:00:00.000Z",
      currentPeriodEnd: "2026-09-01T00:00:00.000Z",
      stripeSubscriptionId: null,
      stripeConnectedAccountId: null,
      stripeProcessor: null,
      paidAmount: 2000,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
      providerBillingAgreements: [
        providerAgreement({
          id: "agreement_vault_refunded",
          billingMode: "CURRENT_SCHEDULED",
          operationStatus: "SUCCEEDED",
          operationPayment: refundedPayment,
        }),
      ],
      client,
      plan: { id: "vault_plan_refunded", name: "Vault", currency: "eur", studio },
    },
  ],
  vaultBundleSubscriptions: [],
})
const refundedCreditPlan = refundedReport.bookingPlans[0]
assert.equal(refundedCreditPlan.lastSuccessfulPayment, null)
assert.equal(refundedCreditPlan.lastSettledPayment?.id, refundedPayment.id)
assert.ok(
  refundedCreditPlan.risks.includes("CREDITS_WITHOUT_LINKED_SUCCESSFUL_PAYMENT")
)
assert.ok(refundedCreditPlan.risks.includes("CREDITS_LINKED_TO_REFUNDED_PAYMENT"))
assert.equal(refundedReport.vaultSubscribers[0].lastSuccessfulPayment, null)
assert.equal(
  refundedReport.vaultSubscribers[0].lastSettledPayment?.id,
  refundedPayment.id
)
assert.ok(
  refundedReport.vaultSubscribers[0].risks.includes(
    "LATEST_SETTLED_PAYMENT_REFUNDED_OR_PARTIAL"
  )
)

assert.equal(report.safety.mode, "READ_ONLY")
assert.equal(report.safety.providerCallsMade, false)
assert.equal(report.safety.databaseWritesMade, false)
assert.equal(report.summary.totalRecords, 7)
assert.equal(report.summary.classifications.INTERNAL_MEMBERSHIP, 2)
assert.equal(report.summary.classifications.AUTO_RENEW_PACK, 1)
assert.equal(report.summary.classifications.PROVIDER_MANAGED_BOOKING_PLAN, 1)
assert.equal(report.summary.classifications.NON_RENEWING_PACK, 1)
assert.equal(report.summary.classifications.VAULT_SUBSCRIPTION, 1)
assert.equal(report.summary.classifications.VAULT_BUNDLE_SUBSCRIPTION, 1)
assert.equal(report.summary.importedPlans, 1)
assert.equal(report.summary.inactiveOrCancelled, 2)
assert.equal(report.summary.plansWithMissedLocalCycles, 1)
assert.equal(report.summary.totalEstimatedMissedLocalCycles, 2)
assert.equal(report.summary.billingModes.CURRENT_SCHEDULED, 3)
assert.equal(report.summary.billingModes.PROVIDER_MANAGED, 2)
assert.equal(report.summary.billingModes.UNKNOWN, 1)
assert.equal(report.summary.billingModes.NOT_APPLICABLE, 1)
assert.equal(report.summary.providerBillingStates.OUTCOME_UNKNOWN, 1)
assert.equal(report.summary.providerBillingStates.PAUSED, 1)
assert.equal(report.summary.providerBillingStates.BROKEN, 1)
assert.equal(report.summary.providerBillingStates.UNKNOWN, 1)
assert.equal(report.summary.providerBillingAgreements, 6)
assert.equal(report.summary.providerOperations, 2)
assert.equal(report.summary.outcomeUnknownProviderOperations, 1)

const internal = report.bookingPlans.find((record) => record.id === "plan_internal")
assert.ok(internal)
assert.equal(internal.client.email, "m***@example.com")
assert.equal(internal.client.name, null)
assert.equal(internal.missedCycles.count, 2)
assert.equal(internal.missedCycles.firstDueAt, "2026-07-01T12:00:00.000Z")
assert.equal(
  internal.plan.reconciliationScheduleAnchorSource,
  "OLDEST_UNRESOLVED_BILLING_ATTEMPT",
)
assert.equal(internal.lastSuccessfulPayment?.id, "payment_1")
assert.equal(internal.credits.totalCreditsEverGranted, 10)
assert.equal(internal.credits.currentGrantTotal, 10)
assert.equal(internal.credits.currentGrantRemaining, 4)
assert.equal(internal.credits.ledgerDebits, 6)
assert.equal(internal.credits.creditsSpentFromLedger, 6)
assert.equal(internal.futureReservations.count, 1)
assert.equal(internal.futureReservations.earliestClassAt, "2026-08-15T09:00:00.000Z")
assert.ok(internal.risks.includes("MISSED_LOCAL_BILLING_CYCLES"))
assert.ok(internal.risks.includes("LATEST_BILLING_ATTEMPT_NOT_SUCCEEDED"))
assert.ok(internal.risks.includes("FUTURE_RESERVATIONS_EXPOSED_TO_BILLING_FAILURE"))
assert.equal(internal.billingAuthority.mode, "CURRENT_SCHEDULED")
assert.equal(internal.billingAuthority.state, "ACTIVE")
assert.equal(internal.providerReferences.provider, "RYFT")
assert.equal(internal.providerReferences.providerAccountId, "provider_account_ryft")
assert.equal(internal.providerReferences.externalMerchantAccountId, "ryft_merchant_studio")
assert.equal(internal.providerReferences.providerCustomerId, "provider_customer_ryft")
assert.equal(internal.providerReferences.externalCustomerId, "ryft_customer_member")
assert.equal(internal.providerReferences.providerPaymentMethodId, "provider_method_ryft")
assert.equal(internal.providerReferences.externalPaymentMethodId, "ryft_method_member")
assert.equal(internal.providerReferences.billingAgreementId, "agreement_current")

const provider = report.bookingPlans.find((record) => record.id === "plan_provider")
assert.equal(provider?.missedCycles.basis, "PROVIDER_MANAGED_NOT_QUERIED")
assert.equal(provider?.missedCycles.count, null)
assert.ok(provider?.risks.includes("PROVIDER_SUBSCRIPTION_STATE_NOT_CHECKED"))
assert.equal(provider?.billingAuthority.mode, "PROVIDER_MANAGED")
assert.equal(provider?.billingAuthority.state, "OUTCOME_UNKNOWN")
assert.equal(provider?.providerReferences.provider, "SQUARE")
assert.equal(provider?.providerReferences.externalSubscriptionId, "square_subscription_member")
assert.equal(provider?.providerOperations[0]?.status, "OUTCOME_UNKNOWN")
assert.ok(provider?.risks.includes("PROVIDER_OPERATION_OUTCOME_UNKNOWN"))

const legacyStripeReport = buildSubscriptionReconciliationReport({
  asOf,
  studioFilter: "example",
  includePersonalData: false,
  bookingPlans: [
    bookingPlan({
      id: "legacy_stripe_provider_managed",
      stripeSubscriptionId: "sub_legacy_stripe",
      providerBillingAgreements: [],
      billingAttempts: [],
      creditGrants: [],
      creditLedger: [],
    }),
  ],
  vaultSubscribers: [],
  vaultBundleSubscriptions: [],
})
const legacyStripe = legacyStripeReport.bookingPlans[0]
assert.equal(legacyStripe.billingAuthority.mode, "PROVIDER_MANAGED")
assert.equal(legacyStripe.billingAuthority.source, "LEGACY_STRIPE_SUBSCRIPTION_REFERENCE")
assert.equal(legacyStripe.billingAuthority.state, "UNKNOWN")
assert.equal(legacyStripe.missedCycles.basis, "PROVIDER_MANAGED_NOT_QUERIED")
assert.equal(legacyStripe.missedCycles.count, null)
assert.equal(legacyStripe.providerReferences.provider, "STRIPE")
assert.equal(legacyStripe.providerReferences.externalSubscriptionId, "sub_legacy_stripe")

const unknown = report.bookingPlans.find((record) => record.id === "plan_unknown")
assert.equal(unknown?.billingAuthority.mode, "UNKNOWN")
assert.equal(unknown?.billingAuthority.state, "UNKNOWN")
assert.equal(unknown?.missedCycles.count, null)
assert.ok(unknown?.risks.includes("MULTIPLE_CURRENT_PROVIDER_BILLING_AGREEMENTS"))
assert.ok(unknown?.risks.includes("PROVIDER_BILLING_STATE_UNKNOWN"))

const pack = report.bookingPlans.find((record) => record.id === "plan_pack")
assert.equal(pack?.missedCycles.basis, "BALANCE_TRIGGERED_NOT_SCHEDULED")
assert.equal(pack?.missedCycles.count, null)

const imported = report.bookingPlans.find((record) => record.id === "plan_imported_cancelled")
assert.ok(imported?.tags.includes("IMPORTED"))
assert.ok(imported?.tags.includes("INACTIVE_OR_CANCELLED"))
assert.equal(imported?.reviewInstruction, "NO_AUTOMATIC_ACTION")

assert.equal(report.vaultSubscribers[0].billingAuthority.mode, "CURRENT_SCHEDULED")
assert.equal(report.vaultSubscribers[0].billingAuthority.state, "PAUSED")
assert.equal(report.vaultSubscribers[0].providerReferences.provider, "CHECKOUT_COM")
assert.ok(report.vaultSubscribers[0].risks.includes("PROVIDER_BILLING_PAUSED"))
assert.ok(report.vaultSubscribers[0].risks.includes("ACTIVE_VAULT_PERIOD_HAS_ENDED"))
assert.equal(report.vaultSubscribers[0].lastSuccessfulPayment?.id, "payment_vault_provider")
assert.equal(
  report.vaultSubscribers[0].paymentHistoryAvailability,
  "PARTIAL_PROVIDER_OPERATION_RELATION",
)
assert.equal(report.vaultBundleSubscriptions[0].billingAuthority.mode, "PROVIDER_MANAGED")
assert.equal(report.vaultBundleSubscriptions[0].billingAuthority.state, "BROKEN")
assert.equal(report.vaultBundleSubscriptions[0].providerReferences.provider, "ADYEN")
assert.ok(report.vaultBundleSubscriptions[0].risks.includes("PROVIDER_BILLING_BROKEN"))

assert.deepEqual(
  parseSubscriptionReconciliationArguments(
    ["--", "--studio=Example", "--as-of=2026-08-04T12:00:00.000Z", "--pretty"],
    new Date("2020-01-01T00:00:00.000Z"),
  ),
  {
    studio: "example",
    allStudios: false,
    asOf,
    includePersonalData: false,
    summaryOnly: false,
    pretty: true,
  },
)
assert.throws(
  () => parseSubscriptionReconciliationArguments([], asOf),
  /Choose exactly one scope/,
)
assert.throws(
  () => parseSubscriptionReconciliationArguments(["--studio=example", "--all-studios"], asOf),
  /Choose exactly one scope/,
)
assert.throws(
  () => parseSubscriptionReconciliationArguments(["--all-studios", "--apply"], asOf),
  /Unknown argument/,
)

const readerCalls: Array<{ model: string; args: unknown }> = []
const fakeReader = {
  clientBookingPlan: {
    findMany: async (args: unknown) => {
      readerCalls.push({ model: "clientBookingPlan", args })
      return []
    },
  },
  vaultSubscriber: {
    findMany: async (args: unknown) => {
      readerCalls.push({ model: "vaultSubscriber", args })
      return []
    },
  },
  vaultBundleSubscription: {
    findMany: async (args: unknown) => {
      readerCalls.push({ model: "vaultBundleSubscription", args })
      return []
    },
  },
}

void collectSubscriptionReconciliationData(fakeReader, "example").then((data) => {
  assert.deepEqual(data, {
    bookingPlans: [],
    vaultSubscribers: [],
    vaultBundleSubscriptions: [],
  })
  assert.deepEqual(
    readerCalls.map((call) => call.model),
    ["clientBookingPlan", "vaultSubscriber", "vaultBundleSubscription"],
  )
  for (const call of readerCalls) {
    assert.deepEqual(
      (call.args as { where: unknown }).where,
      call.model === "clientBookingPlan"
        ? { studio: { subdomain: "example" } }
        : call.model === "vaultSubscriber"
          ? { plan: { studio: { subdomain: "example" } } }
          : { bundle: { studio: { subdomain: "example" } } },
    )
  }
  const bookingPlanSelect = (
    readerCalls.find((call) => call.model === "clientBookingPlan")?.args as {
      select: Record<string, unknown>
    }
  ).select
  const vaultSubscriberSelect = (
    readerCalls.find((call) => call.model === "vaultSubscriber")?.args as {
      select: Record<string, unknown>
    }
  ).select
  const vaultBundleSelect = (
    readerCalls.find((call) => call.model === "vaultBundleSubscription")?.args as {
      select: Record<string, unknown>
    }
  ).select
  assert.ok(bookingPlanSelect.providerBillingAgreements)
  assert.ok(vaultSubscriberSelect.providerBillingAgreements)
  assert.ok(vaultBundleSelect.providerBillingAgreements)
  assert.match(JSON.stringify(bookingPlanSelect), /paymentOperation/)
  assert.match(JSON.stringify(bookingPlanSelect), /providerTransactionId/)
  assert.match(JSON.stringify(bookingPlanSelect), /externalMerchantAccountId/)
  assert.match(JSON.stringify(bookingPlanSelect), /externalCustomerId/)
  assert.match(JSON.stringify(bookingPlanSelect), /externalPaymentMethodId/)
  assert.doesNotMatch(JSON.stringify(bookingPlanSelect), /credential|signingSecret|emailSnapshot/)

  const runnerSource = readFileSync(
    join(process.cwd(), "scripts/report-subscription-reconciliation.ts"),
    "utf8",
  )
  assert.equal(SUBSCRIPTION_RECONCILIATION_READ_ONLY_STATEMENT, "SET TRANSACTION READ ONLY")
  assert.match(runnerSource, /SET TRANSACTION READ ONLY/)
  assert.match(runnerSource, /SHOW transaction_read_only/)
  assert.match(runnerSource, /isolationLevel: "RepeatableRead"/)
  assert.doesNotMatch(runnerSource, /from ["']stripe["']/)
  assert.doesNotMatch(runnerSource, /stripe-payment-processor/)
  assert.doesNotMatch(runnerSource, /getPaymentProviderAdapter|requirePaymentProviderAdapter|fetch\s*\(/)
  assert.doesNotMatch(runnerSource, /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/)
  assert.doesNotMatch(runnerSource, /--apply/)

  console.log("subscription reconciliation report logic tests passed")
})
