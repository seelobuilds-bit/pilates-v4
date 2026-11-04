import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { buildVaultAffiliateSale } from "@/lib/vault-affiliate-commission"
import {
  buildVaultCoursePaymentReference,
  buildVaultPaymentReference,
} from "@/lib/vault-subscription-safety"
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"
import {
  createVerifiedProviderBillingAgreement,
  recordVerifiedStoredPaymentAuthority,
} from "./provider-recurring-billing-service"
import { parsePersistedRecurringConsent } from "./provider-recurring-checkout"
import { getPaymentProviderExecutionResolver } from "./provider-platform-runtime"
import { normalizePaymentCurrency } from "./provider-types"
import { verifyAndPersistCustomerSavedMethod } from "./provider-booking-finalization"

const MAX_VAULT_AMOUNT_MINOR = 100_000_000

type ProviderVaultBasePlan = Readonly<{
  version: 1
  purchaseAttemptId: string
  studioId: string
  clientId: string
  currency: string
  paymentAmountMinor: number
}>

export type ProviderVaultCoursePlan = ProviderVaultBasePlan &
  Readonly<{
    kind: "provider_vault_course"
    courseId: string
    courseTitle: string
    accessType: "LIFETIME" | "TIME_LIMITED" | "DRIP"
    accessDays: number | null
    affiliateLinkId: string | null
  }>

export type ProviderVaultSubscriptionPlan = ProviderVaultBasePlan &
  Readonly<{
    kind: "provider_vault_subscription"
    planId: string
    planName: string
    interval: "monthly" | "quarterly" | "yearly"
    recurringConsentVersion: number
    recurringConsentTermsTextHash: string
  }>

export type ProviderVaultSettlementPlan =
  | ProviderVaultCoursePlan
  | ProviderVaultSubscriptionPlan

