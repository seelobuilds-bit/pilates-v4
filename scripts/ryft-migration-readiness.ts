import { PrismaClient } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"
import {
  assessRyftMigrationReadiness,
  type RyftMigrationSnapshot,
} from "../src/lib/ryft-migration-readiness"

loadLocalEnv()

const db = new PrismaClient()
const argv = process.argv.slice(2)
const jsonOutput = argv.includes("--json")
const allowBlocked = argv.includes("--allow-blocked")
const studioArgument = argv
  .find((argument) => argument.startsWith("--studio="))
  ?.slice("--studio=".length)
  .trim()

function configured(value: string | undefined) {
  return Boolean(value?.trim())
}

function enabled(value: string | undefined) {
  return value === "true" || value === "1"
}

function printHuman(input: {
  studio: { name: string; subdomain: string }
  snapshot: RyftMigrationSnapshot
  assessment: ReturnType<typeof assessRyftMigrationReadiness>
}) {
  console.log(`Ryft migration readiness: ${input.studio.name} (${input.studio.subdomain})`)
  console.log(`- ready for activation: ${input.assessment.readyForActivation ? "yes" : "no"}`)
  console.log(`- ready to retire Stripe: ${input.assessment.readyToRetireStripe ? "yes" : "no"}`)
  console.log(`- configured Ryft accounts: ${input.snapshot.accounts.length}`)
  console.log(`- synchronized customers: ${input.snapshot.counts.ryftCustomers}`)
  console.log(`- reusable methods: ${input.snapshot.counts.reusableRyftMethods}`)
  console.log(`- processed webhooks: ${input.snapshot.counts.processedWebhooks}`)
  console.log(`- legacy Stripe recurring agreements: ${
    input.snapshot.counts.legacyStripeBookingPlans +
    input.snapshot.counts.legacyStripeVaultSubscribers +
    input.snapshot.counts.legacyStripeVaultEnrollments
  }`)
  if (input.assessment.blockers.length > 0) {
    console.log("Blockers:")
    for (const blocker of input.assessment.blockers) console.log(`- ${blocker}`)
  }
  if (input.assessment.warnings.length > 0) {
    console.log("Warnings:")
    for (const warning of input.assessment.warnings) console.log(`- ${warning}`)
  }
}

