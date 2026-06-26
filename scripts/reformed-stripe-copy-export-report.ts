import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { loadLocalEnv } from "./lib/load-local-env"

type PrismaClientType = import("@prisma/client").PrismaClient

type CopyRow = {
  customer_id_old: string
  source_id_old: string
  customer_id_new: string
  source_id_new: string
}

type AccountInput = {
  sourceAccount: "ie" | "ni"
  label: string
  currency: string
  expectedTargetStripeAccountId: string
  dir: string
}

type CustomerCopySummary = {
  sourceAccount: string
  accountLabel: string
  currency: string
  expectedTargetStripeAccountId: string
  sourceFile: string
  oldStripeCustomerId: string
  newStripeCustomerId: string
  copiedPaymentMethodCount: number
  oldPaymentMethodIds: string
  newPaymentMethodIds: string
  customerIdChanged: string
  existingDbClientId: string
  existingDbClientEmail: string
  existingDbClientName: string
  existingDbMappingStatus: string
  importReadyStatus: string
  notes: string
}

function argValue(name: string) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function parseCsvLine(line: string) {
  const values: string[] = []
  let current = ""
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === "\"") {
      if (quoted && line[index + 1] === "\"") {
        current += "\""
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (char === "," && !quoted) {
      values.push(current)
      current = ""
    } else {
      current += char
    }
  }
  values.push(current)
  return values
}

function readCsv(filePath: string): CopyRow[] {
  const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "")
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length === 0) return []
  const headers = parseCsvLine(lines[0])
  const expected = ["customer_id_old", "source_id_old", "customer_id_new", "source_id_new"]
  const missing = expected.filter((header) => !headers.includes(header))
  if (missing.length > 0) {
    throw new Error(`Unexpected Stripe copy CSV headers in ${filePath}. Missing: ${missing.join(", ")}`)
  }
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line)
    const row: Record<string, string> = {}
    for (const [index, header] of headers.entries()) row[header] = values[index] || ""
    return {
      customer_id_old: row.customer_id_old,
      source_id_old: row.source_id_old,
      customer_id_new: row.customer_id_new,
      source_id_new: row.source_id_new,
    }
  })
}

function csvEscape(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value)
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, "\"\"")}"`
  return text
}

function writeCsv<T extends Record<string, unknown>>(filePath: string, rows: T[], headers: string[]) {
  writeFileSync(
    filePath,
    `${headers.join(",")}\n${rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")).join("\n")}\n`,
  )
}

function fullName(client: { firstName: string; lastName: string } | null | undefined) {
  if (!client) return ""
  return [client.firstName, client.lastName].map((part) => part.trim()).filter(Boolean).join(" ")
}

function getCsvFile(dir: string) {
  if (!existsSync(dir)) throw new Error(`Missing Stripe export directory: ${dir}`)
  const files = readdirSync(dir).filter((file) => file.toLowerCase().endsWith(".csv")).sort()
  if (files.length !== 1) {
    throw new Error(`Expected exactly one Stripe copy CSV in ${dir}; found ${files.length}.`)
  }
  return path.join(dir, files[0])
}