export class ProviderVaultCheckoutError extends Error {
  constructor(
    readonly code:
      | "VAULT_PLAN_INVALID"
      | "VAULT_CHECKOUT_NOT_FOUND"
      | "VAULT_CHECKOUT_NOT_SUCCEEDED"
      | "VAULT_CHECKOUT_IDENTITY_MISMATCH"
      | "VAULT_REFUND_CONFLICT"
      | "VAULT_ENTITLEMENT_CONFLICT"
      | "VAULT_RECURRING_AUTHORITY_REQUIRED",
    message: string
  ) {
    super(message)
    this.name = "ProviderVaultCheckoutError"
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`
}

function exactKeys(
  record: Record<string, unknown>,
  expected: readonly string[],
  label: string
) {
  if (canonicalJson(Object.keys(record).sort()) !== canonicalJson([...expected].sort())) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      `${label} contains missing or unknown fields`
    )
  }
}

function requiredString(value: unknown, label: string, maxLength = 500) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maxLength ||
    /[\0]/.test(value)
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      `${label} is invalid`
    )
  }
  return value.trim()
}

function requiredPositiveMinor(value: unknown) {
  if (
    !Number.isSafeInteger(value) ||
    Number(value) <= 0 ||
    Number(value) > MAX_VAULT_AMOUNT_MINOR
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      "Vault payment amount is invalid"
    )
  }
  return Number(value)
}

function parseBase(record: Record<string, unknown>) {
  if (record.version !== 1) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      "Vault settlement plan version is unsupported"
    )
  }
  const purchaseAttemptId = requiredString(
    record.purchaseAttemptId,
    "Vault purchase attempt",
    128
  )
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(purchaseAttemptId)) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      "Vault purchase attempt is invalid"
    )
  }
  return {
    version: 1 as const,
    purchaseAttemptId,
    studioId: requiredString(record.studioId, "Studio"),
    clientId: requiredString(record.clientId, "Client"),
    currency: normalizePaymentCurrency(record.currency),
    paymentAmountMinor: requiredPositiveMinor(record.paymentAmountMinor),
  }
}

const BASE_KEYS = [
  "version",
  "kind",
  "purchaseAttemptId",
  "studioId",
  "clientId",
  "currency",
  "paymentAmountMinor",
] as const

const COURSE_KEYS = [
  ...BASE_KEYS,
  "courseId",
  "courseTitle",
  "accessType",
  "accessDays",
  "affiliateLinkId",
] as const

const SUBSCRIPTION_KEYS = [
  ...BASE_KEYS,
  "planId",
  "planName",
  "interval",
  "recurringConsentVersion",
  "recurringConsentTermsTextHash",
] as const

export function parseProviderVaultSettlementPlan(
  value: unknown
): ProviderVaultSettlementPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      "Vault settlement plan is missing"
    )
  }
  const record = value as Record<string, unknown>
  const base = parseBase(record)
  if (record.kind === "provider_vault_course") {
    exactKeys(record, COURSE_KEYS, "Vault course settlement plan")
    if (
      record.accessType !== "LIFETIME" &&
      record.accessType !== "TIME_LIMITED" &&
      record.accessType !== "DRIP"
    ) {
      throw new ProviderVaultCheckoutError(
        "VAULT_PLAN_INVALID",
        "Vault course access type is invalid"
      )
    }
    const accessDays =
      record.accessDays === null
        ? null
        : Number.isSafeInteger(record.accessDays) &&
            Number(record.accessDays) > 0 &&
            Number(record.accessDays) <= 36_500
          ? Number(record.accessDays)
          : null
    if (record.accessType === "TIME_LIMITED" && accessDays === null) {
      throw new ProviderVaultCheckoutError(
        "VAULT_PLAN_INVALID",
        "Time-limited Vault access requires a valid duration"
      )
    }
    return Object.freeze({
      ...base,
      kind: "provider_vault_course" as const,
      courseId: requiredString(record.courseId, "Vault course"),
      courseTitle: requiredString(record.courseTitle, "Vault course title"),
      accessType: record.accessType,
      accessDays,
      affiliateLinkId:
        record.affiliateLinkId === null
          ? null
          : requiredString(record.affiliateLinkId, "Vault affiliate link"),
    })
  }
  if (record.kind === "provider_vault_subscription") {
    exactKeys(record, SUBSCRIPTION_KEYS, "Vault subscription settlement plan")
    if (
      record.interval !== "monthly" &&
      record.interval !== "quarterly" &&
      record.interval !== "yearly"
    ) {
      throw new ProviderVaultCheckoutError(
        "VAULT_PLAN_INVALID",
        "Vault billing interval is invalid"
      )
    }
    if (
      !Number.isSafeInteger(record.recurringConsentVersion) ||
      Number(record.recurringConsentVersion) < 1 ||
      !/^[a-f0-9]{64}$/.test(String(record.recurringConsentTermsTextHash || ""))
    ) {
      throw new ProviderVaultCheckoutError(
        "VAULT_PLAN_INVALID",
        "Vault recurring consent is invalid"
      )
    }
    return Object.freeze({
      ...base,
      kind: "provider_vault_subscription" as const,
      planId: requiredString(record.planId, "Vault subscription plan"),
      planName: requiredString(record.planName, "Vault subscription plan name"),
      interval: record.interval,
      recurringConsentVersion: Number(record.recurringConsentVersion),
      recurringConsentTermsTextHash: String(
        record.recurringConsentTermsTextHash
      ),
    })
  }
  throw new ProviderVaultCheckoutError(
    "VAULT_PLAN_INVALID",
    "Vault settlement kind is unsupported"
  )
}

export function buildProviderVaultCoursePlan(
  input: Omit<ProviderVaultCoursePlan, "version" | "kind">
) {
  return parseProviderVaultSettlementPlan({
    version: 1,
    kind: "provider_vault_course",
    ...input,
  }) as ProviderVaultCoursePlan
}

export function buildProviderVaultSubscriptionPlan(
  input: Omit<ProviderVaultSubscriptionPlan, "version" | "kind">
) {
  return parseProviderVaultSettlementPlan({
    version: 1,
    kind: "provider_vault_subscription",
    ...input,
  }) as ProviderVaultSubscriptionPlan
}

export function hashProviderVaultSettlementPlan(
  plan: ProviderVaultSettlementPlan
) {
  return createHash("sha256")
    .update(canonicalJson(parseProviderVaultSettlementPlan(plan)))
    .digest("hex")
}

function requestContext(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      "Vault checkout metadata is invalid"
    )
  }
  const metadata = value as Record<string, unknown>
  const context = metadata.context
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    throw new ProviderVaultCheckoutError(
      "VAULT_PLAN_INVALID",
      "Vault checkout context is invalid"
    )
  }
  return context as Record<string, unknown>
}

function responseReference(value: unknown, field: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const reference = (value as Record<string, unknown>)[field]
  return typeof reference === "string" && reference.trim()
    ? reference.trim()
    : null
}

async function loadVaultOperation(operationId: string) {
  return db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      providerAccount: {
        select: { id: true, provider: true, studioId: true },
      },
      payment: {
        include: {
          refunds: { select: { status: true } },
        },
      },
    },
  })
}

function assertVaultOperationIdentity(
  operation: NonNullable<Awaited<ReturnType<typeof loadVaultOperation>>>
) {
  const payment = operation.payment
  if (!payment || operation.type !== "CREATE_PAYMENT") {
    throw new ProviderVaultCheckoutError(
      "VAULT_CHECKOUT_NOT_FOUND",
      "Vault checkout was not found"
    )
  }
  const plan = parseProviderVaultSettlementPlan(payment.bookingSettlementPlan)
  const planHash = hashProviderVaultSettlementPlan(plan)
  const context = requestContext(operation.requestMetadata)
  if (
    context.providerVaultSettlementPlanHash !== planHash ||
    payment.bookingSettlementPlanHash !== planHash ||
    operation.studioId !== payment.studioId ||
    operation.providerAccount.studioId !== payment.studioId ||
    payment.providerAccountId !== operation.providerAccount.id ||
    payment.provider !== operation.providerAccount.provider ||
    payment.amountMinor !== operation.amountMinor ||
    operation.amountMinor !== payment.amount ||
    normalizePaymentCurrency(operation.currency) !==
      normalizePaymentCurrency(payment.currency) ||
    plan.studioId !== payment.studioId ||
    plan.clientId !== payment.clientId ||
    plan.paymentAmountMinor !== payment.amount ||
    plan.currency !== normalizePaymentCurrency(payment.currency) ||
    payment.locationId !== null
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_CHECKOUT_IDENTITY_MISMATCH",
      "Vault checkout does not match its pinned payment and settlement plan"
    )
  }
  return { payment, plan, context }
}

function hasRefundConflict(
  refunds: Array<{ status: string }>,
  paymentStatus: string
) {
  return (
    paymentStatus === "REFUNDED" ||
    paymentStatus === "PARTIALLY_REFUNDED" ||
    refunds.some((refund) =>
      ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"].includes(
        refund.status
      )
    )
  )
}

function vaultPeriodEnd(start: Date, interval: "monthly" | "quarterly" | "yearly") {
  const end = new Date(start)
  if (interval === "monthly") end.setMonth(end.getMonth() + 1)
  else if (interval === "quarterly") end.setMonth(end.getMonth() + 3)
  else end.setFullYear(end.getFullYear() + 1)
  return end
}

export async function finalizeGenericVaultCheckout(operationId: string) {
  const loaded = await loadVaultOperation(operationId)
  if (!loaded) {
    throw new ProviderVaultCheckoutError(
      "VAULT_CHECKOUT_NOT_FOUND",
      "Vault checkout was not found"
    )
  }
  const { payment, plan, context } = assertVaultOperationIdentity(loaded)
  if (
    loaded.status !== "SUCCEEDED" ||
    payment.status !== "SUCCEEDED" ||
    !payment.providerTransactionId ||
    loaded.providerResourceId !== payment.providerTransactionId
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_CHECKOUT_NOT_SUCCEEDED",
      "Vault payment has not succeeded"
    )
  }
  if (hasRefundConflict(payment.refunds, payment.status)) {
    throw new ProviderVaultCheckoutError(
      "VAULT_REFUND_CONFLICT",
      "Vault payment has a refund in flight"
    )
  }

  if (plan.kind === "provider_vault_course") {
    const transactionId = buildVaultCoursePaymentReference(payment.id)
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )
      const [currentPayment, course, currentEnrollment, referenced] =
        await Promise.all([
          tx.payment.findFirst({
            where: {
              id: payment.id,
              studioId: plan.studioId,
              clientId: plan.clientId,
              status: "SUCCEEDED",
              providerAccountId: payment.providerAccountId,
              providerTransactionId: payment.providerTransactionId,
            },
            include: {
              refunds: {
                where: {
                  status: {
                    in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
                  },
                },
                select: { id: true },
              },
            },
          }),
          tx.vaultCourse.findFirst({
            where: {
              id: plan.courseId,
              studioId: plan.studioId,
              audience: { in: ["CLIENTS", "ALL"] },
            },
            select: { id: true, title: true, accessType: true },
          }),
          tx.vaultEnrollment.findUnique({
            where: {
              courseId_clientId: {
                courseId: plan.courseId,
                clientId: plan.clientId,
              },
            },
          }),
          tx.vaultEnrollment.findMany({
            where: { transactionId },
            take: 2,
          }),
        ])
      if (!currentPayment || currentPayment.refunds.length > 0 || !course) {
        throw new ProviderVaultCheckoutError(
          "VAULT_REFUND_CONFLICT",
          "Vault payment or course is no longer fulfillable"
        )
      }
      if (referenced.length > 1) {
        throw new ProviderVaultCheckoutError(
          "VAULT_ENTITLEMENT_CONFLICT",
          "Vault payment is linked to more than one course enrollment"
        )
      }
      if (referenced[0]) {
        if (
          referenced[0].courseId !== plan.courseId ||
          referenced[0].clientId !== plan.clientId ||
          (referenced[0].status !== "ACTIVE" &&
            referenced[0].status !== "COMPLETED") ||
          (referenced[0].expiresAt !== null &&
            referenced[0].expiresAt <= new Date())
        ) {
          throw new ProviderVaultCheckoutError(
            "VAULT_ENTITLEMENT_CONFLICT",
            "Vault payment is linked to a different enrollment"
          )
        }
        return { kind: "COURSE_ENROLLED" as const, enrollment: referenced[0], replay: true }
      }
      if (currentEnrollment) {
        throw new ProviderVaultCheckoutError(
          "VAULT_ENTITLEMENT_CONFLICT",
          "Client already has a different entitlement for this course"
        )
      }
      const paidAt = new Date()
      const expiresAt =
        plan.accessType === "TIME_LIMITED" && plan.accessDays
          ? new Date(paidAt.getTime() + plan.accessDays * 24 * 60 * 60 * 1000)
          : null
      const enrollment = await tx.vaultEnrollment.create({
        data: {
          courseId: plan.courseId,
          clientId: plan.clientId,
          status: "ACTIVE",
          expiresAt,
          affiliateLinkId: plan.affiliateLinkId,
          paidAmount: toMajorCurrencyAmount(
            plan.paymentAmountMinor,
            plan.currency
          ),
          paidAt,
          paymentMethod: payment.provider || operationProviderName(loaded),
          transactionId,
        },
      })
      await tx.vaultCourse.update({
        where: { id: plan.courseId },
        data: { enrollmentCount: { increment: 1 } },
      })
      if (plan.affiliateLinkId) {
        // A paid sale through a teacher's link owes them commission. Recorded
        // once, with the enrollment, under the same Payment lock; the owner
        // approves and pays it from the Affiliates screens.
        const affiliateLink = await tx.vaultAffiliateLink.findFirst({
          where: {
            id: plan.affiliateLinkId,
            courseId: plan.courseId,
            course: { studioId: plan.studioId, affiliateEnabled: true },
          },
          select: {
            id: true,
            customCommission: true,
            course: { select: { affiliateCommission: true } },
          },
        })
        if (affiliateLink && plan.paymentAmountMinor > 0) {
          const sale = buildVaultAffiliateSale({
            saleAmountMinor: plan.paymentAmountMinor,
            currency: plan.currency,
            customCommission: affiliateLink.customCommission,
            courseCommissionPercent: affiliateLink.course.affiliateCommission,
          })
          await tx.vaultAffiliateSale.create({
            data: {
              ...sale,
              affiliateLinkId: affiliateLink.id,
              enrollmentId: enrollment.id,
            },
          })
          await tx.vaultAffiliateLink.update({
            where: { id: affiliateLink.id },
            data: {
              conversions: { increment: 1 },
              totalEarnings: { increment: sale.commissionAmount },
            },
          })
        }
      }
      return { kind: "COURSE_ENROLLED" as const, enrollment, replay: false }
    })
    await verifyAndPersistCustomerSavedMethod({
      operation: {
        id: loaded.id,
        studioId: loaded.studioId,
        credentialVersionId: loaded.credentialVersionId,
        requestMetadata: loaded.requestMetadata,
        responseMetadata: loaded.responseMetadata,
        providerAccount: loaded.providerAccount,
      },
      payment: {
        id: payment.id,
        studioId: payment.studioId,
        clientId: payment.clientId,
        locationId: payment.locationId,
        providerCustomerRefId: payment.providerCustomerRefId,
        providerTransactionId: payment.providerTransactionId,
      },
    }).catch((error) => {
      console.error(
        "[PROVIDER VAULT] Payment succeeded but the customer-present saved method was not recorded",
        error
      )
    })
    return { ...result, paymentId: payment.id }
  }

  return finalizeGenericVaultSubscription({
    loaded,
    payment,
    plan,
    context,
  })
}

function operationProviderName(
  operation: NonNullable<Awaited<ReturnType<typeof loadVaultOperation>>>
) {
  return operation.providerAccount.provider
}

function requiresSeparateVaultPaymentMethodSetup(context: Record<string, unknown>) {
  const acquisition = context.recurringAcquisition
  return Boolean(
    acquisition &&
      typeof acquisition === "object" &&
      !Array.isArray(acquisition) &&
      (acquisition as Record<string, unknown>).version === 1 &&
      (acquisition as Record<string, unknown>).checkoutCanSavePaymentMethod === false &&
      (acquisition as Record<string, unknown>).requiresPostPaymentSetup === true
  )
}

async function finalizeVaultSubscriptionAwaitingPaymentMethod(input: {
  loaded: NonNullable<Awaited<ReturnType<typeof loadVaultOperation>>>
  payment: NonNullable<
    NonNullable<Awaited<ReturnType<typeof loadVaultOperation>>>["payment"]
  >
  plan: ProviderVaultSubscriptionPlan
}) {
  const { loaded, payment, plan } = input
  const providerCustomerRefId = payment.providerCustomerRefId
  const providerTransactionId = payment.providerTransactionId
  if (!providerCustomerRefId || !providerTransactionId) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "The paid Vault subscription has no pinned provider customer for secure payment-method setup"
    )
  }
  const paymentReference = buildVaultPaymentReference(payment.id)
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )
    const [currentPayment, vaultPlan, providerCustomer, referenced] =
      await Promise.all([
        tx.payment.findFirst({
          where: {
            id: payment.id,
            studioId: plan.studioId,
            clientId: plan.clientId,
            status: "SUCCEEDED",
            providerAccountId: loaded.providerAccount.id,
            providerTransactionId,
            providerCustomerRefId,
            locationId: null,
            amount: plan.paymentAmountMinor,
            currency: plan.currency,
            bookingSettlementPlanHash: hashProviderVaultSettlementPlan(plan),
          },
          include: {
            refunds: {
              where: { status: { notIn: ["FAILED", "CANCELED"] } },
              take: 1,
              select: { id: true },
            },
          },
        }),
        tx.vaultSubscriptionPlan.findFirst({
          where: {
            id: plan.planId,
            studioId: plan.studioId,
            audience: { in: ["CLIENTS", "ALL"] },
          },
          select: { id: true },
        }),
        tx.providerCustomer.findFirst({
          where: {
            id: providerCustomerRefId,
            providerAccountId: loaded.providerAccount.id,
            studioId: plan.studioId,
            clientId: plan.clientId,
            status: "ACTIVE",
          },
          select: { id: true },
        }),
        tx.vaultSubscriber.findMany({
          where: { stripeSubscriptionId: paymentReference },
          include: { providerBillingAgreements: true },
          take: 2,
        }),
      ])
    if (
      !currentPayment ||
      currentPayment.refunds.length > 0 ||
      !vaultPlan ||
      !providerCustomer
    ) {
      throw new ProviderVaultCheckoutError(
        "VAULT_REFUND_CONFLICT",
        "The paid Vault subscription is no longer safe to prepare for recurring setup"
      )
    }
    if (referenced.length > 1) {
      throw new ProviderVaultCheckoutError(
        "VAULT_ENTITLEMENT_CONFLICT",
        "The Vault payment is linked to more than one subscription"
      )
    }
    if (referenced[0]) {
      const existing = referenced[0]
      const agreements = existing.providerBillingAgreements
      const agreement = agreements[0]
      const metadata = agreement?.metadata
      const agreementMetadata =
        metadata && typeof metadata === "object" && !Array.isArray(metadata)
          ? (metadata as Record<string, unknown>)
          : null
      if (
        existing.clientId !== plan.clientId ||
        existing.teacherId !== null ||
        existing.userId !== null ||
        existing.planId !== plan.planId ||
        existing.interval !== plan.interval ||
        existing.status !== "payment_method_required" ||
        existing.stripeConnectedAccountId !== loaded.providerAccount.id ||
        existing.stripeProcessor !== "PROVIDER_NEUTRAL" ||
        agreements.length !== 1 ||
        agreement?.status !== "PAUSED" ||
        agreement.providerAccountId !== loaded.providerAccount.id ||
        agreement.providerCustomerId !== providerCustomer.id ||
        agreement.providerPaymentMethodId !== null ||
        agreement.storedPaymentMandateId !== null ||
        agreementMetadata?.source !== "provider_initial_vault_setup_pending" ||
        agreementMetadata.initialPaymentId !== payment.id ||
        agreementMetadata.noChargeAuthority !== true
      ) {
        throw new ProviderVaultCheckoutError(
          "VAULT_ENTITLEMENT_CONFLICT",
          "The paid Vault subscription setup identity no longer matches"
        )
      }
      return {
        kind: "SUBSCRIPTION_PAYMENT_METHOD_REQUIRED" as const,
        subscription: existing,
        agreementId: agreement.id,
        paymentId: payment.id,
      }
    }

    const now = new Date()
    const conflicting = await tx.vaultSubscriber.findFirst({
      where: {
        clientId: plan.clientId,
        planId: plan.planId,
        OR: [
          currentVaultSubscriptionAccessWhere(now),
          {
            status: "pending_payment",
            currentPeriodEnd: { gt: now },
          },
          {
            providerBillingAgreements: {
              some: { status: { in: ["ACTIVE", "PENDING"] } },
            },
          },
        ],
      },
      select: { id: true },
    })
    if (conflicting) {
      throw new ProviderVaultCheckoutError(
        "VAULT_ENTITLEMENT_CONFLICT",
        "Client already has a different Vault subscription entitlement"
      )
    }
    const currentPeriodStart = now
    const currentPeriodEnd = vaultPeriodEnd(currentPeriodStart, plan.interval)
    const subscription = await tx.vaultSubscriber.create({
      data: {
        clientId: plan.clientId,
        planId: plan.planId,
        interval: plan.interval,
        status: "payment_method_required",
        startedAt: currentPeriodStart,
        currentPeriodStart,
        currentPeriodEnd,
        paidAmount: toMajorCurrencyAmount(plan.paymentAmountMinor, plan.currency),
        stripeSubscriptionId: paymentReference,
        stripeConnectedAccountId: loaded.providerAccount.id,
        stripeProcessor: "PROVIDER_NEUTRAL",
      },
    })
    const agreement = await tx.providerBillingAgreement.create({
      data: {
        studioId: plan.studioId,
        vaultSubscriberId: subscription.id,
        providerAccountId: loaded.providerAccount.id,
        providerCustomerId: providerCustomer.id,
        version: 1,
        billingMode: "CURRENT_SCHEDULED",
        status: "PAUSED",
        effectiveFrom: currentPeriodStart,
        currentPeriodStart,
        currentPeriodEnd,
        metadata: {
          version: 1,
          source: "provider_initial_vault_setup_pending",
          initialPaymentId: payment.id,
          checkoutOperationId: loaded.id,
          providerVaultSettlementPlanHash:
            payment.bookingSettlementPlanHash || "",
          vaultPlanId: plan.planId,
          interval: plan.interval,
          noChargeAuthority: true,
        },
      },
    })
    return {
      kind: "SUBSCRIPTION_PAYMENT_METHOD_REQUIRED" as const,
      subscription,
      agreementId: agreement.id,
      paymentId: payment.id,
    }
  })
}

async function finalizeGenericVaultSubscription(_input: {
  loaded: NonNullable<Awaited<ReturnType<typeof loadVaultOperation>>>
  payment: NonNullable<
    NonNullable<Awaited<ReturnType<typeof loadVaultOperation>>>["payment"]
  >
  plan: ProviderVaultSubscriptionPlan
  context: Record<string, unknown>
}) {
  const { loaded, payment, plan, context } = _input
  const consent = parsePersistedRecurringConsent(context.recurringConsent)
  if (
    !consent ||
    consent.version !== plan.recurringConsentVersion ||
    consent.termsTextHash !== plan.recurringConsentTermsTextHash
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "The recurring payment authorisation does not match this Vault purchase"
    )
  }
  if (requiresSeparateVaultPaymentMethodSetup(context)) {
    return finalizeVaultSubscriptionAwaitingPaymentMethod({
      loaded,
      payment,
      plan,
    })
  }
  const externalCustomerId = responseReference(
    loaded.responseMetadata,
    "customerId"
  )
  const externalPaymentMethodId = responseReference(
    loaded.responseMetadata,
    "paymentMethodId"
  )
  const externalMandateId = responseReference(
    loaded.responseMetadata,
    "mandateId"
  )
  if (
    !externalCustomerId ||
    !externalPaymentMethodId ||
    !payment.providerCustomerRefId ||
    !payment.providerTransactionId
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "The provider did not return complete reusable payment authority"
    )
  }

  const providerCustomer = await db.providerCustomer.findFirst({
    where: {
      id: payment.providerCustomerRefId,
      providerAccountId: loaded.providerAccount.id,
      studioId: payment.studioId,
      clientId: payment.clientId,
      externalCustomerId,
      status: "ACTIVE",
    },
  })
  if (!providerCustomer) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "The completed payment customer does not match the pinned provider customer"
    )
  }

  const execution = await getPaymentProviderExecutionResolver().resolve({
    providerAccountId: loaded.providerAccount.id,
    credentialVersionId: loaded.credentialVersionId,
    expectedStudioId: payment.studioId,
    locationId: null,
    purpose: "PINNED_OPERATION",
    requiredCapability: "SAVED_PAYMENT_METHODS",
  })
  if (!execution.adapter.listPaymentMethods) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "The provider cannot verify saved payment methods"
    )
  }
  const methods = await execution.adapter.listPaymentMethods(
    execution.context,
    externalCustomerId
  )
  const exactMethods = methods.filter(
    (method) =>
      method.providerPaymentMethodId === externalPaymentMethodId &&
      method.providerCustomerId === externalCustomerId
  )
  if (
    exactMethods.length !== 1 ||
    exactMethods[0].status !== "ACTIVE" ||
    !exactMethods[0].reusable
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "The provider did not verify one exact reusable payment method"
    )
  }
  const method = exactMethods[0]
  let mandate
  try {
    mandate = await recordVerifiedStoredPaymentAuthority({
      studioId: payment.studioId,
      clientId: payment.clientId,
      providerAccountId: loaded.providerAccount.id,
      externalCustomerId,
      externalPaymentMethodId,
      paymentMethodType: method.type,
      brand: method.brand || null,
      last4: method.last4 || null,
      expiryMonth: method.expiryMonth || null,
      expiryYear: method.expiryYear || null,
      externalMandateId,
      initialPaymentId: payment.id,
      initialProviderTransactionId: payment.providerTransactionId,
      usage: "RECURRING",
      consent: {
        version: consent.version,
        source: consent.source,
        termsTextHash: consent.termsTextHash,
        termsUrl: consent.termsUrl,
        consentedAt: consent.consentedAt,
      },
      evidence: {
        ...consent.evidence,
        checkoutOperationId: loaded.id,
        providerCustomerVerified: true,
        providerPaymentMethodVerified: true,
        vaultSubscriptionPlanId: plan.planId,
        vaultSubscriptionInterval: plan.interval,
      },
    })
  } catch {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "Reusable payment authority could not be pinned to this payment"
    )
  }

  const paymentReference = buildVaultPaymentReference(payment.id)
  const subscription = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
    )
    const currentPayment = await tx.payment.findFirst({
      where: {
        id: payment.id,
        studioId: plan.studioId,
        clientId: plan.clientId,
        status: "SUCCEEDED",
        providerAccountId: loaded.providerAccount.id,
        providerTransactionId: payment.providerTransactionId,
        locationId: null,
        amount: plan.paymentAmountMinor,
        currency: plan.currency,
        bookingSettlementPlanHash: hashProviderVaultSettlementPlan(plan),
      },
      include: {
        refunds: {
          where: { status: { notIn: ["FAILED", "CANCELED"] } },
          take: 1,
          select: { id: true },
        },
      },
    })
    if (!currentPayment || currentPayment.refunds.length > 0) {
      throw new ProviderVaultCheckoutError(
        "VAULT_REFUND_CONFLICT",
        "Vault payment is being refunded or is no longer fulfillable"
      )
    }
    const vaultPlan = await tx.vaultSubscriptionPlan.findFirst({
      where: {
        id: plan.planId,
        studioId: plan.studioId,
        audience: { in: ["CLIENTS", "ALL"] },
      },
      include: { communityChat: { select: { id: true, isEnabled: true } } },
    })
    if (!vaultPlan) {
      throw new ProviderVaultCheckoutError(
        "VAULT_ENTITLEMENT_CONFLICT",
        "Vault subscription plan is no longer available"
      )
    }
    const referenced = await tx.vaultSubscriber.findMany({
      where: { stripeSubscriptionId: paymentReference },
      take: 2,
    })
    if (referenced.length > 1) {
      throw new ProviderVaultCheckoutError(
        "VAULT_ENTITLEMENT_CONFLICT",
        "Vault payment is linked to more than one subscription"
      )
    }
    if (referenced[0]) {
      const existing = referenced[0]
      if (
        existing.clientId !== plan.clientId ||
        existing.teacherId !== null ||
        existing.userId !== null ||
        existing.planId !== plan.planId ||
        existing.interval !== plan.interval ||
        existing.stripeConnectedAccountId !== loaded.providerAccount.id ||
        existing.stripeProcessor !== "PROVIDER_NEUTRAL" ||
        (existing.status !== "pending_payment" && existing.status !== "active")
      ) {
        throw new ProviderVaultCheckoutError(
          "VAULT_ENTITLEMENT_CONFLICT",
          "Vault payment is linked to a different or revoked subscription"
        )
      }
      return existing
    }

    const now = new Date()
    const conflicting = await tx.vaultSubscriber.findFirst({
      where: {
        clientId: plan.clientId,
        planId: plan.planId,
        OR: [
          currentVaultSubscriptionAccessWhere(now),
          {
            status: "pending_payment",
            currentPeriodEnd: { gt: now },
          },
          {
            providerBillingAgreements: {
              some: { status: { in: ["ACTIVE", "PENDING"] } },
            },
          },
        ],
      },
      select: { id: true },
    })
    if (conflicting) {
      throw new ProviderVaultCheckoutError(
        "VAULT_ENTITLEMENT_CONFLICT",
        "Client already has a different Vault subscription entitlement"
      )
    }
    const currentPeriodStart = now
    const currentPeriodEnd = vaultPeriodEnd(currentPeriodStart, plan.interval)
    return tx.vaultSubscriber.create({
      data: {
        clientId: plan.clientId,
        planId: plan.planId,
        interval: plan.interval,
        status: "pending_payment",
        startedAt: currentPeriodStart,
        currentPeriodStart,
        currentPeriodEnd,
        paidAmount: toMajorCurrencyAmount(
          plan.paymentAmountMinor,
          plan.currency
        ),
        stripeSubscriptionId: paymentReference,
        // ProviderBillingAgreement is canonical; this legacy field keeps an
        // exact local account marker for reporting during the transition.
        stripeConnectedAccountId: loaded.providerAccount.id,
        stripeProcessor: "PROVIDER_NEUTRAL",
      },
    })
  })

  let agreement
  try {
    agreement = await createVerifiedProviderBillingAgreement({
      studioId: plan.studioId,
      clientId: plan.clientId,
      vaultSubscriberId: subscription.id,
      providerAccountId: loaded.providerAccount.id,
      providerCustomerRefId: mandate.providerCustomerId,
      providerPaymentMethodRefId: mandate.providerPaymentMethodId,
      storedPaymentMandateId: mandate.id,
      billingMode: "CURRENT_SCHEDULED",
      effectiveFrom: subscription.currentPeriodStart,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      metadata: {
        version: 1,
        source: "provider_vault_checkout",
        initialPaymentId: payment.id,
        checkoutOperationId: loaded.id,
        providerVaultSettlementPlanHash:
          payment.bookingSettlementPlanHash || "",
        vaultPlanId: plan.planId,
        interval: plan.interval,
      },
    })
  } catch {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "Vault access is pending because its recurring billing agreement could not be verified"
    )
  }
  if (
    agreement.status !== "ACTIVE" ||
    agreement.vaultSubscriberId !== subscription.id ||
    agreement.clientBookingPlanId !== null ||
    agreement.providerAccountId !== loaded.providerAccount.id ||
    agreement.providerCustomerId !== mandate.providerCustomerId ||
    agreement.providerPaymentMethodId !== mandate.providerPaymentMethodId ||
    agreement.storedPaymentMandateId !== mandate.id
  ) {
    throw new ProviderVaultCheckoutError(
      "VAULT_RECURRING_AUTHORITY_REQUIRED",
      "Vault recurring billing agreement identity is not active and exact"
    )
  }

  const activeSubscription = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${subscription.id} FOR UPDATE`
    )
    const current = await tx.vaultSubscriber.findFirst({
      where: {
        id: subscription.id,
        clientId: plan.clientId,
        planId: plan.planId,
        interval: plan.interval,
        status: "active",
        stripeSubscriptionId: paymentReference,
        stripeConnectedAccountId: loaded.providerAccount.id,
        stripeProcessor: "PROVIDER_NEUTRAL",
        currentPeriodEnd: { gt: new Date() },
        providerBillingAgreements: {
          some: {
            id: agreement.id,
            status: "ACTIVE",
            providerAccountId: loaded.providerAccount.id,
          },
        },
      },
      include: {
        chatMembership: true,
        plan: {
          select: {
            id: true,
            name: true,
            audience: true,
            communityChat: { select: { id: true, isEnabled: true } },
          },
        },
      },
    })
    if (!current) {
      throw new ProviderVaultCheckoutError(
        "VAULT_RECURRING_AUTHORITY_REQUIRED",
        "Vault subscription changed before access activation completed"
      )
    }
    if (current.plan.communityChat?.isEnabled && !current.chatMembership) {
      await tx.vaultSubscriptionChatMember.create({
        data: {
          chatId: current.plan.communityChat.id,
          subscriberId: current.id,
          role: "member",
        },
      })
    }
    return current
  })

  return {
    kind: "SUBSCRIPTION_ACTIVE" as const,
    subscription: activeSubscription,
    agreementId: agreement.id,
    paymentId: payment.id,
  }
}

export { vaultPeriodEnd }
