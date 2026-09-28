import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Prisma, PrismaClient } from "@prisma/client"
import Stripe from "stripe"
import {
  ABANDONED_CHECKOUT_FAILURE_MESSAGE,
  ABANDONED_CHECKOUT_MIN_AGE_MS,
  classifyPendingStripePayment,
  isPastAbandonedCheckoutGrace,
  isVaultSubscriptionIntent,
  type PendingStripePaymentOutcome,
} from "../src/lib/abandoned-checkout-payments"
import { STRIPE_API_VERSION } from "../src/lib/stripe"
import {
  getBackupStripeConfiguration,
  type StripeRuntime,
} from "../src/lib/stripe-payment-processor"
import { retrieveStripePaymentIntentSnapshot } from "../src/lib/stripe-payment-intent-snapshot"

// Asks Stripe for the real state of every old PENDING Stripe payment and sorts
// them into abandoned / succeeded-but-unrecorded / other.
//
// Dry run (default): read-only database transaction + read-only Stripe calls.
// Writes <out>/dry-run-<time>.json and a CSV of anything a person must decide.
//
// --apply <dry-run.json> --expect <n>: closes ONLY the abandoned payments listed
// in that approved dry run. Each one is re-checked in the database and with
// Stripe first; it is marked FAILED with a fixed failureMessage only if it is
// still PENDING, older than 48 hours, has no bookings/credits/orders attached,
// and Stripe still says no money was taken. It never grants credits, creates
// bookings, refunds, or changes anything in Stripe. Succeeded-but-unrecorded
// payments are only listed, for a person to decide, and so are Vault
// subscription checkouts (the Vault finalizer cannot record a late payment
// against a FAILED row).
//
// Run against production with production env injected (nothing written to disk):
//   vercel env run -e production -- pnpm payments:abandoned-checkouts --out <dir>
//   vercel env run -e production -- pnpm payments:abandoned-checkouts --out <dir> --apply <dry-run.json> --expect <n>
// Options: --studio <id> (repeatable), --processor PRIMARY|BACKUP,
// --local-env <file> (where to find STRIPE_BACKUP_READONLY_KEY, default .env.local),
// --allow-test-keys (local/staging QA only).
//
// The backup Stripe account's secret key cannot be read out of Vercel. Backup
// payments are then checked with a restricted read-only key from that Stripe
// account (PaymentIntents, Charges, Refunds: Read), saved by a person as
// STRIPE_BACKUP_READONLY_KEY in .env.local. Only that one line is read from it.

const STRIPE_CONCURRENCY = 4

type Options = {
  studioIds: string[]
  processor: "PRIMARY" | "BACKUP" | null
  localEnvFile: string
  outDir: string
  applyFile: string | null
  expect: number | null
  allowTestKeys: boolean
}

type ReportRow = {
  paymentId: string
  studioId: string
  studioName: string
  clientId: string
  clientName: string
  clientEmail: string | null
  description: string | null
  amountMinor: number
  currency: string
  createdAt: string
  processor: string
  stripeAccountId: string | null
  paymentIntentId: string
  linkedRecords: number
  stripeStatus: string | null
  stripeAmountReceived: number | null
  outcome: PendingStripePaymentOutcome
  reason: string
}

type DryRunReport = {
  kind: "abandoned-checkout-dry-run"
  generatedAt: string
  databaseRef: string
  stripeMode: string
  cutoff: string
  studioIds: string[]
  processor: string | null
  skippedRecent: number
  counts: Record<string, Record<PendingStripePaymentOutcome, number>>
  rows: ReportRow[]
}

