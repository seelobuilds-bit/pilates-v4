import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { loadLocalEnv } from "./lib/load-local-env"

type PrismaClientType = import("@prisma/client").PrismaClient

type SourceAccount = "ie" | "ni"

type CsvRow = Record<string, string>

type SourceClient = {
  _id?: string
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  sourceAccount: SourceAccount
}

type MatchRow = {
  sourceAccount: string
  accountLabel: string
  currency: string
  connectedAccountId: string
  stripeCustomerId: string
  stripeEmail: string
  stripeName: string
  stripeDescription: string
  stripeCreatedUtc: string
  cardId: string
  cardBrand: string
  cardLast4: string
  cardExpMonth: string
  cardExpYear: string
  cardFingerprint: string
  delinquent: string
  plan: string
  status: string
  cancelAtPeriodEnd: string
  totalSpend: string
  paymentCount: string
  inCopyExport: string
  copiedPaymentMethodCount: string
  dbClientId: string
  dbClientEmail: string
  dbClientName: string
  sourceLegitfitIds: string
  sourceNames: string
  sourceMatchCount: string
  matchStatus: string
  matchedBy: string
  existingDbMappingStatus: string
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

function readCsv(filePath: string): CsvRow[] {
  const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "")
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length === 0) return []
  const headers = parseCsvLine(lines[0])
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line)
    const row: CsvRow = {}
    for (const [index, header] of headers.entries()) row[header.trim()] = values[index] || ""
    return row
  })
}

function getField(row: CsvRow, name: string) {
  const key = Object.keys(row).find((candidate) => candidate.toLowerCase() === name.toLowerCase())
  return key ? row[key] || "" : ""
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

function normaliseEmail(value: string | null | undefined) {
  return value?.trim().toLowerCase() || ""
}

function fullName(firstName?: string | null, lastName?: string | null) {
  return [firstName, lastName].map((part) => part?.trim()).filter(Boolean).join(" ")
}

function latestDashboardClientIndex(account: SourceAccount) {
  const root = path.join(process.cwd(), "imports", "reformed", "raw-dashboard")
  const candidates: Array<{ filePath: string; clientCount: number; timestamp: number }> = []
  for (const timestampDir of readdirSync(root, { withFileTypes: true })) {
    if (!timestampDir.isDirectory() || !timestampDir.name.startsWith("2026-06-24")) continue
    const filePath = path.join(root, timestampDir.name, account, "full-capture", "clients-index.json")
    if (!existsSync(filePath)) continue
    const parsed = JSON.parse(readFileSync(filePath, "utf8"))
    candidates.push({
      filePath,
      clientCount: Number(parsed.clients?.length || parsed.clientCount || 0),
      timestamp: Date.parse(timestampDir.name) || 0,
    })
  }
  candidates.sort((a, b) => b.clientCount - a.clientCount || b.timestamp - a.timestamp)
  if (!candidates[0]) throw new Error(`No fresh 2026-06-24 clients-index.json found for ${account}`)
  return candidates[0].filePath
}

function readSourceClients(account: SourceAccount): SourceClient[] {
  const filePath = latestDashboardClientIndex(account)
  const parsed = JSON.parse(readFileSync(filePath, "utf8"))
  const clients = Array.isArray(parsed.clients) ? parsed.clients : []
  return clients.map((client: Omit<SourceClient, "sourceAccount">) => ({ ...client, sourceAccount: account }))
}

function getCustomerExportFile(dir: string) {
  const candidates = readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith(".csv"))
    .filter((file) => !file.toLowerCase().startsWith("copy_from_"))
    .sort()
  if (candidates.length !== 1) {
    throw new Error(`Expected exactly one customer export CSV in ${dir}; found ${candidates.length}.`)
  }
  return path.join(dir, candidates[0])
}

function getCopyFile(dir: string) {
  const candidates = readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith(".csv"))
    .filter((file) => file.toLowerCase().startsWith("copy_from_"))
    .sort()
  if (candidates.length !== 1) {
    throw new Error(`Expected exactly one Stripe copy CSV in ${dir}; found ${candidates.length}.`)
  }
  return path.join(dir, candidates[0])
}

function countBy<T>(rows: T[], fn: (row: T) => string) {
  const result: Record<string, number> = {}
  for (const row of rows) {
    const key = fn(row) || "(blank)"
    result[key] = (result[key] || 0) + 1
  }
  return Object.fromEntries(Object.entries(result).sort())
}