async function main() {
  if (!studioArgument) {
    throw new Error(
      "Pass one studio explicitly with --studio=<studio-id-or-subdomain>; the audit never activates or mutates a studio"
    )
  }

  const studio = await db.studio.findFirst({
    where: {
      OR: [{ id: studioArgument }, { subdomain: studioArgument.toLowerCase() }],
    },
    select: {
      id: true,
      name: true,
      subdomain: true,
      paymentProvider: true,
      stripeCurrency: true,
      locations: {
        where: { isActive: true },
        select: { id: true },
      },
      paymentAccounts: {
        where: { provider: "RYFT" },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          providerAccountId: true,
          locationId: true,
          currency: true,
          isDefault: true,
          status: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          onboardingComplete: true,
          disabledAt: true,
        },
      },
    },
  })
  if (!studio) throw new Error(`Studio ${studioArgument} was not found`)

  const staleCutoff = new Date(Date.now() - 15 * 60_000)
  const [
    ryftCustomers,
    reusableRyftMethods,
    activeRecurringConsents,
    activeUnscheduledConsents,
    processedWebhooks,
    deadLetterWebhooks,
    retryableWebhooks,
    ambiguousOperations,
    staleProcessingPayments,
    orphanedPendingPayments,
    legacyStripeBookingPlans,
    legacyStripeVaultSubscribers,
    legacyStripeVaultEnrollments,
  ] = await Promise.all([
    db.paymentCustomer.count({ where: { studioId: studio.id, provider: "RYFT" } }),
    db.paymentMethodReference.count({
      where: { studioId: studio.id, provider: "RYFT", status: "ACTIVE", reusable: true },
    }),
    db.storedPaymentConsent.count({
      where: { studioId: studio.id, provider: "RYFT", usage: "RECURRING", status: "ACTIVE" },
    }),
    db.storedPaymentConsent.count({
      where: { studioId: studio.id, provider: "RYFT", usage: "UNSCHEDULED", status: "ACTIVE" },
    }),
    db.paymentWebhookEvent.count({
      where: { studioId: studio.id, provider: "RYFT", status: "PROCESSED" },
    }),
    db.paymentWebhookEvent.count({
      where: { studioId: studio.id, provider: "RYFT", status: "DEAD_LETTER" },
    }),
    db.paymentWebhookEvent.count({
      where: { studioId: studio.id, provider: "RYFT", status: "RETRYABLE_FAILED" },
    }),
    db.paymentOperation.count({
      where: {
        studioId: studio.id,
        provider: "RYFT",
        status: { in: ["IN_PROGRESS", "REQUIRES_ACTION", "RETRYABLE_FAILED"] },
      },
    }),
    db.payment.count({
      where: {
        studioId: studio.id,
        provider: "RYFT",
        status: "PROCESSING",
        updatedAt: { lt: staleCutoff },
      },
    }),
    db.payment.count({
      where: {
        studioId: studio.id,
        provider: "RYFT",
        status: "PENDING",
        providerPaymentSessionId: null,
        updatedAt: { lt: staleCutoff },
        providerOperations: { none: {} },
      },
    }),
    db.clientBookingPlan.count({
      where: {
        studioId: studio.id,
        paymentProvider: "STRIPE",
        autoRenew: true,
        status: { in: ["active", "past_due"] },
      },
    }),
    db.vaultSubscriber.count({
      where: {
        plan: { studioId: studio.id },
        paymentProvider: "STRIPE",
        status: { in: ["active", "past_due"] },
      },
    }),
    db.vaultEnrollment.count({
      where: {
        course: { studioId: studio.id },
        paymentProvider: "STRIPE",
        subscriptionStatus: { in: ["active", "past_due", "trialing"] },
      },
    }),
  ])

  const snapshot: RyftMigrationSnapshot = {
    configuration: {
      enabled: enabled(process.env.RYFT_ENABLED),
      environment: (process.env.RYFT_ENVIRONMENT || "sandbox").trim().toLowerCase(),
      hasSecretKey: configured(process.env.RYFT_SECRET_KEY),
      hasPublicKey: configured(process.env.NEXT_PUBLIC_RYFT_PUBLIC_KEY),
      hasWebhookSecret: configured(process.env.RYFT_WEBHOOK_SECRET),
      productionWritesEnabled:
        (process.env.RYFT_ENVIRONMENT || "sandbox").toLowerCase() !== "production" ||
        ["true", "1"].includes((process.env.RYFT_PRODUCTION_WRITES_ENABLED || "").toLowerCase()),
    },
    studio: {
      id: studio.id,
      paymentProvider: studio.paymentProvider,
      currency: studio.stripeCurrency,
      activeLocationIds: studio.locations.map((location) => location.id),
    },
    accounts: studio.paymentAccounts,
    counts: {
      ryftCustomers,
      reusableRyftMethods,
      activeRecurringConsents,
      activeUnscheduledConsents,
      processedWebhooks,
      deadLetterWebhooks,
      retryableWebhooks,
      ambiguousOperations,
      staleProcessingPayments,
      orphanedPendingPayments,
      legacyStripeBookingPlans,
      legacyStripeVaultSubscribers,
      legacyStripeVaultEnrollments,
    },
  }
  const assessment = assessRyftMigrationReadiness(snapshot)
  const report = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    studio: { id: studio.id, name: studio.name, subdomain: studio.subdomain },
    snapshot,
    assessment,
  }
  if (jsonOutput) console.log(JSON.stringify(report, null, 2))
  else printHuman({ studio, snapshot, assessment })

  if (!assessment.readyForActivation && !allowBlocked) process.exitCode = 1
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