function parseOptions(argv: string[]): Options {
  const options: Options = {
    studioIds: [],
    processor: null,
    localEnvFile: path.resolve(".env.local"),
    outDir: path.resolve("output/reports/abandoned-checkouts"),
    applyFile: null,
    expect: null,
    allowTestKeys: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = () => {
      const next = argv[index + 1]
      if (!next || next.startsWith("--")) throw new Error(`${arg} needs a value`)
      index += 1
      return next
    }
    if (arg === "--studio") options.studioIds.push(value())
    else if (arg === "--processor") {
      const processor = value()
      if (processor !== "PRIMARY" && processor !== "BACKUP") throw new Error("--processor must be PRIMARY or BACKUP")
      options.processor = processor
    }
    else if (arg === "--local-env") options.localEnvFile = path.resolve(value())
    else if (arg === "--out") options.outDir = path.resolve(value())
    else if (arg === "--apply") options.applyFile = path.resolve(value())
    else if (arg === "--expect") options.expect = Number(value())
    else if (arg === "--allow-test-keys") options.allowTestKeys = true
    else throw new Error(`Unknown option ${arg}`)
  }
  if (options.applyFile && !Number.isSafeInteger(options.expect)) {
    throw new Error("--apply needs --expect <number of abandoned payments you approved>")
  }
  return options
}

// Supabase pooler usernames look like postgres.<projectRef>; show only that,
// never the URL, so the operator can see which database is targeted.
function databaseRefFromUrl(url: string) {
  const parsed = new URL(url)
  const user = decodeURIComponent(parsed.username)
  return user.includes(".") ? user.split(".").slice(1).join(".") : parsed.hostname
}

function keyMode(key: string | undefined) {
  const value = String(key || "")
  if (/^(sk|rk)_live_/.test(value)) return "live"
  return value ? "test" : "missing"
}

function readBackupReadOnlyKey(localEnvFile: string) {
  const fromEnv = String(process.env.STRIPE_BACKUP_READONLY_KEY || "").trim()
  if (fromEnv) return fromEnv
  if (!existsSync(localEnvFile)) return ""
  const line = readFileSync(localEnvFile, "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.trim().startsWith("STRIPE_BACKUP_READONLY_KEY="))
  return line ? line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "") : ""
}

type StripeAccess = {
  label: string
  backupRuntime: Pick<StripeRuntime, "stripe" | "connectedAccountId"> | null
}

function prepareStripe(
  payments: Array<{ stripeProcessor: string; stripeConnectedAccountId: string | null }>,
  options: Options
): StripeAccess {
  const labels: string[] = []
  const modes: string[] = []
  let backupRuntime: StripeAccess["backupRuntime"] = null

  if (payments.some((payment) => payment.stripeProcessor !== "BACKUP")) {
    const mode = keyMode(process.env.STRIPE_SECRET_KEY)
    if (mode === "missing") throw new Error("STRIPE_SECRET_KEY is not set")
    modes.push(mode)
    labels.push(`main account ${mode}`)
  }

  const backupPayments = payments.filter((payment) => payment.stripeProcessor === "BACKUP")
  if (backupPayments.length > 0) {
    const accounts = new Set(backupPayments.map((payment) => payment.stripeConnectedAccountId))
    if (accounts.size !== 1) {
      throw new Error("Backup payments are pinned to more than one Stripe account; check them separately")
    }
    const configured = getBackupStripeConfiguration()
    if (configured.runtimeReady) {
      const mode = keyMode(configured.secretKey)
      modes.push(mode)
      labels.push(`backup account ${mode}`)
    } else {
      const readOnlyKey = readBackupReadOnlyKey(options.localEnvFile)
      if (!readOnlyKey) {
        throw new Error(
          "The backup Stripe key is not available here. Save a restricted read-only key from the backup " +
            "Stripe account as STRIPE_BACKUP_READONLY_KEY in .env.local, or run with --processor PRIMARY."
        )
      }
      const mode = keyMode(readOnlyKey)
      modes.push(mode)
      labels.push(`backup account ${mode} (read-only key)`)
      backupRuntime = {
        stripe: new Stripe(readOnlyKey, { apiVersion: STRIPE_API_VERSION, typescript: true }),
        connectedAccountId: null,
      }
    }
  }

  if (modes.some((mode) => mode !== "live") && !options.allowTestKeys) {
    throw new Error(
      `Stripe keys are not live (${labels.join(", ")}). Run through \`vercel env run -e production\` ` +
        "from a folder without .env.local, or pass --allow-test-keys for QA."
    )
  }
  return { label: labels.join(", ") || "not needed", backupRuntime }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
) {
  const results = new Array<R>(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next
        next += 1
        results[index] = await worker(items[index], index)
      }
    })
  )
  return results
}