async function main() {
  loadLocalEnv()

  const target = argValue("--target") || "prod"
  if (target !== "prod") throw new Error("Only --target prod is supported.")

  const stripeRoot =
    argValue("--stripe-root") ||
    path.join(process.cwd(), "imports", "reformed", "incoming", "final-2026-06-24", "stripe")
  const reportRoot =
    argValue("--out-dir") ||
    path.join(process.cwd(), "imports", "reformed", "reports", "final-2026-06-24", "stripe-customer-export-match")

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
          clientId: true,
        },
      },
    },
  })

  if (!studio) throw new Error("Reformed studio not found in target database.")

  const clients = await prisma.client.findMany({
    where: { studioId: studio.id },
    select: { id: true, email: true, firstName: true, lastName: true },
  })
  const dbClientByEmail = new Map(clients.map((client) => [normaliseEmail(client.email), client]))
  const dbMappingByAccountCustomer = new Map(
    studio.clientStripeCustomers.map((mapping) => [
      `${mapping.stripeConnectedAccountId}:${mapping.stripeCustomerId}`,
      mapping,
    ]),
  )

  const sourceClients = [...readSourceClients("ie"), ...readSourceClients("ni")]
  const sourceByAccountEmail = new Map<string, SourceClient[]>()
  for (const client of sourceClients) {
    const email = normaliseEmail(client.email)
    if (!email) continue
    const key = `${client.sourceAccount}:${email}`
    sourceByAccountEmail.set(key, [...(sourceByAccountEmail.get(key) || []), client])
  }

  const configs = [
    {
      sourceAccount: "ie" as const,
      accountLabel: "Donegal EUR",
      currency: "eur",
      dir: path.join(stripeRoot, "donegal-eur"),
      connectedAccountId: studio.stripeAccounts.find((account) => account.currency.toLowerCase() === "eur")
        ?.stripeAccountId,
    },
    {
      sourceAccount: "ni" as const,
      accountLabel: "Enniskillen GBP",
      currency: "gbp",
      dir: path.join(stripeRoot, "enniskillen-gbp"),
      connectedAccountId: studio.stripeAccounts.find((account) => account.currency.toLowerCase() === "gbp")
        ?.stripeAccountId,
    },
  ]

  const rows: MatchRow[] = []
  const copyCustomersByAccount = new Map<string, Map<string, Set<string>>>()
  const sourceFiles: Record<string, string> = {}

  for (const config of configs) {
    if (!config.connectedAccountId) throw new Error(`Missing connected account for ${config.accountLabel}`)
    const copyFile = getCopyFile(config.dir)
    const customerFile = getCustomerExportFile(config.dir)
    sourceFiles[`${config.sourceAccount}Copy`] = copyFile
    sourceFiles[`${config.sourceAccount}Customers`] = customerFile

    const copyRows = readCsv(copyFile)
    const copiedPaymentMethodsByCustomer = new Map<string, Set<string>>()
    for (const copyRow of copyRows) {
      const customerId = getField(copyRow, "customer_id_new")
      const paymentMethodId = getField(copyRow, "source_id_new")
      if (!customerId) continue
      const paymentMethods = copiedPaymentMethodsByCustomer.get(customerId) || new Set<string>()
      if (paymentMethodId) paymentMethods.add(paymentMethodId)
      copiedPaymentMethodsByCustomer.set(customerId, paymentMethods)
    }
    copyCustomersByAccount.set(config.sourceAccount, copiedPaymentMethodsByCustomer)

    for (const customer of readCsv(customerFile)) {
      const stripeCustomerId = getField(customer, "id") || getField(customer, "ID")
      const stripeEmail = normaliseEmail(getField(customer, "Email"))
      const dbClient = stripeEmail ? dbClientByEmail.get(stripeEmail) : undefined
      const sourceMatches = stripeEmail
        ? sourceByAccountEmail.get(`${config.sourceAccount}:${stripeEmail}`) || []
        : []
      const existingMapping = dbMappingByAccountCustomer.get(`${config.connectedAccountId}:${stripeCustomerId}`)
      const copiedMethods = copiedPaymentMethodsByCustomer.get(stripeCustomerId) || new Set<string>()
      const notes: string[] = []
      let matchStatus = "unmatched"
      let matchedBy = ""
      if (dbClient && sourceMatches.length === 1) {
        matchStatus = "matched"
        matchedBy = "email_and_source_account"
      } else if (dbClient && sourceMatches.length > 1) {
        matchStatus = "review"
        matchedBy = "email_db_multiple_source_rows"
        notes.push("Multiple fresh source clients share this email in the same source account.")
      } else if (dbClient) {
        matchStatus = "review"
        matchedBy = "email_db_only"
        notes.push("Email matches CURRENT prod client but not the fresh source account index.")
      } else if (sourceMatches.length > 0) {
        matchStatus = "source_only"
        matchedBy = "source_email_only"
        notes.push("Email appears in fresh source but not current prod DB; likely created by the final import.")
      }
      if (!stripeEmail) notes.push("Stripe customer export row has no email.")
      if (copiedMethods.size === 0) notes.push("Customer was not present in the payment-method copy export.")
      if (existingMapping && dbClient && existingMapping.clientId !== dbClient.id) {
        matchStatus = "conflict"
        notes.push("Existing DB Stripe mapping points to a different client than the email match.")
      }

      rows.push({
        sourceAccount: config.sourceAccount,
        accountLabel: config.accountLabel,
        currency: config.currency,
        connectedAccountId: config.connectedAccountId,
        stripeCustomerId,
        stripeEmail: getField(customer, "Email"),
        stripeName: getField(customer, "Name"),
        stripeDescription: getField(customer, "Description"),
        stripeCreatedUtc: getField(customer, "Created (UTC)"),
        cardId: getField(customer, "Card ID"),
        cardBrand: getField(customer, "Card Brand"),
        cardLast4: getField(customer, "Card Last4"),
        cardExpMonth: getField(customer, "Card Exp Month"),
        cardExpYear: getField(customer, "Card Exp Year"),
        cardFingerprint: getField(customer, "Card Fingerprint"),
        delinquent: getField(customer, "Delinquent"),
        plan: getField(customer, "Plan"),
        status: getField(customer, "Status"),
        cancelAtPeriodEnd: getField(customer, "Cancel At Period End"),
        totalSpend: getField(customer, "Total Spend"),
        paymentCount: getField(customer, "Payment Count"),
        inCopyExport: copiedMethods.size > 0 ? "yes" : "no",
        copiedPaymentMethodCount: String(copiedMethods.size),
        dbClientId: dbClient?.id || "",
        dbClientEmail: dbClient?.email || "",
        dbClientName: dbClient ? fullName(dbClient.firstName, dbClient.lastName) : "",
        sourceLegitfitIds: sourceMatches.map((client) => client._id).filter(Boolean).join("|"),
        sourceNames: sourceMatches.map((client) => fullName(client.firstName, client.lastName)).join("|"),
        sourceMatchCount: String(sourceMatches.length),
        matchStatus,
        matchedBy,
        existingDbMappingStatus: existingMapping ? "already_mapped" : "not_mapped",
        notes: notes.join(" "),
      })
    }
  }

  const duplicateMatchedTargets = new Map<string, MatchRow[]>()
  for (const row of rows) {
    if (!row.dbClientId || row.matchStatus !== "matched") continue
    const key = `${row.connectedAccountId}:${row.dbClientId}`
    duplicateMatchedTargets.set(key, [...(duplicateMatchedTargets.get(key) || []), row])
  }
  for (const duplicateRows of duplicateMatchedTargets.values()) {
    if (duplicateRows.length <= 1) continue
    for (const row of duplicateRows) {
      row.matchStatus = "review"
      row.notes = `${row.notes ? `${row.notes} ` : ""}Multiple Stripe customers match this client/account.`
    }
  }

  const copyCustomersMissingFromCustomerExport = configs.flatMap((config) => {
    const copied = copyCustomersByAccount.get(config.sourceAccount) || new Map<string, Set<string>>()
    const exportedIds = new Set(rows.filter((row) => row.sourceAccount === config.sourceAccount).map((row) => row.stripeCustomerId))
    return [...copied.keys()]
      .filter((customerId) => !exportedIds.has(customerId))
      .map((customerId) => ({
        sourceAccount: config.sourceAccount,
        accountLabel: config.accountLabel,
        connectedAccountId: config.connectedAccountId || "",
        stripeCustomerId: customerId,
        copiedPaymentMethodCount: String(copied.get(customerId)?.size || 0),
        notes: "Customer appears in copy export but not in customer export.",
      }))
  })

  mkdirSync(reportRoot, { recursive: true })

  const headers = [
    "sourceAccount",
    "accountLabel",
    "currency",
    "connectedAccountId",
    "stripeCustomerId",
    "stripeEmail",
    "stripeName",
    "stripeDescription",
    "stripeCreatedUtc",
    "cardId",
    "cardBrand",
    "cardLast4",
    "cardExpMonth",
    "cardExpYear",
    "cardFingerprint",
    "delinquent",
    "plan",
    "status",
    "cancelAtPeriodEnd",
    "totalSpend",
    "paymentCount",
    "inCopyExport",
    "copiedPaymentMethodCount",
    "dbClientId",
    "dbClientEmail",
    "dbClientName",
    "sourceLegitfitIds",
    "sourceNames",
    "sourceMatchCount",
    "matchStatus",
    "matchedBy",
    "existingDbMappingStatus",
    "notes",
  ]
  writeCsv(path.join(reportRoot, "stripe-customer-export-match-report.csv"), rows, headers)
  writeCsv(
    path.join(reportRoot, "copy-customers-missing-from-customer-export.csv"),
    copyCustomersMissingFromCustomerExport,
    ["sourceAccount", "accountLabel", "connectedAccountId", "stripeCustomerId", "copiedPaymentMethodCount", "notes"],
  )

  const activeLike = rows.filter((row) => ["active", "trialing", "past_due"].includes(row.status.toLowerCase()))
  const summary = {
    generatedAt: new Date().toISOString(),
    target,
    reportRoot,
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      multiStripeAccountsAllowed: studio.multiStripeAccountsAllowed,
      multiStripeAccountsEnabled: studio.multiStripeAccountsEnabled,
      dbClientCount: clients.length,
      existingClientStripeCustomerMappings: studio.clientStripeCustomers.length,
    },
    sourceFiles,
    totals: {
      customerExportRows: rows.length,
      inPaymentMethodCopyExport: rows.filter((row) => row.inCopyExport === "yes").length,
      notInPaymentMethodCopyExport: rows.filter((row) => row.inCopyExport === "no").length,
      copyCustomersMissingFromCustomerExport: copyCustomersMissingFromCustomerExport.length,
      activeLikeRowsFromCustomerExport: activeLike.length,
      rowsWithCardIdInCustomerExport: rows.filter((row) => row.cardId).length,
      rowsWithCopiedPaymentMethods: rows.filter((row) => Number(row.copiedPaymentMethodCount) > 0).length,
    },
    byAccount: Object.fromEntries(
      configs.map((config) => {
        const accountRows = rows.filter((row) => row.sourceAccount === config.sourceAccount)
        return [
          config.accountLabel,
          {
            customerExportRows: accountRows.length,
            matchStatus: countBy(accountRows, (row) => row.matchStatus),
            matchedBy: countBy(accountRows, (row) => row.matchedBy),
            inCopyExport: countBy(accountRows, (row) => row.inCopyExport),
            rowsWithCardIdInCustomerExport: accountRows.filter((row) => row.cardId).length,
            rowsWithCopiedPaymentMethods: accountRows.filter((row) => Number(row.copiedPaymentMethodCount) > 0)
              .length,
          },
        ]
      }),
    ),
    matchStatus: countBy(rows, (row) => row.matchStatus),
    matchedBy: countBy(rows, (row) => row.matchedBy),
    notes: [
      "No database writes were performed.",
      "Customer exports contain email/name and can be used for customer-to-client matching.",
      "Plan/status/cancel-at-period-end are blank in these customer exports, so active subscription mapping still requires a Subscriptions export or live Stripe API read.",
      "Card ID is mostly blank in the customer export, but the payment-method copy exports provide copied payment method coverage by customer ID.",
    ],
  }

  writeFileSync(path.join(reportRoot, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`)

  const md = [
    "# Reformed Stripe Customer Export Match Report",
    "",
    `Generated: ${summary.generatedAt}`,
    `Target: ${target}`,
    "",
    "## Summary",
    "",
    `- Customer export rows: ${summary.totals.customerExportRows}`,
    `- Rows also present in payment-method copy export: ${summary.totals.inPaymentMethodCopyExport}`,
    `- Rows not present in payment-method copy export: ${summary.totals.notInPaymentMethodCopyExport}`,
    `- Copy customers missing from customer export: ${summary.totals.copyCustomersMissingFromCustomerExport}`,
    `- Rows with copied payment methods: ${summary.totals.rowsWithCopiedPaymentMethods}`,
    `- Active-like rows from customer export status: ${summary.totals.activeLikeRowsFromCustomerExport}`,
    "",
    "## Match Status",
    "",
    ...Object.entries(summary.matchStatus).map(([status, count]) => `- ${status}: ${count}`),
    "",
    "## By Account",
    "",
    ...Object.entries(summary.byAccount).map(
      ([account, value]) => `- ${account}: ${value.customerExportRows} rows; ${JSON.stringify(value.matchStatus)}`,
    ),
    "",
    "## Reports",
    "",
    `- ${path.join(reportRoot, "summary.json")}`,
    `- ${path.join(reportRoot, "stripe-customer-export-match-report.csv")}`,
    `- ${path.join(reportRoot, "copy-customers-missing-from-customer-export.csv")}`,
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
