import { loadLocalEnv } from "./lib/load-local-env"
import type { Prisma } from "@prisma/client"
import {
  buildSubscriptionReconciliationReport,
  type ReconciliationBookingPlanInput,
  type ReconciliationVaultBundleSubscriptionInput,
  type ReconciliationVaultSubscriberInput,
} from "../src/lib/subscription-reconciliation"

export const SUBSCRIPTION_RECONCILIATION_READ_ONLY_STATEMENT =
  "SET TRANSACTION READ ONLY"

type FindManyReader = {
  findMany(args: unknown): Promise<unknown[]>
}

export type SubscriptionReconciliationReader = {
  clientBookingPlan: FindManyReader
  vaultSubscriber: FindManyReader
  vaultBundleSubscription: FindManyReader
}

export type SubscriptionReconciliationArguments = {
  studio: string | null
  allStudios: boolean
  asOf: Date
  includePersonalData: boolean
  summaryOnly: boolean
  pretty: boolean
}

const STUDIO_SUBDOMAIN_PATTERN = /^[a-z0-9-]+$/

function valueArgument(args: string[], name: string) {
  const prefix = `--${name}=`
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || null
}

export function parseSubscriptionReconciliationArguments(
  rawArgs: string[],
  now = new Date(),
): SubscriptionReconciliationArguments {
  const args = rawArgs.filter((argument) => argument !== "--")
  const knownFlags = new Set([
    "--all-studios",
    "--include-personal-data",
    "--pretty",
    "--summary-only",
  ])
  for (const argument of args) {
    if (
      !knownFlags.has(argument) &&
      !argument.startsWith("--studio=") &&
      !argument.startsWith("--as-of=")
    ) {
      throw new Error(`Unknown argument: ${argument}`)
    }
  }

  const studio = valueArgument(args, "studio")?.trim().toLowerCase() || null
  const allStudios = args.includes("--all-studios")
  if (Boolean(studio) === allStudios) {
    throw new Error("Choose exactly one scope: --studio=<subdomain> or --all-studios")
  }
  if (studio && !STUDIO_SUBDOMAIN_PATTERN.test(studio)) {
    throw new Error("Studio subdomain may contain only lowercase letters, numbers, and hyphens")
  }

  const rawAsOf = valueArgument(args, "as-of")
  const asOf = rawAsOf ? new Date(rawAsOf) : new Date(now)
  if (Number.isNaN(asOf.getTime())) {
    throw new Error("--as-of must be a valid ISO date/time")
  }

  return {
    studio,
    allStudios,
    asOf,
    includePersonalData: args.includes("--include-personal-data"),
    summaryOnly: args.includes("--summary-only"),
    pretty: args.includes("--pretty"),
  }
}

const personSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
} as const

const providerAccountSelect = {
  id: true,
  provider: true,
  externalMerchantAccountId: true,
  status: true,
} as const

const providerCustomerSelect = {
  id: true,
  externalCustomerId: true,
  status: true,
} as const

const providerPaymentMethodSelect = {
  id: true,
  externalPaymentMethodId: true,
  status: true,
  reusable: true,
} as const

const paymentSelect = {
  id: true,
  amount: true,
  currency: true,
  status: true,
  createdAt: true,
  stripePaymentIntentId: true,
  stripeConnectedAccountId: true,
  stripeProcessor: true,
  amountMinor: true,
  provider: true,
  providerSessionId: true,
  providerTransactionId: true,
  providerChargeId: true,
  providerAccount: { select: providerAccountSelect },
  providerCustomerRef: { select: providerCustomerSelect },
  providerPaymentMethodRef: { select: providerPaymentMethodSelect },
} as const

const paymentOperationSelect = {
  id: true,
  type: true,
  status: true,
  providerResourceId: true,
  providerRequestId: true,
  amountMinor: true,
  currency: true,
  lastAttemptAt: true,
  nextRetryAt: true,
  completedAt: true,
  lastErrorCode: true,
  createdAt: true,
  updatedAt: true,
  providerAccount: { select: providerAccountSelect },
  providerBillingAgreement: { select: { id: true } },
  payment: { select: paymentSelect },
} as const

