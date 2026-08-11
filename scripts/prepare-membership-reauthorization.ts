import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"
import { MEMBERSHIP_REAUTHORIZATION_REASON } from "../src/lib/payments/provider-membership-reauthorization"

const READ_ONLY = "SET TRANSACTION READ ONLY"
const APPLY_CONFIRMATION = "STAGING_NO_CARD_REAUTHORIZATION"

function valueArgument(args: string[], name: string) {
  const prefix = `--${name}=`
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || null
}

export function parseMembershipReauthorizationArguments(raw: string[]) {
  const args = raw.filter((argument) => argument !== "--")
  const studio = valueArgument(args, "studio")?.trim().toLowerCase() || null
  const batchId = valueArgument(args, "batch")?.trim() || null
  const backup = valueArgument(args, "backup")?.trim() || null
  const confirmation = valueArgument(args, "confirm")?.trim() || null
  const apply = args.includes("--apply")
  const includePersonalData = args.includes("--include-personal-data")
  const oldProviderChargingStopped = args.includes(
    "--old-provider-charging-stopped"
  )
  const known = new Set([
    "--apply",
    "--include-personal-data",
    "--old-provider-charging-stopped",
  ])
  for (const argument of args) {
    if (
      !known.has(argument) &&
      !argument.startsWith("--studio=") &&
      !argument.startsWith("--batch=") &&
      !argument.startsWith("--backup=") &&
      !argument.startsWith("--confirm=")
    ) {
      throw new Error(`Unknown argument: ${argument}`)
    }
  }
  if (!studio || !/^[a-z0-9-]+$/.test(studio)) {
    throw new Error("--studio=<subdomain> is required")
  }
  if (apply) {
    if (!batchId || !/^[A-Za-z0-9_-]{3,100}$/.test(batchId)) {
      throw new Error("--batch=<stable-id> is required for apply")
    }
    if (!backup || !path.isAbsolute(backup)) {
      throw new Error("--backup=<absolute-json-path> is required for apply")
    }
    if (confirmation !== APPLY_CONFIRMATION) {
      throw new Error(`--confirm=${APPLY_CONFIRMATION} is required for apply`)
    }
    if (!oldProviderChargingStopped) {
      throw new Error(
        "Confirm the old platform cannot charge again with --old-provider-charging-stopped"
      )
    }
  }
  return {
    studio,
    batchId:
      batchId ||
      `dry_run_${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14)}`,
    backup,
    confirmation,
    apply,
    includePersonalData,
    oldProviderChargingStopped,
  }
}

function databaseProjectReferences(raw: string | undefined) {
  if (!raw) return new Set<string>()
  try {
    const url = new URL(raw)
    const references = new Set<string>()
    for (const part of url.hostname.split(".")) {
      if (/^[a-z0-9]{15,30}$/i.test(part)) references.add(part.toLowerCase())
    }
    for (const part of decodeURIComponent(url.username).split(".")) {
      if (/^[a-z0-9]{15,30}$/i.test(part)) references.add(part.toLowerCase())
    }
    return references
  } catch {
    return new Set<string>()
  }
}

export function databaseIsExactConfiguredStaging(environment: NodeJS.ProcessEnv) {
  const current = databaseProjectReferences(environment.DATABASE_URL)
  const staging = new Set([
    ...databaseProjectReferences(environment.SUPABASE_STAGING_DATABASE_URL),
    ...databaseProjectReferences(environment.SUPABASE_STAGING_DIRECT_URL),
    ...databaseProjectReferences(environment.SUPABASE_URL),
  ])
  const production = new Set([
    ...databaseProjectReferences(environment.SUPABASE_PROD_DATABASE_URL),
    ...databaseProjectReferences(environment.SUPABASE_PROD_DIRECT_URL),
  ])
  if (current.size === 0 || staging.size === 0) return false
  if ([...current].some((reference) => production.has(reference))) return false
  return [...current].some((reference) => staging.has(reference))
}

