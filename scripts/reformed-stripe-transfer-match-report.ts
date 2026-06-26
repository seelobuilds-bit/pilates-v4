import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { loadLocalEnv } from "./lib/load-local-env"

type PrismaClientType = import("@prisma/client").PrismaClient
type StripeType = import("stripe").default

type SourceAccount = "ie" | "ni"

type DashboardClient = {
  _id?: string
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  phoneNumber?: string | null
}

type SourceClient = DashboardClient & {
  sourceAccount: SourceAccount
  sourceFile: string
}

type DbClient = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string | null
  isActive: boolean
}

type AccountContext = {
  id: string
  label: string
  stripeAccountId: string
  currency: string
  locationName: string
  sourceAccount: SourceAccount | "unknown"
}

type MatchRow = {
  accountLabel: string
  accountCurrency: string
  accountLocation: string
  sourceAccount: string
  stripeConnectedAccountId: string
  stripeCustomerId: string
  stripeCustomerEmail: string
  stripeCustomerName: string
  stripeCustomerPhone: string
  metadataKeys: string
  candidateLegitfitIds: string
  matchedBy: string
  matchStatus: string
  dbClientId: string
  dbClientEmail: string
  dbClientName: string
  sourceLegitfitId: string
  sourceEmail: string
  sourceName: string
  existingMappedClientId: string
  existingMappingStatus: string
  subscriptionCount: string
  activeSubscriptionCount: string
  notes: string
}

type SubscriptionRow = {
  accountLabel: string
  stripeConnectedAccountId: string
  stripeSubscriptionId: string
  stripeCustomerId: string
  status: string
  currentPeriodEnd: string
  cancelAtPeriodEnd: string
  matchedCustomerStatus: string
  dbClientId: string
  dbClientEmail: string
  priceIds: string
  productIds: string
  metadataKeys: string
}

const TARGET_STUDIO_SUBDOMAIN = "reformed"
const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "past_due"])

function argValue(name: string) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function hasFlag(name: string) {
  return process.argv.includes(name)
}

function normaliseEmail(value: string | null | undefined) {
  return value?.trim().toLowerCase() || ""
}

function normalisePhone(value: string | null | undefined) {
  return value?.replace(/[^\d+]/g, "") || ""
}

function fullName(firstName?: string | null, lastName?: string | null) {
  return [firstName, lastName].map((part) => part?.trim()).filter(Boolean).join(" ")
}

function csvEscape(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value)
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

function writeCsv<T extends Record<string, unknown>>(filePath: string, rows: T[], headers: string[]) {
  const lines = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")),
  ]
  writeFileSync(filePath, `${lines.join("\n")}\n`)
}

function latestDashboardClientIndex(account: SourceAccount) {
  const root = path.join(process.cwd(), "imports", "reformed", "raw-dashboard")
  if (!existsSync(root)) throw new Error(`Missing dashboard capture root: ${root}`)

  const candidates: Array<{ filePath: string; clientCount: number; mtimeMs: number }> = []

  for (const timestampDir of readdirSync(root, { withFileTypes: true })) {
    if (!timestampDir.isDirectory()) continue
    const filePath = path.join(root, timestampDir.name, account, "full-capture", "clients-index.json")
    if (!existsSync(filePath)) continue
    const parsed = JSON.parse(readFileSync(filePath, "utf8"))
    candidates.push({
      filePath,
      clientCount: Number(parsed.clientCount || parsed.clients?.length || 0),
      mtimeMs: timestampDir.name ? Date.parse(timestampDir.name) || 0 : 0,
    })
  }

  candidates.sort((a, b) => b.clientCount - a.clientCount || b.mtimeMs - a.mtimeMs)
  const selected = candidates[0]
  if (!selected) throw new Error(`No dashboard clients-index.json found for ${account}`)
  return selected.filePath
}

function readSourceClients(account: SourceAccount, filePath: string): SourceClient[] {
  const parsed = JSON.parse(readFileSync(filePath, "utf8"))
  const clients = Array.isArray(parsed.clients) ? parsed.clients : []
  return clients.map((client: DashboardClient) => ({
    ...client,
    sourceAccount: account,
    sourceFile: filePath,
  }))
}