const providerBillingAgreementSelect = {
  id: true,
  version: true,
  billingMode: true,
  externalSubscriptionId: true,
  status: true,
  effectiveFrom: true,
  effectiveUntil: true,
  currentPeriodStart: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  canceledAt: true,
  createdAt: true,
  updatedAt: true,
  providerAccount: { select: providerAccountSelect },
  providerCustomer: { select: providerCustomerSelect },
  providerPaymentMethod: { select: providerPaymentMethodSelect },
  storedPaymentMandate: {
    select: {
      id: true,
      externalMandateId: true,
      usage: true,
      status: true,
    },
  },
  operations: {
    orderBy: { createdAt: "asc" as const },
    select: paymentOperationSelect,
  },
} as const

export async function collectSubscriptionReconciliationData(
  reader: SubscriptionReconciliationReader,
  studio: string | null,
) {
  const studioWhere = studio ? { studio: { subdomain: studio } } : {}
  const planStudioWhere = studio ? { plan: { studio: { subdomain: studio } } } : {}
  const bundleStudioWhere = studio ? { bundle: { studio: { subdomain: studio } } } : {}

  const bookingPlanQuery: Prisma.ClientBookingPlanFindManyArgs = {
    where: studioWhere,
    orderBy: [{ studioId: "asc" }, { clientId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      status: true,
      title: true,
      autoRenew: true,
      creditsPerRenewal: true,
      creditsPerInterval: true,
      pricePerCycle: true,
      currency: true,
      billingInterval: true,
      billingIntervalCount: true,
      startDate: true,
      endDate: true,
      currentIntervalStart: true,
      currentIntervalEnd: true,
      nextChargeAt: true,
      lastBillingAttemptAt: true,
      failedBillingAt: true,
      billingFailureMessage: true,
      stripeSubscriptionId: true,
      stripePaymentMethodId: true,
      stripeConnectedAccountId: true,
      stripeCustomerId: true,
      stripeProcessor: true,
      locationId: true,
      locationName: true,
      source: true,
      sourceFile: true,
      sourceRow: true,
      lastRenewedAt: true,
      cancelledAt: true,
      createdAt: true,
      updatedAt: true,
      studio: {
        select: { id: true, name: true, subdomain: true },
      },
      client: {
        select: {
          ...personSelect,
          isActive: true,
          credits: true,
        },
      },
      billingAttempts: {
        orderBy: [{ billingPeriodStart: "asc" }, { attemptNumber: "asc" }],
        select: {
          id: true,
          billingPeriodStart: true,
          billingPeriodEnd: true,
          attemptNumber: true,
          scheduledFor: true,
          attemptedAt: true,
          completedAt: true,
          status: true,
          declineCode: true,
          errorCode: true,
          outcomeType: true,
          failureBucket: true,
          retryDecision: true,
          stripePaymentIntentId: true,
          stripeChargeId: true,
          memberNotificationSentAt: true,
          payment: { select: paymentSelect },
          paymentOperation: { select: paymentOperationSelect },
          providerBillingAgreement: { select: { id: true } },
        },
      },
      creditGrants: {
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          kind: true,
          status: true,
          totalCredits: true,
          remainingCredits: true,
          startsAt: true,
          expiresAt: true,
          grantedAt: true,
          paymentId: true,
          payment: { select: paymentSelect },
        },
      },
      creditLedger: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          delta: true,
          reason: true,
          createdAt: true,
          bookingId: true,
          booking: {
            select: {
              id: true,
              status: true,
              classSession: {
                select: {
                  startTime: true,
                  location: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      },
      providerBillingAgreements: {
        orderBy: [{ version: "asc" }, { id: "asc" }],
        select: providerBillingAgreementSelect,
      },
    },
  }
  const bookingPlans = await reader.clientBookingPlan.findMany(bookingPlanQuery)

  const vaultSubscriberQuery: Prisma.VaultSubscriberFindManyArgs = {
    where: planStudioWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      interval: true,
      startedAt: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      cancelledAt: true,
      stripeSubscriptionId: true,
      stripeConnectedAccountId: true,
      stripeProcessor: true,
      paidAmount: true,
      createdAt: true,
      updatedAt: true,
      providerBillingAgreements: {
        orderBy: [{ version: "asc" }, { id: "asc" }],
        select: providerBillingAgreementSelect,
      },
      client: { select: personSelect },
      teacher: {
        select: { id: true, user: { select: personSelect } },
      },
      user: { select: personSelect },
      plan: {
        select: {
          id: true,
          name: true,
          currency: true,
          studio: { select: { id: true, name: true, subdomain: true } },
        },
      },
    },
  }
  const vaultSubscribers = await reader.vaultSubscriber.findMany(vaultSubscriberQuery)

  const vaultBundleSubscriptionQuery: Prisma.VaultBundleSubscriptionFindManyArgs = {
    where: bundleStudioWhere,
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      startedAt: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      cancelledAt: true,
      stripeSubscriptionId: true,
      providerBillingAgreements: {
        orderBy: [{ version: "asc" }, { id: "asc" }],
        select: providerBillingAgreementSelect,
      },
      client: { select: personSelect },
      teacher: {
        select: { id: true, user: { select: personSelect } },
      },
      user: { select: personSelect },
      bundle: {
        select: {
          id: true,
          title: true,
          currency: true,
          subscriptionInterval: true,
          studio: { select: { id: true, name: true, subdomain: true } },
        },
      },
    },
  }
  const vaultBundleSubscriptions = await reader.vaultBundleSubscription.findMany(
    vaultBundleSubscriptionQuery,
  )

  return {
    bookingPlans: bookingPlans as ReconciliationBookingPlanInput[],
    vaultSubscribers: vaultSubscribers as ReconciliationVaultSubscriberInput[],
    vaultBundleSubscriptions:
      vaultBundleSubscriptions as ReconciliationVaultBundleSubscriptionInput[],
  }
}

function printUsage() {
  console.log(`Usage:
  pnpm billing:reconcile-subscriptions -- --studio=<subdomain> [options]
  pnpm billing:reconcile-subscriptions -- --all-studios [options]

Options:
  --as-of=<ISO date/time>       Reconcile as of an exact time (defaults to now)
  --include-personal-data       Include names and full emails (default: redacted)
  --summary-only                Omit individual records
  --pretty                      Pretty-print JSON

This command opens a repeatable-read, database-enforced READ ONLY transaction.
It does not import a payment provider SDK, call a provider, charge a card, or update data.`)
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printUsage()
    return
  }

  const args = parseSubscriptionReconciliationArguments(process.argv.slice(2))
  loadLocalEnv()
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required")
  }

  const { db } = await import("../src/lib/db")
  try {
    const data = await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(SUBSCRIPTION_RECONCILIATION_READ_ONLY_STATEMENT)
        const readOnlyState = await tx.$queryRawUnsafe<Array<{ transaction_read_only: string }>>(
          "SHOW transaction_read_only",
        )
        if (readOnlyState[0]?.transaction_read_only !== "on") {
          throw new Error("Database did not confirm a read-only reconciliation transaction")
        }
        return collectSubscriptionReconciliationData(
          tx as unknown as SubscriptionReconciliationReader,
          args.studio,
        )
      },
      {
        isolationLevel: "RepeatableRead",
        maxWait: 10_000,
        timeout: 120_000,
      },
    )

    const report = buildSubscriptionReconciliationReport({
      ...data,
      asOf: args.asOf,
      studioFilter: args.studio,
      includePersonalData: args.includePersonalData,
    })
    const output = args.summaryOnly
      ? {
          version: report.version,
          generatedAt: report.generatedAt,
          asOf: report.asOf,
          scope: report.scope,
          safety: report.safety,
          limitations: report.limitations,
          summary: report.summary,
        }
      : report
    console.log(JSON.stringify(output, null, args.pretty ? 2 : undefined))
  } finally {
    await db.$disconnect()
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