export function membershipReauthorizationClassification(input: {
  kind: string
  status: string
  autoRenew: boolean
  stripeProcessor: string
  stripeSubscriptionId: string | null
  stripePaymentMethodId: string | null
  stripeCustomerId: string | null
  canceledAt: Date | null
  providerAgreementCount: number
}) {
  if (!new Set(["MEMBERSHIP", "PACK"]).has(input.kind)) return "EXCLUDED" as const
  if (input.stripeProcessor === "PROVIDER_NEUTRAL") return "EXCLUDED" as const
  if (input.canceledAt || input.status === "cancelled" || input.status === "ending") {
    return "EXCLUDED" as const
  }
  if (input.providerAgreementCount > 0) return "MANUAL_REVIEW" as const
  if (new Set(["paused", "manual_review"]).has(input.status)) {
    return "MANUAL_REVIEW" as const
  }
  const hasOldAuthorityReference = Boolean(
    input.stripeSubscriptionId ||
      input.stripePaymentMethodId ||
      input.stripeCustomerId ||
      input.autoRenew
  )
  return hasOldAuthorityReference &&
    new Set([
      "active",
      "past_due",
      "payment_method_required",
      "authentication_required",
      "billing",
    ]).has(input.status)
    ? ("READY" as const)
    : ("MANUAL_REVIEW" as const)
}

function maskedEmail(email: string) {
  const [name, domain] = email.split("@")
  return `${name?.slice(0, 1) || "*"}***@${domain || "hidden"}`
}

function jsonRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function secureWriteJson(filename: string, value: unknown) {
  const descriptor = fs.openSync(filename, "wx", 0o600)
  try {
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2), "utf8")
  } finally {
    fs.closeSync(descriptor)
  }
}