function sourceAccountForStripeAccount(account: {
  label?: string | null
  currency?: string | null
  location?: { name?: string | null } | null
}): SourceAccount | "unknown" {
  const haystack = `${account.label || ""} ${account.currency || ""} ${account.location?.name || ""}`.toLowerCase()
  if (haystack.includes("enniskillen") || haystack.includes("gbp")) return "ni"
  if (haystack.includes("donegal") || haystack.includes("eur")) return "ie"
  return "unknown"
}

function candidateLegitfitIds(customer: any, subscriptions: any[]) {
  const candidates = new Set<string>()
  const objectIdPattern = /\b[a-f0-9]{24}\b/gi

  const inspect = (value: unknown) => {
    if (value === null || value === undefined) return
    const text = typeof value === "string" ? value : JSON.stringify(value)
    for (const match of text.matchAll(objectIdPattern)) candidates.add(match[0])
  }

  inspect(customer.description)
  inspect(customer.metadata)

  for (const [key, value] of Object.entries(customer.metadata || {})) {
    if (/legit|client|customer|external|lf/i.test(key)) inspect(value)
  }

  for (const subscription of subscriptions) {
    inspect(subscription.metadata)
    for (const [key, value] of Object.entries(subscription.metadata || {})) {
      if (/legit|client|customer|external|lf/i.test(key)) inspect(value)
    }
  }

  return [...candidates]
}

async function listAllStripeCustomers(stripe: StripeType, stripeAccount: string) {
  const customers: any[] = []
  let startingAfter: string | undefined

  do {
    const page = await stripe.customers.list(
      { limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) },
      { stripeAccount },
    )
    customers.push(...page.data)
    startingAfter = page.has_more ? page.data.at(-1)?.id : undefined
  } while (startingAfter)

  return customers
}

async function listAllStripeSubscriptions(stripe: StripeType, stripeAccount: string) {
  const subscriptions: any[] = []
  let startingAfter: string | undefined

  do {
    const page = await stripe.subscriptions.list(
      { limit: 100, status: "all", ...(startingAfter ? { starting_after: startingAfter } : {}) },
      { stripeAccount },
    )
    subscriptions.push(...page.data)
    startingAfter = page.has_more ? page.data.at(-1)?.id : undefined
  } while (startingAfter)

  return subscriptions
}

function summariseRows(rows: MatchRow[], subscriptionRows: SubscriptionRow[]) {
  const byStatus = new Map<string, number>()
  const byMatchedBy = new Map<string, number>()
  const accountSummaries = new Map<string, Record<string, number>>()
  const duplicateTargets = new Map<string, number>()

  for (const row of rows) {
    byStatus.set(row.matchStatus, (byStatus.get(row.matchStatus) || 0) + 1)
    byMatchedBy.set(row.matchedBy || "none", (byMatchedBy.get(row.matchedBy || "none") || 0) + 1)
    const account = accountSummaries.get(row.accountLabel) || {}
    account.total = (account.total || 0) + 1
    account[row.matchStatus] = (account[row.matchStatus] || 0) + 1
    accountSummaries.set(row.accountLabel, account)

    if (row.dbClientId && row.matchStatus === "matched") {
      const key = `${row.stripeConnectedAccountId}:${row.dbClientId}`
      duplicateTargets.set(key, (duplicateTargets.get(key) || 0) + 1)
    }
  }

  return {
    stripeCustomers: rows.length,
    stripeSubscriptions: subscriptionRows.length,
    activeLikeSubscriptions: subscriptionRows.filter((row) => ACTIVE_SUBSCRIPTION_STATUSES.has(row.status)).length,
    matchStatus: Object.fromEntries([...byStatus.entries()].sort()),
    matchedBy: Object.fromEntries([...byMatchedBy.entries()].sort()),
    accounts: Object.fromEntries([...accountSummaries.entries()].sort()),
    duplicateStripeCustomersForSameDbClientAndAccount: [...duplicateTargets.values()].filter((count) => count > 1).length,
    activeLikeSubscriptionsWithoutMatchedClient: subscriptionRows.filter(
      (row) => ACTIVE_SUBSCRIPTION_STATUSES.has(row.status) && row.matchedCustomerStatus !== "matched",
    ).length,
  }
}