const candidateSelect = {
  id: true,
  studioId: true,
  studio: { select: { name: true } },
  clientId: true,
  client: { select: { firstName: true, lastName: true, email: true } },
  description: true,
  amount: true,
  currency: true,
  status: true,
  createdAt: true,
  stripeProcessor: true,
  stripeConnectedAccountId: true,
  stripePaymentIntentId: true,
  provider: true,
  providerAccountId: true,
  providerSessionId: true,
  providerTransactionId: true,
  membershipBillingAttempt: { select: { id: true } },
  merchOrder: { select: { id: true } },
  giftPurchase: { select: { id: true } },
  promotionRedemption: { select: { id: true } },
  specialOfferRedemption: { select: { id: true } },
  membershipArrangement: { select: { id: true } },
  _count: {
    select: {
      bookings: true,
      creditGrants: true,
      creditLedger: true,
      refunds: true,
      disputes: true,
      paymentOperations: true,
    },
  },
} satisfies Prisma.PaymentSelect

type Candidate = Prisma.PaymentGetPayload<{ select: typeof candidateSelect }>

function linkedRecordCount(payment: Candidate) {
  return (
    Object.values(payment._count).reduce((sum, count) => sum + count, 0) +
    [
      payment.membershipBillingAttempt,
      payment.merchOrder,
      payment.giftPurchase,
      payment.promotionRedemption,
      payment.specialOfferRedemption,
      payment.membershipArrangement,
    ].filter(Boolean).length
  )
}

function candidateWhere(options: Options, cutoff: Date): Prisma.PaymentWhereInput {
  return {
    status: "PENDING",
    stripePaymentIntentId: { not: null },
    // Provider-neutral payments have their own processor lifecycle.
    provider: null,
    providerAccountId: null,
    providerSessionId: null,
    providerTransactionId: null,
    createdAt: { lt: cutoff },
    ...(options.studioIds.length > 0 ? { studioId: { in: options.studioIds } } : {}),
    ...(options.processor ? { stripeProcessor: options.processor } : {}),
  }
}