function printUsage() {
  console.log(`Usage:
  pnpm payments:membership-reauthorization -- --studio=<subdomain>

Apply to staging only after reviewing the dry run:
  pnpm payments:membership-reauthorization -- --studio=<subdomain> --batch=<id> --apply \\
    --backup=/absolute/path/before.json --old-provider-charging-stopped \\
    --confirm=${APPLY_CONFIRMATION}

Dry-run is database-enforced READ ONLY. Apply preserves credits and entitlement
history, stops automatic charging, and marks customers for secure card
re-authorisation. It never calls a payment provider or charges a card.`)
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printUsage()
    return
  }
  const args = parseMembershipReauthorizationArguments(process.argv.slice(2))
  loadLocalEnv()
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required")
  if (args.apply && !databaseIsExactConfiguredStaging(process.env)) {
    throw new Error(
      "Apply refused: DATABASE_URL is not the exact configured staging Supabase project"
    )
  }
  const { db } = await import("../src/lib/db")
  try {
    const studio = await db.studio.findUnique({
      where: { subdomain: args.studio },
      select: { id: true, name: true, subdomain: true },
    })
    if (!studio) throw new Error("Studio not found")
    const collect = async (reader: typeof db) =>
      reader.clientBookingPlan.findMany({
        where: {
          studioId: studio.id,
          kind: { in: ["MEMBERSHIP", "PACK"] },
        },
        orderBy: [{ clientId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        include: {
          client: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          providerBillingAgreements: { select: { id: true, status: true } },
          creditGrants: {
            where: { status: "ACTIVE" },
            select: { id: true, remainingCredits: true, expiresAt: true },
          },
        },
      })
    const plans = args.apply
      ? await collect(db)
      : await db.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(READ_ONLY)
            return collect(tx as unknown as typeof db)
          },
          { isolationLevel: "RepeatableRead", timeout: 120_000 }
        )
    const rows = plans.map((plan) => {
      const classification = membershipReauthorizationClassification({
        kind: plan.kind,
        status: plan.status,
        autoRenew: plan.autoRenew,
        stripeProcessor: plan.stripeProcessor,
        stripeSubscriptionId: plan.stripeSubscriptionId,
        stripePaymentMethodId: plan.stripePaymentMethodId,
        stripeCustomerId: plan.stripeCustomerId,
        canceledAt: plan.cancelledAt,
        providerAgreementCount: plan.providerBillingAgreements.filter((agreement) =>
          new Set(["PENDING", "ACTIVE", "PAUSED", "BROKEN"]).has(agreement.status)
        ).length,
      })
      return {
        plan,
        classification,
        activeCredits: plan.creditGrants.reduce(
          (sum, grant) => sum + grant.remainingCredits,
          0
        ),
      }
    })
    const ready = rows.filter((row) => row.classification === "READY")
    const manualReview = rows.filter(
      (row) => row.classification === "MANUAL_REVIEW"
    )
    const manifestHash = createHash("sha256")
      .update(
        ready
          .map((row) => `${row.plan.id}:${row.plan.updatedAt.toISOString()}`)
          .join("\n")
      )
      .digest("hex")

    let applied = 0
    if (args.apply) {
      secureWriteJson(args.backup as string, {
        version: 1,
        createdAt: new Date().toISOString(),
        studio,
        batchId: args.batchId,
        manifestHash,
        plans: ready.map((row) => row.plan),
      })
      const preparedAt = new Date()
      await db.$transaction(async (tx) => {
        for (const row of ready) {
          const plan = row.plan
          const metadata = jsonRecord(plan.metadata)
          const updated = await tx.clientBookingPlan.updateMany({
            where: {
              id: plan.id,
              studioId: studio.id,
              updatedAt: plan.updatedAt,
              stripeProcessor: plan.stripeProcessor,
              status: plan.status,
              autoRenew: plan.autoRenew,
            },
            data: {
              status: "payment_method_required",
              autoRenew: false,
              nextChargeAt: null,
              stripeProcessor: "PROVIDER_NEUTRAL",
              failedBillingAt: preparedAt,
              billingFailureMessage:
                "Automatic billing is stopped until the customer securely authorises a new payment method.",
              metadata: {
                ...metadata,
                paymentReauthorization: {
                  version: 1,
                  state: "REQUIRED",
                  reason: MEMBERSHIP_REAUTHORIZATION_REASON,
                  batchId: args.batchId,
                  preparedAt: preparedAt.toISOString(),
                  noChargeBeforeCustomerAuthorization: true,
                  oldProviderChargingStoppedConfirmed: true,
                  original: {
                    status: plan.status,
                    autoRenew: plan.autoRenew,
                    nextChargeAt: plan.nextChargeAt?.toISOString() || null,
                    stripeProcessor: plan.stripeProcessor,
                    stripeSubscriptionId: plan.stripeSubscriptionId,
                    stripePaymentMethodId: plan.stripePaymentMethodId,
                    stripeConnectedAccountId: plan.stripeConnectedAccountId,
                    stripeCustomerId: plan.stripeCustomerId,
                    currentIntervalStart:
                      plan.currentIntervalStart?.toISOString() || null,
                    currentIntervalEnd:
                      plan.currentIntervalEnd?.toISOString() || null,
                  },
                  preservedActiveCredits: row.activeCredits,
                },
              } as Prisma.InputJsonObject,
            },
          })
          if (updated.count !== 1) {
            throw new Error(
              `Plan ${plan.id} changed after the report; no re-authorisation rows were applied`
            )
          }
          applied += 1
        }
      }, { maxWait: 10_000, timeout: 120_000 })
    }

    const contact = (row: (typeof rows)[number]) => ({
      planId: row.plan.id,
      kind: row.plan.kind,
      title: row.plan.title,
      locationId: row.plan.locationId,
      status: row.plan.status,
      activeCreditsPreserved: row.activeCredits,
      email: args.includePersonalData
        ? row.plan.client.email
        : maskedEmail(row.plan.client.email),
      ...(args.includePersonalData
        ? {
            firstName: row.plan.client.firstName,
            lastName: row.plan.client.lastName,
          }
        : {}),
    })
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: args.apply ? "STAGING_APPLY" : "READ_ONLY_DRY_RUN",
          studio,
          batchId: args.batchId,
          manifestHash,
          safety: {
            providerCalls: 0,
            chargesCreated: 0,
            refundsCreated: 0,
            creditsChanged: 0,
            productionAllowed: false,
          },
          summary: {
            scanned: rows.length,
            ready: ready.length,
            manualReview: manualReview.length,
            excluded: rows.filter((row) => row.classification === "EXCLUDED").length,
            applied,
          },
          customersToContact: ready.map(contact),
          manualReview: manualReview.map(contact),
          ...(args.apply ? { backup: args.backup } : {}),
        },
        null,
        2
      )
    )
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