async function main() {
  loadLocalEnv()

  const target = argValue("--target") || "prod"
  if (target !== "prod") throw new Error("Only --target prod is supported.")

  const sourceRoot =
    argValue("--source-root") ||
    path.join(process.cwd(), "imports", "reformed", "incoming", "final-2026-06-24", "stripe")
  const reportRoot =
    argValue("--out-dir") ||
    path.join(process.cwd(), "imports", "reformed", "reports", "final-2026-06-24", "stripe-copy-export-report")

  const prodUrl = process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL
  if (!prodUrl) throw new Error("Missing SUPABASE_PROD_DIRECT_URL or SUPABASE_PROD_DATABASE_URL.")
  process.env.DATABASE_URL = prodUrl
  process.env.DIRECT_URL = prodUrl

  const { PrismaClient } = await import("@prisma/client")
  const prisma: PrismaClientType = new PrismaClient()

  const studio = await prisma.studio.findUnique({
    where: { subdomain: "reformed" },
    select: {
      id: true,
      name: true,
      subdomain: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeAccounts: {
        where: { status: "ACTIVE", disabledAt: null },
        select: {
          label: true,
          stripeAccountId: true,
          currency: true,
          location: { select: { name: true } },
        },
        orderBy: [{ isDefault: "desc" }, { label: "asc" }],
      },
      clientStripeCustomers: {
        select: {
          stripeConnectedAccountId: true,
          stripeCustomerId: true,
          client: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      },
    },
  })

  if (!studio) throw new Error("Reformed studio not found in target database.")

  const donegalAccount = studio.stripeAccounts.find((account) => account.currency.toLowerCase() === "eur")
  const enniskillenAccount = studio.stripeAccounts.find((account) => account.currency.toLowerCase() === "gbp")
  if (!donegalAccount || !enniskillenAccount) {
    throw new Error("Expected active EUR and GBP connected Stripe accounts for Reformed.")
  }

  const inputs: AccountInput[] = [
    {
      sourceAccount: "ie",
      label: "Donegal EUR",
      currency: "eur",
      expectedTargetStripeAccountId: donegalAccount.stripeAccountId,
      dir: path.join(sourceRoot, "donegal-eur"),
    },
    {
      sourceAccount: "ni",
      label: "Enniskillen GBP",
      currency: "gbp",
      expectedTargetStripeAccountId: enniskillenAccount.stripeAccountId,
      dir: path.join(sourceRoot, "enniskillen-gbp"),
    },
  ]

  const existingMappingByAccountAndCustomer = new Map<string, (typeof studio.clientStripeCustomers)[number]>()
  for (const mapping of studio.clientStripeCustomers) {
    existingMappingByAccountAndCustomer.set(
      `${mapping.stripeConnectedAccountId}:${mapping.stripeCustomerId}`,
      mapping,
    )
  }

  mkdirSync(reportRoot, { recursive: true })

  const customerRows: CustomerCopySummary[] = []
  const accountSummaries = []

  for (const input of inputs) {
    const filePath = getCsvFile(input.dir)
    const rows = readCsv(filePath)
    const grouped = new Map<
      string,
      {
        oldCustomerId: string
        newCustomerId: string
        oldPaymentMethods: Set<string>
        newPaymentMethods: Set<string>
      }
    >()

    for (const row of rows) {
      const key = `${row.customer_id_old}:${row.customer_id_new}`
      const current =
        grouped.get(key) ||
        {
          oldCustomerId: row.customer_id_old,
          newCustomerId: row.customer_id_new,
          oldPaymentMethods: new Set<string>(),
          newPaymentMethods: new Set<string>(),
        }
      if (row.source_id_old) current.oldPaymentMethods.add(row.source_id_old)
      if (row.source_id_new) current.newPaymentMethods.add(row.source_id_new)
      grouped.set(key, current)
    }

    let existingDbMappings = 0
    for (const copy of grouped.values()) {
      const existingMapping = existingMappingByAccountAndCustomer.get(
        `${input.expectedTargetStripeAccountId}:${copy.newCustomerId}`,
      )
      if (existingMapping) existingDbMappings += 1
      const notes = [
        "Copy export has customer/payment-method IDs only; it does not include email, name, metadata, or subscriptions.",
      ]
      customerRows.push({
        sourceAccount: input.sourceAccount,
        accountLabel: input.label,
        currency: input.currency,
        expectedTargetStripeAccountId: input.expectedTargetStripeAccountId,
        sourceFile: filePath,
        oldStripeCustomerId: copy.oldCustomerId,
        newStripeCustomerId: copy.newCustomerId,
        copiedPaymentMethodCount: copy.newPaymentMethods.size,
        oldPaymentMethodIds: [...copy.oldPaymentMethods].join("|"),
        newPaymentMethodIds: [...copy.newPaymentMethods].join("|"),
        customerIdChanged: copy.oldCustomerId === copy.newCustomerId ? "no" : "yes",
        existingDbClientId: existingMapping?.client.id || "",
        existingDbClientEmail: existingMapping?.client.email || "",
        existingDbClientName: fullName(existingMapping?.client),
        existingDbMappingStatus: existingMapping ? "already_mapped_in_db" : "not_currently_mapped",
        importReadyStatus: existingMapping
          ? "already_mapped"
          : "blocked_until_customer_identity_export_or_live_stripe_lookup",
        notes: notes.join(" "),
      })
    }

    accountSummaries.push({
      sourceAccount: input.sourceAccount,
      accountLabel: input.label,
      currency: input.currency,
      expectedTargetStripeAccountId: input.expectedTargetStripeAccountId,
      sourceFile: filePath,
      copyRows: rows.length,
      uniqueCustomerPairs: grouped.size,
      uniqueOldCustomers: new Set(rows.map((row) => row.customer_id_old)).size,
      uniqueNewCustomers: new Set(rows.map((row) => row.customer_id_new)).size,
      copiedPaymentMethods: new Set(rows.map((row) => row.source_id_new).filter(Boolean)).size,
      customersAlreadyMappedInDb: existingDbMappings,
      customersNotMappedInDb: grouped.size - existingDbMappings,
    })
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    target,
    reportRoot,
    sourceRoot,
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      multiStripeAccountsAllowed: studio.multiStripeAccountsAllowed,
      multiStripeAccountsEnabled: studio.multiStripeAccountsEnabled,
      existingClientStripeCustomerMappings: studio.clientStripeCustomers.length,
    },
    accounts: accountSummaries,
    totals: {
      copyRows: accountSummaries.reduce((sum, row) => sum + row.copyRows, 0),
      uniqueCustomerPairs: customerRows.length,
      copiedPaymentMethods: accountSummaries.reduce((sum, row) => sum + row.copiedPaymentMethods, 0),
      customersAlreadyMappedInDb: customerRows.filter((row) => row.existingDbMappingStatus === "already_mapped_in_db")
        .length,
      customersNotMappedInDb: customerRows.filter((row) => row.existingDbMappingStatus === "not_currently_mapped")
        .length,
      importReadyFromCopyFilesOnly: customerRows.filter((row) => row.importReadyStatus === "already_mapped").length,
      blockedUntilIdentityExportOrLiveStripeLookup: customerRows.filter((row) =>
        row.importReadyStatus.includes("blocked"),
      ).length,
    },
    conclusion:
      "These Stripe copy CSVs verify copied payment methods by Stripe customer ID, but they are not sufficient to map customers to CURRENT clients because they contain no email/name/source metadata/subscription data.",
  }

  const headers = [
    "sourceAccount",
    "accountLabel",
    "currency",
    "expectedTargetStripeAccountId",
    "sourceFile",
    "oldStripeCustomerId",
    "newStripeCustomerId",
    "copiedPaymentMethodCount",
    "customerIdChanged",
    "existingDbClientId",
    "existingDbClientEmail",
    "existingDbClientName",
    "existingDbMappingStatus",
    "importReadyStatus",
    "notes",
    "oldPaymentMethodIds",
    "newPaymentMethodIds",
  ]

  writeFileSync(path.join(reportRoot, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`)
  writeCsv(path.join(reportRoot, "stripe-copy-customers.csv"), customerRows, headers)

  const md = [
    "# Reformed Stripe Copy Export Report",
    "",
    `Generated: ${summary.generatedAt}`,
    `Target: ${target}`,
    `Studio: ${studio.name} (${studio.subdomain})`,
    "",
    "## What these files prove",
    "",
    "- Stripe payment methods were copied into the new connected accounts for the listed Stripe customer IDs.",
    "- The files include old/new customer IDs and old/new payment method IDs.",
    "",
    "## What these files do not contain",
    "",
    "- Customer email/name/phone.",
    "- LegitFit client ID or CURRENT client ID.",
    "- Subscription IDs/statuses.",
    "- Stripe customer metadata.",
    "",
    "## Totals",
    "",
    `- Copy rows: ${summary.totals.copyRows}`,
    `- Unique customer pairs: ${summary.totals.uniqueCustomerPairs}`,
    `- Copied payment methods: ${summary.totals.copiedPaymentMethods}`,
    `- Customers already mapped in prod DB: ${summary.totals.customersAlreadyMappedInDb}`,
    `- Customers not mapped in prod DB: ${summary.totals.customersNotMappedInDb}`,
    "",
    "## By Account",
    "",
    ...accountSummaries.map(
      (account) =>
        `- ${account.accountLabel}: ${account.uniqueNewCustomers} copied customers, ${account.copiedPaymentMethods} copied payment methods, ${account.customersAlreadyMappedInDb} already mapped in DB.`,
    ),
    "",
    "## Conclusion",
    "",
    summary.conclusion,
    "",
    "Next source needed for person-level matching: live Stripe customer/subscription lookup with a live key, or Stripe Customers + Subscriptions exports including customer ID, email, metadata, subscription ID, status, and connected account.",
    "",
    "No database writes were performed.",
    "",
  ].join("\n")
  writeFileSync(path.join(reportRoot, "README.md"), md)

  console.log(JSON.stringify({ reportRoot, summary }, null, 2))

  await prisma.$disconnect()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