async function main() {
  loadLocalEnv()

  const target = argValue("--target") || "prod"
  if (target !== "prod") throw new Error("Only --target prod is supported by this Reformed transfer report.")

  const prodUrl = process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL
  if (!prodUrl) throw new Error("Missing SUPABASE_PROD_DIRECT_URL or SUPABASE_PROD_DATABASE_URL.")
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("Missing STRIPE_SECRET_KEY.")

  process.env.DATABASE_URL = prodUrl
  process.env.DIRECT_URL = prodUrl

  const { PrismaClient } = await import("@prisma/client")
  const Stripe = (await import("stripe")).default

  const prisma: PrismaClientType = new PrismaClient()
  const stripe: StripeType = new Stripe(process.env.STRIPE_SECRET_KEY)

  const reportRoot =
    argValue("--out-dir") ||
    path.join(
      process.cwd(),
      "imports",
      "reformed",
      "reports",
      `stripe-transfer-${new Date().toISOString().replace(/[:.]/g, "-")}`,
    )
  mkdirSync(reportRoot, { recursive: true })

  const ieSourceFile = argValue("--ie-source") || latestDashboardClientIndex("ie")
  const niSourceFile = argValue("--ni-source") || latestDashboardClientIndex("ni")
  const sourceClients = [
    ...readSourceClients("ie", ieSourceFile),
    ...readSourceClients("ni", niSourceFile),
  ]

  const sourceById = new Map<string, SourceClient>()
  const sourceByAccountAndEmail = new Map<string, SourceClient[]>()

  for (const client of sourceClients) {
    if (client._id) sourceById.set(client._id, client)
    const email = normaliseEmail(client.email)
    if (!email) continue
    const key = `${client.sourceAccount}:${email}`
    sourceByAccountAndEmail.set(key, [...(sourceByAccountAndEmail.get(key) || []), client])
  }

  const studio = await prisma.studio.findUnique({
    where: { subdomain: TARGET_STUDIO_SUBDOMAIN },
    select: {
      id: true,
      name: true,
      subdomain: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
      stripeAccounts: {
        where: { status: "ACTIVE", disabledAt: null },
        select: {
          id: true,
          label: true,
          stripeAccountId: true,
          currency: true,
          location: { select: { name: true } },
        },
        orderBy: [{ isDefault: "desc" }, { label: "asc" }],
      },
      clientStripeCustomers: {
        select: {
          clientId: true,
          stripeConnectedAccountId: true,
          stripeCustomerId: true,
        },
      },
    },
  })

  if (!studio) throw new Error(`Studio not found by subdomain: ${TARGET_STUDIO_SUBDOMAIN}`)
  if (!studio.multiStripeAccountsEnabled) {
    throw new Error("Reformed does not have multiStripeAccountsEnabled in the target database.")
  }

  const clients: DbClient[] = await prisma.client.findMany({
    where: { studioId: studio.id },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      isActive: true,
    },
  })

  const dbClientByEmail = new Map<string, DbClient>()
  for (const client of clients) dbClientByEmail.set(normaliseEmail(client.email), client)

  const existingByStripeCustomer = new Map<string, string>()
  const existingByClientAndAccount = new Map<string, string>()
  for (const mapping of studio.clientStripeCustomers) {
    existingByStripeCustomer.set(
      `${mapping.stripeConnectedAccountId}:${mapping.stripeCustomerId}`,
      mapping.clientId,
    )
    existingByClientAndAccount.set(
      `${mapping.stripeConnectedAccountId}:${mapping.clientId}`,
      mapping.stripeCustomerId,
    )
  }

  const accountContexts: AccountContext[] = studio.stripeAccounts.map((account) => ({
    id: account.id,
    label: account.label,
    stripeAccountId: account.stripeAccountId,
    currency: account.currency,
    locationName: account.location?.name || "",
    sourceAccount: sourceAccountForStripeAccount(account),
  }))

  const rows: MatchRow[] = []
  const subscriptionRows: SubscriptionRow[] = []

  for (const account of accountContexts) {
    const [customers, subscriptions] = await Promise.all([
      listAllStripeCustomers(stripe, account.stripeAccountId),
      listAllStripeSubscriptions(stripe, account.stripeAccountId),
    ])

    const subscriptionsByCustomer = new Map<string, any[]>()
    for (const subscription of subscriptions) {
      const customerId =
        typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || ""
      if (!customerId) continue
      subscriptionsByCustomer.set(customerId, [...(subscriptionsByCustomer.get(customerId) || []), subscription])
    }

    const rowByStripeCustomer = new Map<string, MatchRow>()

    for (const customer of customers) {
      const customerSubscriptions = subscriptionsByCustomer.get(customer.id) || []
      const candidates = candidateLegitfitIds(customer, customerSubscriptions)
      const sourceMatches = candidates.map((id) => sourceById.get(id)).filter(Boolean) as SourceClient[]
      const expectedSourceMatches = sourceMatches.filter((source) => source.sourceAccount === account.sourceAccount)
      const sourceMatch = expectedSourceMatches[0] || sourceMatches[0]
      const customerEmail = normaliseEmail(customer.email)
      const sourceEmailMatches =
        account.sourceAccount === "unknown" || !customerEmail
          ? []
          : sourceByAccountAndEmail.get(`${account.sourceAccount}:${customerEmail}`) || []
      const sourceByEmail = sourceEmailMatches.length === 1 ? sourceEmailMatches[0] : undefined

      const idMatchedClient = sourceMatch?.email ? dbClientByEmail.get(normaliseEmail(sourceMatch.email)) : undefined
      const emailMatchedClient = customerEmail ? dbClientByEmail.get(customerEmail) : undefined
      const phoneMatchedClients = normalisePhone(customer.phone)
        ? clients.filter((client) => normalisePhone(client.phone) === normalisePhone(customer.phone))
        : []
      const phoneMatchedClient = phoneMatchedClients.length === 1 ? phoneMatchedClients[0] : undefined

      let matchedBy = ""
      let matchStatus = "unmatched"
      let matchedClient: DbClient | undefined
      let matchedSource: SourceClient | undefined = sourceMatch || sourceByEmail
      const notes: string[] = []

      if (sourceMatch && idMatchedClient) {
        matchedBy = "legitfit_id"
        matchedClient = idMatchedClient
        matchedSource = sourceMatch
        matchStatus = "matched"
      } else if (emailMatchedClient) {
        matchedBy = sourceByEmail ? "email_with_source_account" : "email"
        matchedClient = emailMatchedClient
        matchedSource = sourceByEmail || matchedSource
        matchStatus = "matched"
      } else if (phoneMatchedClient) {
        matchedBy = "phone_review_required"
        matchedClient = phoneMatchedClient
        matchStatus = "review"
        notes.push("Unique phone match only; review before applying.")
      }

      if (sourceMatches.length > 1) notes.push(`Multiple LegitFit ID candidates matched: ${sourceMatches.length}.`)
      if (sourceMatch && sourceMatch.sourceAccount !== account.sourceAccount) {
        notes.push(`LegitFit ID source account ${sourceMatch.sourceAccount} differs from Stripe account ${account.sourceAccount}.`)
      }
      if (sourceEmailMatches.length > 1) {
        notes.push(`Multiple source clients share this email in ${account.sourceAccount}.`)
        if (matchStatus === "matched") matchStatus = "review"
      }
      if (phoneMatchedClients.length > 1) notes.push("Multiple DB clients share this phone.")
      if (sourceMatch && !idMatchedClient) notes.push("LegitFit ID found but its source email did not match a DB client.")
      if (sourceMatch && emailMatchedClient && idMatchedClient && emailMatchedClient.id !== idMatchedClient.id) {
        notes.push("Stripe email and LegitFit ID resolve to different DB clients.")
        matchStatus = "conflict"
      }

      const existingMappedClientId =
        existingByStripeCustomer.get(`${account.stripeAccountId}:${customer.id}`) || ""
      const existingAccountCustomer = matchedClient
        ? existingByClientAndAccount.get(`${account.stripeAccountId}:${matchedClient.id}`) || ""
        : ""
      let existingMappingStatus = existingMappedClientId ? "already_mapped" : ""
      if (existingMappedClientId && matchedClient && existingMappedClientId !== matchedClient.id) {
        existingMappingStatus = "existing_mapping_conflict"
        matchStatus = "conflict"
      } else if (!existingMappedClientId && existingAccountCustomer && existingAccountCustomer !== customer.id) {
        existingMappingStatus = "same_client_account_has_other_customer"
        matchStatus = "review"
      }

      const row: MatchRow = {
        accountLabel: account.label,
        accountCurrency: account.currency,
        accountLocation: account.locationName,
        sourceAccount: account.sourceAccount,
        stripeConnectedAccountId: account.stripeAccountId,
        stripeCustomerId: customer.id,
        stripeCustomerEmail: customer.email || "",
        stripeCustomerName: customer.name || "",
        stripeCustomerPhone: customer.phone || "",
        metadataKeys: Object.keys(customer.metadata || {}).join("|"),
        candidateLegitfitIds: candidates.join("|"),
        matchedBy,
        matchStatus,
        dbClientId: matchedClient?.id || "",
        dbClientEmail: matchedClient?.email || "",
        dbClientName: matchedClient ? fullName(matchedClient.firstName, matchedClient.lastName) : "",
        sourceLegitfitId: matchedSource?._id || "",
        sourceEmail: matchedSource?.email || "",
        sourceName: matchedSource ? fullName(matchedSource.firstName, matchedSource.lastName) : "",
        existingMappedClientId,
        existingMappingStatus,
        subscriptionCount: String(customerSubscriptions.length),
        activeSubscriptionCount: String(
          customerSubscriptions.filter((subscription) => ACTIVE_SUBSCRIPTION_STATUSES.has(subscription.status)).length,
        ),
        notes: notes.join(" "),
      }

      rows.push(row)
      rowByStripeCustomer.set(customer.id, row)
    }

    for (const subscription of subscriptions) {
      const customerId =
        typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || ""
      const customerRow = rowByStripeCustomer.get(customerId)
      subscriptionRows.push({
        accountLabel: account.label,
        stripeConnectedAccountId: account.stripeAccountId,
        stripeSubscriptionId: subscription.id,
        stripeCustomerId: customerId,
        status: subscription.status || "",
        currentPeriodEnd: subscription.current_period_end
          ? new Date(subscription.current_period_end * 1000).toISOString()
          : "",
        cancelAtPeriodEnd: String(Boolean(subscription.cancel_at_period_end)),
        matchedCustomerStatus: customerRow?.matchStatus || "customer_not_listed",
        dbClientId: customerRow?.dbClientId || "",
        dbClientEmail: customerRow?.dbClientEmail || "",
        priceIds: (subscription.items?.data || []).map((item: any) => item.price?.id).filter(Boolean).join("|"),
        productIds: (subscription.items?.data || [])
          .map((item: any) => item.price?.product)
          .filter(Boolean)
          .join("|"),
        metadataKeys: Object.keys(subscription.metadata || {}).join("|"),
      })
    }
  }

  const duplicateMatchedTargets = new Map<string, MatchRow[]>()
  for (const row of rows) {
    if (row.matchStatus !== "matched" || !row.dbClientId) continue
    const key = `${row.stripeConnectedAccountId}:${row.dbClientId}`
    duplicateMatchedTargets.set(key, [...(duplicateMatchedTargets.get(key) || []), row])
  }
  for (const group of duplicateMatchedTargets.values()) {
    if (group.length <= 1) continue
    for (const row of group) {
      row.matchStatus = "review"
      row.notes = `${row.notes ? `${row.notes} ` : ""}Multiple Stripe customers match this same client in this connected account.`
    }
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    target,
    studio: {
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      multiStripeAccountsEnabled: studio.multiStripeAccountsEnabled,
      locationScopedCreditsEnabled: studio.locationScopedCreditsEnabled,
    },
    sourceFiles: {
      ie: ieSourceFile,
      ni: niSourceFile,
    },
    sourceClientCounts: {
      ie: sourceClients.filter((client) => client.sourceAccount === "ie").length,
      ni: sourceClients.filter((client) => client.sourceAccount === "ni").length,
    },
    dbClientCount: clients.length,
    connectedAccounts: accountContexts.map((account) => ({
      label: account.label,
      stripeAccountId: account.stripeAccountId,
      currency: account.currency,
      locationName: account.locationName,
      sourceAccount: account.sourceAccount,
    })),
    existingClientStripeCustomerMappings: studio.clientStripeCustomers.length,
    ...summariseRows(rows, subscriptionRows),
  }

  const customerHeaders = [
    "accountLabel",
    "accountCurrency",
    "accountLocation",
    "sourceAccount",
    "stripeConnectedAccountId",
    "stripeCustomerId",
    "stripeCustomerEmail",
    "stripeCustomerName",
    "stripeCustomerPhone",
    "metadataKeys",
    "candidateLegitfitIds",
    "matchedBy",
    "matchStatus",
    "dbClientId",
    "dbClientEmail",
    "dbClientName",
    "sourceLegitfitId",
    "sourceEmail",
    "sourceName",
    "existingMappedClientId",
    "existingMappingStatus",
    "subscriptionCount",
    "activeSubscriptionCount",
    "notes",
  ]
  const subscriptionHeaders = [
    "accountLabel",
    "stripeConnectedAccountId",
    "stripeSubscriptionId",
    "stripeCustomerId",
    "status",
    "currentPeriodEnd",
    "cancelAtPeriodEnd",
    "matchedCustomerStatus",
    "dbClientId",
    "dbClientEmail",
    "priceIds",
    "productIds",
    "metadataKeys",
  ]

  writeFileSync(path.join(reportRoot, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`)
  writeCsv(path.join(reportRoot, "stripe-customer-match-report.csv"), rows, customerHeaders)
  writeCsv(path.join(reportRoot, "stripe-subscription-match-report.csv"), subscriptionRows, subscriptionHeaders)

  const md = [
    "# Reformed Stripe Transfer Match Report",
    "",
    `Generated: ${summary.generatedAt}`,
    `Target: ${target}`,
    `Studio: ${studio.name} (${studio.subdomain})`,
    "",
    "## Summary",
    "",
    `- Stripe customers checked: ${summary.stripeCustomers}`,
    `- Stripe subscriptions checked: ${summary.stripeSubscriptions}`,
    `- Active/trialing/past_due subscriptions: ${summary.activeLikeSubscriptions}`,
    `- DB clients in studio: ${summary.dbClientCount}`,
    `- Existing ClientStripeCustomer mappings: ${summary.existingClientStripeCustomerMappings}`,
    `- Active-like subscriptions without matched client: ${summary.activeLikeSubscriptionsWithoutMatchedClient}`,
    "",
    "## Match Status",
    "",
    ...Object.entries(summary.matchStatus).map(([status, count]) => `- ${status}: ${count}`),
    "",
    "## Matched By",
    "",
    ...Object.entries(summary.matchedBy).map(([method, count]) => `- ${method}: ${count}`),
    "",
    "## Reports",
    "",
    `- ${path.join(reportRoot, "summary.json")}`,
    `- ${path.join(reportRoot, "stripe-customer-match-report.csv")}`,
    `- ${path.join(reportRoot, "stripe-subscription-match-report.csv")}`,
    "",
    "No database writes were performed.",
    "",
  ].join("\n")
  writeFileSync(path.join(reportRoot, "README.md"), md)

  if (hasFlag("--json")) {
    console.log(JSON.stringify({ reportRoot, summary }, null, 2))
  } else {
    console.log(`Report written to ${reportRoot}`)
    console.log(JSON.stringify(summary, null, 2))
  }

  await prisma.$disconnect()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