async function checkWithStripe(payment: Candidate, stripe: StripeAccess) {
  try {
    const provider = await retrieveStripePaymentIntentSnapshot(
      payment,
      payment.stripeProcessor === "BACKUP" ? stripe.backupRuntime ?? undefined : undefined
    )
    return { provider, error: null as string | null }
  } catch (error) {
    return {
      provider: null,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function toRow(
  payment: Candidate,
  check: Awaited<ReturnType<typeof checkWithStripe>>
): ReportRow {
  const linked = linkedRecordCount(payment)
  let outcome: PendingStripePaymentOutcome = "OTHER"
  let reason: string
  if (!check.provider) {
    reason = `Stripe could not be checked: ${check.error}`
  } else if (check.provider.id !== payment.stripePaymentIntentId) {
    reason = "Stripe returned a different PaymentIntent"
  } else {
    outcome = classifyPendingStripePayment(check.provider)
    if (outcome === "ABANDONED" && linked > 0) {
      outcome = "OTHER"
      reason = `Stripe took no money, but ${linked} linked record(s) exist; needs a person`
    } else if (outcome === "ABANDONED") {
      reason = "Customer left checkout; Stripe took no money"
    } else if (outcome === "SUCCEEDED_UNRECORDED") {
      reason =
        check.provider.amountRefunded > 0
          ? `Charged, and Stripe shows ${check.provider.amountRefunded} refunded`
          : "Charged in Stripe but never recorded in CURRENT; needs a person"
    } else if (isVaultSubscriptionIntent(check.provider.metadataType)) {
      reason = "Vault subscription checkout; never closed automatically, needs a person"
    } else {
      reason = `Stripe status ${check.provider.status}; needs a person`
    }
  }
  return {
    paymentId: payment.id,
    studioId: payment.studioId,
    studioName: payment.studio.name,
    clientId: payment.clientId,
    clientName: `${payment.client.firstName} ${payment.client.lastName}`.trim(),
    clientEmail: payment.client.email,
    description: payment.description,
    amountMinor: payment.amount,
    currency: payment.currency,
    createdAt: payment.createdAt.toISOString(),
    processor: payment.stripeProcessor,
    stripeAccountId: payment.stripeConnectedAccountId,
    paymentIntentId: payment.stripePaymentIntentId || "",
    linkedRecords: linked,
    stripeStatus: check.provider?.status ?? null,
    stripeAmountReceived: check.provider?.amountReceived ?? null,
    outcome,
    reason,
  }
}

function csv(rows: ReportRow[]) {
  const columns: Array<keyof ReportRow> = [
    "outcome",
    "studioName",
    "clientName",
    "clientEmail",
    "description",
    "amountMinor",
    "currency",
    "createdAt",
    "processor",
    "stripeStatus",
    "stripeAmountReceived",
    "reason",
    "paymentId",
    "paymentIntentId",
  ]
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value)
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  return [columns.join(","), ...rows.map((row) => columns.map((key) => cell(row[key])).join(","))].join("\n") + "\n"
}

async function dryRun(prisma: PrismaClient, options: Options, databaseRef: string) {
  const cutoff = new Date(Date.now() - ABANDONED_CHECKOUT_MIN_AGE_MS)
  const { candidates, skippedRecent } = await prisma.$transaction(async (tx) => {
    // The database rejects any write in this transaction.
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
    const candidates = await tx.payment.findMany({
      where: candidateWhere(options, cutoff),
      select: candidateSelect,
      orderBy: { createdAt: "asc" },
    })
    const skippedRecent = await tx.payment.count({
      where: { ...candidateWhere(options, cutoff), createdAt: { gte: cutoff } },
    })
    return { candidates, skippedRecent }
  }, { timeout: 60_000 })

  const stripe = prepareStripe(candidates, options)
  console.log(`Database ${databaseRef}; Stripe ${stripe.label}`)
  console.log(`Checking ${candidates.length} PENDING Stripe payments older than 48 hours (${skippedRecent} newer ones left alone)…`)

  const rows = await mapWithConcurrency(candidates, STRIPE_CONCURRENCY, async (payment, index) => {
    const row = toRow(payment, await checkWithStripe(payment, stripe))
    if ((index + 1) % 50 === 0) console.log(`  ${index + 1}/${candidates.length}`)
    return row
  })

  const counts: DryRunReport["counts"] = {}
  for (const row of rows) {
    const key = `${row.studioName} (${row.studioId})`
    counts[key] ||= { ABANDONED: 0, SUCCEEDED_UNRECORDED: 0, OTHER: 0 }
    counts[key][row.outcome] += 1
  }

  const report: DryRunReport = {
    kind: "abandoned-checkout-dry-run",
    generatedAt: new Date().toISOString(),
    databaseRef,
    stripeMode: stripe.label,
    cutoff: cutoff.toISOString(),
    studioIds: options.studioIds,
    processor: options.processor,
    skippedRecent,
    counts,
    rows,
  }
  mkdirSync(options.outDir, { recursive: true })
  const stamp = report.generatedAt.replace(/[:.]/g, "-")
  const jsonPath = path.join(options.outDir, `dry-run-${stamp}.json`)
  const csvPath = path.join(options.outDir, `needs-a-person-${stamp}.csv`)
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n")
  writeFileSync(csvPath, csv(rows.filter((row) => row.outcome !== "ABANDONED")))

  console.log("\nResult (nothing was changed):")
  console.table(counts)
  const otherStatuses = new Map<string, number>()
  for (const row of rows.filter((item) => item.outcome === "OTHER")) {
    const key = row.stripeStatus || row.reason.slice(0, 60)
    otherStatuses.set(key, (otherStatuses.get(key) || 0) + 1)
  }
  if (otherStatuses.size > 0) {
    console.log("Other, by Stripe status:", Object.fromEntries(otherStatuses))
  }
  const abandoned = rows.filter((row) => row.outcome === "ABANDONED").length
  console.log(`\nAbandoned and safe to close: ${abandoned}`)
  console.log(`Report: ${jsonPath}`)
  console.log(`Needs a person: ${csvPath}`)
}

async function apply(prisma: PrismaClient, options: Options, databaseRef: string) {
  const report = JSON.parse(readFileSync(options.applyFile!, "utf8")) as DryRunReport
  if (report.kind !== "abandoned-checkout-dry-run") {
    throw new Error("--apply needs a dry-run report written by this script")
  }
  if (report.databaseRef !== databaseRef) {
    throw new Error(
      `The approved report was made against database ${report.databaseRef}, not ${databaseRef}`
    )
  }
  const approved = report.rows.filter((row) => row.outcome === "ABANDONED")
  if (approved.length !== options.expect) {
    throw new Error(
      `The report lists ${approved.length} abandoned payments but --expect says ${options.expect}`
    )
  }
  const stripe = prepareStripe(
    approved.map((row) => ({ stripeProcessor: row.processor, stripeConnectedAccountId: row.stripeAccountId })),
    options
  )
  console.log(`Database ${databaseRef}; Stripe ${stripe.label}`)
  console.log(`Re-checking and closing ${approved.length} approved abandoned payments…`)

  const results = await mapWithConcurrency(approved, STRIPE_CONCURRENCY, async (row, index) => {
    const skip = (reason: string) => ({ paymentId: row.paymentId, result: "SKIPPED" as const, reason })
    const payment = await prisma.payment.findUnique({
      where: { id: row.paymentId },
      select: candidateSelect,
    })
    if (!payment) return skip("Payment no longer exists")
    if (payment.status !== "PENDING") return skip(`Now ${payment.status}`)
    if (payment.stripePaymentIntentId !== row.paymentIntentId) return skip("PaymentIntent changed")
    if (payment.provider || payment.providerAccountId || payment.providerSessionId || payment.providerTransactionId) {
      return skip("Now a provider-neutral payment")
    }
    if (!isPastAbandonedCheckoutGrace(payment.createdAt)) return skip("Created in the last 48 hours")
    if (linkedRecordCount(payment) > 0) return skip("Has linked bookings, credits or orders")

    const check = await checkWithStripe(payment, stripe)
    const fresh = toRow(payment, check)
    if (fresh.outcome !== "ABANDONED") return skip(`Stripe re-check: ${fresh.reason}`)

    const closed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`)
      const locked = await tx.payment.findUnique({
        where: { id: payment.id },
        select: candidateSelect,
      })
      if (!locked || locked.status !== "PENDING" || linkedRecordCount(locked) > 0) return 0
      const update = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: "PENDING",
          stripePaymentIntentId: row.paymentIntentId,
        },
        data: {
          status: "FAILED",
          failureMessage: ABANDONED_CHECKOUT_FAILURE_MESSAGE,
        },
      })
      return update.count
    })
    if ((index + 1) % 50 === 0) console.log(`  ${index + 1}/${approved.length}`)
    return closed === 1
      ? { paymentId: row.paymentId, result: "CLOSED" as const, reason: fresh.reason }
      : skip("Changed while closing")
  })

  const closed = results.filter((item) => item.result === "CLOSED").length
  const skipped = results.filter((item) => item.result === "SKIPPED")
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const logPath = path.join(options.outDir, `apply-${stamp}.json`)
  mkdirSync(options.outDir, { recursive: true })
  writeFileSync(
    logPath,
    JSON.stringify(
      {
        kind: "abandoned-checkout-apply",
        appliedAt: new Date().toISOString(),
        databaseRef,
        fromReport: options.applyFile,
        failureMessage: ABANDONED_CHECKOUT_FAILURE_MESSAGE,
        closed,
        skipped: skipped.length,
        results,
      },
      null,
      2
    ) + "\n"
  )
  console.log(`\nClosed ${closed}; left alone ${skipped.length}.`)
  if (skipped.length > 0) console.table(skipped.slice(0, 20))
  console.log(`Log: ${logPath}`)
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  const url = String(process.env.DATABASE_URL || "").trim()
  if (!url) throw new Error("DATABASE_URL is not set; there is no default database.")
  const databaseRef = databaseRefFromUrl(url)
  const prisma = new PrismaClient({ datasources: { db: { url } } })
  try {
    if (options.applyFile) await apply(prisma, options, databaseRef)
    else await dryRun(prisma, options, databaseRef)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
