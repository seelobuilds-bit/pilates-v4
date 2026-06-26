import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import {
  BookingStatus,
  ClientCreditGrantKind,
  ClientCreditGrantStatus,
  PaymentStatus,
  Prisma,
  PrismaClient,
  Role,
} from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"

type SourceAccount = "ie" | "ni"
type LocationCode = "IE" | "NI"
type CsvRecord = { __rowNumber: number; __sourceFile: string; [key: string]: string | number }
type SourceCsvRow = CsvRecord & { account: SourceAccount; location: LocationCode; currency: string; type: string; file: string }

type SourceClient = {
  key: string
  email: string
  firstName: string
  lastName: string
  phone: string
  sourceAccounts: Set<SourceAccount>
  sourceLocations: Set<LocationCode>
  legitfitIds: Set<string>
  sources: Set<string>
}

type TimetableEvent = {
  _id?: string
  title?: string
  start?: string
  end?: string
  size?: number
  status?: string
  staff?: Array<{ firstName?: string; lastName?: string; _id?: string }>
  owner?: { firstName?: string; lastName?: string; _id?: string }
  bookings?: Array<{
    _id?: string
    status?: string
    attendance?: boolean
    client?: { email?: string; firstName?: string; lastName?: string; _id?: string }
  }>
}

type MembershipGrantSource = {
  account: SourceAccount
  location: LocationCode
  clientId: string
  clientEmail: string
  clientName: string
  membershipId: string
  membershipName: string
  status: string
  sessionLimit: number
  remainingSessions: number
  billingInterval: string
  renewalDate: string
  sessionsRefresh: string
  startDate: string
  endDate: string
  priceMajor: number
  currency: string
  sourceFile: string
}

const TARGET_STUDIO_SUBDOMAIN = "reformed"
const APPLY = process.argv.includes("--apply")
const TARGET_PROD = process.argv.includes("--target-prod") || process.argv.includes("--target")
const REPLACE_EXISTING = process.argv.includes("--replace-existing")

const repoRoot = process.cwd()
const importRoot = path.join(repoRoot, "imports", "reformed")
const incomingRoot = path.join(importRoot, "incoming", "final-2026-06-24")
const dashboardRoot = path.join(importRoot, "raw-dashboard")
const reportRoot = path.join(importRoot, "reports", "final-2026-06-24")
const dryRunRoot = path.join(reportRoot, "prod-import-dry-run")
const stripeMappingFile = path.join(
  reportRoot,
  "stripe-customer-export-match",
  "final-proposed-mapping-and-purchaser-coverage",
  "final-proposed-client-stripe-customer-mappings.csv",
)
const manualPaginationRepairFile = path.join(incomingRoot, "manual", "pagination-repair-clients.csv")
const backupRoot = path.join(importRoot, "backups")

const locationDefinitions: Record<LocationCode, {
  name: string
  address: string
  city: string
  state: string
  zipCode: string
  timezone: string
}> = {
  NI: {
    name: "Enniskillen",
    address: "1 The Diamond",
    city: "Enniskillen",
    state: "Co. Fermanagh",
    zipCode: "BT74 7EQ",
    timezone: "Europe/London",
  },
  IE: {
    name: "Donegal Town",
    address: "Unit 1, Carran House, Sene Lane, Main Street",
    city: "Donegal",
    state: "Co. Donegal",
    zipCode: "F94 RY6R",
    timezone: "Europe/Dublin",
  },
}

const csvSources = [
  { account: "ie" as const, location: "IE" as const, currency: "eur", type: "memberships", file: "ie/All Memberships--2026-06-24.csv" },
  { account: "ie" as const, location: "IE" as const, currency: "eur", type: "packages", file: "ie/All Packages--2026-06-24.csv" },
  { account: "ie" as const, location: "IE" as const, currency: "eur", type: "payments", file: "ie/All Payments--2024-01-01--2026-06-24.csv" },
  { account: "ie" as const, location: "IE" as const, currency: "eur", type: "bookings", file: "ie/Bookings--2026-01-01--2026-12-31.csv" },
  { account: "ni" as const, location: "NI" as const, currency: "gbp", type: "memberships", file: "ni/All Memberships--2026-06-24.csv" },
  { account: "ni" as const, location: "NI" as const, currency: "gbp", type: "packages", file: "ni/All Packages--2026-06-24.csv" },
  { account: "ni" as const, location: "NI" as const, currency: "gbp", type: "payments", file: "ni/All Payments--2024-01-01--2026-06-24.csv" },
  { account: "ni" as const, location: "NI" as const, currency: "gbp", type: "bookings", file: "ni/Bookings--2024-01-01--2024-12-31.csv" },
  { account: "ni" as const, location: "NI" as const, currency: "gbp", type: "bookings", file: "ni/Bookings--2025-01-01--2025-12-31.csv" },
  { account: "ni" as const, location: "NI" as const, currency: "gbp", type: "bookings", file: "ni/Bookings--2026-01-01--2026-12-31.csv" },
]

const dashboardSources = {
  ni: {
    location: "NI" as const,
    clientsIndex: "2026-06-24T14-17-24-999Z/ni/full-capture/clients-index.json",
    profiles: "2026-06-24T14-17-24-999Z/ni/full-capture/client-profiles.jsonl",
    timetable: "2026-06-24T18-14-14-827Z/ni/timetable-capture/timetable-windows.jsonl",
  },
  ie: {
    location: "IE" as const,
    clientsIndex: "2026-06-24T18-36-38-269Z/ie/full-capture/clients-index.json",
    profiles: "2026-06-24T18-36-38-269Z/ie/full-capture/client-profiles.jsonl",
    timetable: "2026-06-24T19-45-41-524Z/ie/timetable-capture/timetable-windows.jsonl",
  },
}

function requireTarget() {
  if (!TARGET_PROD) throw new Error("Run with --target-prod for this production dry-run.")
  if (APPLY && !REPLACE_EXISTING) throw new Error("Apply requires --replace-existing so the destructive refresh is explicit.")
}

function parseCsv(text: string): CsvRecord[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]
    if (char === "\"") {
      if (inQuotes && next === "\"") {
        field += "\""
        index += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }
    if (char === "," && !inQuotes) {
      row.push(field)
      field = ""
      continue
    }
    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") index += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ""
      continue
    }
    field += char
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  while (rows.length && rows[rows.length - 1].every((cell) => cell.trim() === "")) rows.pop()
  const headers = (rows.shift() || []).map((header) => header.replace(/^\uFEFF/, "").trim())
  return rows
    .filter((cells) => cells.some((cell) => cell.trim()))
    .map((cells, rowIndex) => ({
      __rowNumber: rowIndex + 2,
      __sourceFile: "",
      ...Object.fromEntries(headers.map((header, index) => [header, cells[index] || ""])),
    }))
}

function readCsv(file: string) {
  const filePath = path.join(incomingRoot, file)
  const rows = parseCsv(readFileSync(filePath, "utf8"))
  return rows.map((row) => ({ ...row, __sourceFile: file }))
}

function readReportCsv(filePath: string) {
  const rows = parseCsv(readFileSync(filePath, "utf8"))
  return rows.map((row) => ({ ...row, __sourceFile: filePath })) as CsvRecord[]
}

function readJson(file: string) {
  return JSON.parse(readFileSync(path.join(dashboardRoot, file), "utf8"))
}

function readJsonl(file: string) {
  const filePath = path.join(dashboardRoot, file)
  return readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}

function normalizeEmail(value: unknown) {
  return String(value || "").trim().toLowerCase()
}

function normalizeName(value: unknown) {
  return String(value || "").trim().replace(/\s+/g, " ")
}

function splitName(value: unknown) {
  const parts = normalizeName(value).split(" ").filter(Boolean)
  if (parts.length === 0) return { firstName: "Unknown", lastName: "Client" }
  if (parts.length === 1) return { firstName: parts[0], lastName: "Client" }
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts.at(-1) || "Client" }
}

function csvClientName(record: CsvRecord) {
  return normalizeName(record["Client Name"] || `${record["Client First Name"] || ""} ${record["Client Last Name"] || ""}`)
}

function parseMoney(value: unknown) {
  const text = String(value || "").trim()
  if (!text || text === "-") return 0
  const negative = /^\(.*\)$/.test(text) || text.startsWith("-")
  const numeric = Number.parseFloat(text.replace(/[^\d.]/g, ""))
  if (!Number.isFinite(numeric)) return 0
  return negative ? -numeric : numeric
}

function parseInteger(value: unknown) {
  const numeric = Number.parseInt(String(value || "0").replace(/[^\d-]/g, ""), 10)
  return Number.isFinite(numeric) ? numeric : 0
}

function parseDate(value: unknown) {
  const text = String(value || "").trim()
  if (!text || text === "-") return null
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function hash(value: unknown) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 16)
}

function idFor(prefix: string, value: string) {
  return `${prefix}_${createHash("sha256").update(value).digest("hex").slice(0, 22)}`
}

function toMinor(value: unknown) {
  return Math.round(parseMoney(value) * 100)
}

function normalizeSourceClassName(value: unknown) {
  const name = normalizeName(value).replace(/\s+beginners$/i, " Beginner").replace(/\s+intermediates$/i, " Intermediate")
  if (/men/i.test(name)) return "Men's Reformer"
  if (/athletic/i.test(name)) return "Athletic Reformer"
  if (/intermediate/i.test(name)) return "Reformer Intermediate"
  if (/beginner/i.test(name)) return "Reformer Beginner"
  if (/reformer/i.test(name)) return "Reformer"
  return name || "Imported Class"
}

function sessionKey(location: LocationCode, title: unknown, startTime: Date) {
  return `${location}:${normalizeSourceClassName(title).toLowerCase()}:${startTime.toISOString()}`
}

function bookingStatusFromCsv(row: CsvRecord, startTime: Date) {
  const status = String(row.Status || "")
  if (/cancel/i.test(status)) return BookingStatus.CANCELLED
  if (startTime.getTime() < Date.now()) return BookingStatus.COMPLETED
  return BookingStatus.CONFIRMED
}

function bookingStatusFromDashboard(status: unknown, attendance: unknown, startTime: Date) {
  if (/cancel/i.test(String(status || ""))) return BookingStatus.CANCELLED
  if (startTime.getTime() < Date.now() && attendance === true) return BookingStatus.COMPLETED
  return BookingStatus.CONFIRMED
}

function paymentStatus(row: CsvRecord) {
  const status = String(row.Status || "")
  if (/refund/i.test(status)) return PaymentStatus.REFUNDED
  if (/fail|declin/i.test(status)) return PaymentStatus.FAILED
  if (/paid|success/i.test(status)) return PaymentStatus.SUCCEEDED
  return PaymentStatus.PENDING
}

function entitlementStatus(value: unknown) {
  const status = String(value || "")
  if (/active/i.test(status)) return "active"
  if (/pending/i.test(status)) return "pending_payment"
  if (/ending/i.test(status)) return "ending"
  return "expired"
}

function billingIntervalCount(value: unknown) {
  const text = String(value || "").toLowerCase()
  const number = Number.parseInt(text.replace(/[^\d]/g, ""), 10)
  return Number.isFinite(number) && number > 0 ? number : 4
}

function billingIntervalUnit(value: unknown) {
  const text = String(value || "").toLowerCase()
  if (text.includes("month")) return "month"
  if (text.includes("year")) return "year"
  if (text.includes("day")) return "day"
  return "week"
}

function subtractInterval(end: Date, interval: string, count: number) {
  const next = new Date(end)
  if (interval === "month") next.setMonth(next.getMonth() - count)
  else if (interval === "year") next.setFullYear(next.getFullYear() - count)
  else if (interval === "day") next.setDate(next.getDate() - count)
  else next.setDate(next.getDate() - 7 * count)
  return next
}

function scoreBookingRow(row: SourceCsvRow) {
  const status = String(row.Status || "")
  const attended = /^yes$/i.test(String(row.Attended || "")) ? 2 : 0
  const active = /cancel/i.test(status) ? 0 : 10
  const bookingDate = parseDate(row["Booking Date"])?.getTime() || 0
  return active + attended + Math.min(bookingDate / 1_000_000_000_000, 9)
}

function dedupeBookingRows(rows: SourceCsvRow[]) {
  const byKey = new Map<string, SourceCsvRow>()
  let duplicateRows = 0
  for (const row of rows) {
    const key = bookingKey(row, row.location)
    if (!key) continue
    const current = byKey.get(key)
    if (!current) {
      byKey.set(key, row)
      continue
    }
    duplicateRows += 1
    if (scoreBookingRow(row) >= scoreBookingRow(current)) byKey.set(key, row)
  }
  return { rows: [...byKey.values()], duplicateRows }
}

function csvEscape(value: unknown) {
  const text = value == null ? "" : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text
}

function writeCsv<T extends Record<string, unknown>>(filePath: string, rows: T[], headers: string[]) {
  writeFileSync(
    filePath,
    `${headers.join(",")}\n${rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")).join("\n")}\n`,
  )
}

function increment(map: Map<string, number>, key: unknown, amount = 1) {
  const normalized = key == null || key === "" ? "(blank)" : String(key)
  map.set(normalized, (map.get(normalized) || 0) + amount)
}

function countObject(map: Map<string, number>) {
  return Object.fromEntries([...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
}

function upsertSourceClient(
  clients: Map<string, SourceClient>,
  input: {
    account: SourceAccount
    location: LocationCode
    legitfitId?: string
    email?: string
    firstName?: string
    lastName?: string
    fullName?: string
    phone?: string
    source: string
  },
) {
  const email = normalizeEmail(input.email)
  const fallbackName = splitName(input.fullName)
  const firstName = normalizeName(input.firstName) || fallbackName.firstName
  const lastName = normalizeName(input.lastName) || fallbackName.lastName
  const key = email ? `email:${email}` : input.legitfitId ? `legitfit:${input.account}:${input.legitfitId}` : ""
  if (!key) return null
  const current =
    clients.get(key) ||
    {
      key,
      email,
      firstName,
      lastName,
      phone: "",
      sourceAccounts: new Set<SourceAccount>(),
      sourceLocations: new Set<LocationCode>(),
      legitfitIds: new Set<string>(),
      sources: new Set<string>(),
    }
  if (!current.email && email) current.email = email
  if (current.firstName === "Unknown" && firstName) current.firstName = firstName
  if (current.lastName === "Client" && lastName) current.lastName = lastName
  if (!current.phone && input.phone) current.phone = String(input.phone)
  current.sourceAccounts.add(input.account)
  current.sourceLocations.add(input.location)
  if (input.legitfitId) current.legitfitIds.add(input.legitfitId)
  current.sources.add(input.source)
  clients.set(key, current)
  return current
}

function bookingKey(row: CsvRecord, location: LocationCode) {
  const email = normalizeEmail(row["Client Email"])
  const sessionDate = parseDate(row["Session Date"])
  const session = normalizeName(row.Session).toLowerCase()
  return email && sessionDate && session ? `${location}:${email}:${session}:${sessionDate.toISOString()}` : ""
}

function collectTimetableEvents(account: SourceAccount) {
  const config = dashboardSources[account]
  const rows = readJsonl(config.timetable)
  const events: Array<TimetableEvent & { sourceAccount: SourceAccount; location: LocationCode }> = []
  for (const row of rows) {
    const nestedEvents = row.events?.body?.data?.events || []
    for (const event of nestedEvents) {
      events.push({ ...event, sourceAccount: account, location: config.location })
    }
  }
  const byId = new Map<string, TimetableEvent & { sourceAccount: SourceAccount; location: LocationCode }>()
  for (const event of events) {
    const key = event._id || `${event.sourceAccount}:${event.title}:${event.start}:${event.end}`
    byId.set(key, event)
  }
  return [...byId.values()]
}

function profileRowFullyOk(row: any) {
  return ["detail", "accessibilityNotes", "generalNotes", "servicesMemberships", "servicesPackages", "timeline"].every(
    (key) => row[key]?.ok,
  )
}

function collectDashboardMemberships() {
  const membershipsByKey = new Map<string, MembershipGrantSource>()
  for (const account of ["ie", "ni"] as SourceAccount[]) {
    const config = dashboardSources[account]
    for (const entry of readdirSync(dashboardRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("2026-06-24")) continue
      for (const suffix of [`${account}/full-capture/client-profiles.jsonl`, `${account}/profile-resume/client-profiles.jsonl`]) {
        const filePath = path.join(dashboardRoot, entry.name, suffix)
        if (!existsSync(filePath)) continue
        for (const line of readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean)) {
          const row = JSON.parse(line)
          if (!profileRowFullyOk(row)) continue
          const memberships = row.servicesMemberships?.body?.data?.getPurchasedServicesList?.purchasedServicesTableData || []
          for (const membership of memberships) {
            const membershipId = String(membership.id || "")
            if (!membershipId) continue
            const user = membership.user || {}
            const service = membership.packageId || {}
            membershipsByKey.set(`${account}:${membershipId}`, {
              account,
              location: config.location,
              clientId: String(user._id || row.clientId || ""),
              clientEmail: normalizeEmail(user.email),
              clientName: normalizeName(`${user.firstName || ""} ${user.lastName || ""}`),
              membershipId,
              membershipName: normalizeName(membership.name || service.name || "Imported membership"),
              status: normalizeName(membership.status),
              sessionLimit: parseInteger(membership.sessionLimit || service.quantity),
              remainingSessions: parseInteger(membership.remainingSessions),
              billingInterval: normalizeName(membership.billingInterval),
              renewalDate: String(membership.renewalDate || ""),
              sessionsRefresh: String(membership.sessionsRefresh || ""),
              startDate: String(membership.startDate || ""),
              endDate: String(membership.endDate || ""),
              priceMajor: Number(service.price || 0) / 100,
              currency: String(service.currency || (account === "ie" ? "EUR" : "GBP")).toLowerCase(),
              sourceFile: path.relative(repoRoot, filePath),
            })
          }
        }
      }
    }
  }
  return [...membershipsByKey.values()]
}

function collectDashboardClients() {
  const clients = new Map<string, SourceClient>()
  for (const account of ["ie", "ni"] as SourceAccount[]) {
    const config = dashboardSources[account]
    const index = readJson(config.clientsIndex)
    for (const client of index.clients || []) {
      upsertSourceClient(clients, {
        account,
        location: config.location,
        legitfitId: client._id,
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        phone: client.phoneNumber,
        source: `${account}:dashboard:index`,
      })
    }
    for (const profile of readJsonl(config.profiles)) {
      const client = profile.detail?.body?.data?.clientConnection || profile.detail?.body?.data?.client
      if (!client) continue
      upsertSourceClient(clients, {
        account,
        location: config.location,
        legitfitId: client._id || profile.clientId,
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        phone: client.phoneNumber,
        source: `${account}:dashboard:profile`,
      })
    }
  }
  if (existsSync(manualPaginationRepairFile)) {
    for (const repair of readReportCsv(manualPaginationRepairFile)) {
      const account = String(repair.account || "").toLowerCase() as SourceAccount
      const location = String(repair.location || "").toUpperCase() as LocationCode
      if ((account !== "ie" && account !== "ni") || (location !== "IE" && location !== "NI")) continue
      upsertSourceClient(clients, {
        account,
        location,
        legitfitId: String(repair.legitfitId || ""),
        email: String(repair.email || ""),
        firstName: String(repair.firstName || ""),
        lastName: String(repair.lastName || ""),
        phone: String(repair.phone || ""),
        source: `${account}:manual:pagination-repair`,
      })
    }
  }
  return clients
}

function collectCsvData(clients: Map<string, SourceClient>) {
  const rowsByType = new Map<string, SourceCsvRow[]>()
  const fileInventory = []
  for (const source of csvSources) {
    const rows = readCsv(source.file).map((row) => ({ ...row, ...source })) as SourceCsvRow[]
    rowsByType.set(`${source.account}:${source.type}:${source.file}`, rows)
    fileInventory.push({ ...source, rows: rows.length })
    for (const row of rows) {
      const email = normalizeEmail(row["Client Email"])
      const fullName = csvClientName(row)
      if (!email && !fullName) continue
      const split = splitName(fullName)
      upsertSourceClient(clients, {
        account: source.account,
        location: source.location,
        email,
        firstName: row["Client First Name"] ? String(row["Client First Name"]) : split.firstName,
        lastName: row["Client Last Name"] ? String(row["Client Last Name"]) : split.lastName,
        fullName,
        source: `${source.account}:csv:${source.type}`,
      })
    }
  }
  return { rowsByType, fileInventory }
}

async function currentProdSnapshot(prisma: PrismaClient) {
  const studio = await prisma.studio.findUnique({
    where: { subdomain: TARGET_STUDIO_SUBDOMAIN },
    select: {
      id: true,
      name: true,
      subdomain: true,
      ownerId: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
      stripeAccountId: true,
      stripeAccounts: {
        select: {
          id: true,
          label: true,
          stripeAccountId: true,
          currency: true,
          status: true,
          chargesEnabled: true,
          location: { select: { id: true, name: true } },
        },
        orderBy: [{ isDefault: "desc" }, { label: "asc" }],
      },
    },
  })
  if (!studio) throw new Error(`Studio ${TARGET_STUDIO_SUBDOMAIN} not found in target database.`)
  const studioId = studio.id
  const [
    clients,
    teachers,
    classTypes,
    classSessions,
    bookings,
    payments,
    bookingPlans,
    creditBalances,
    creditLedger,
    creditGrants,
    clientStripeCustomers,
    automationJobs,
    messages,
    mobilePushDevices,
    locations,
  ] = await Promise.all([
    prisma.client.findMany({ where: { studioId }, select: { id: true, email: true, firstName: true, lastName: true, isActive: true } }),
    prisma.teacher.count({ where: { studioId } }),
    prisma.classType.count({ where: { studioId } }),
    prisma.classSession.count({ where: { studioId } }),
    prisma.booking.count({ where: { studioId } }),
    prisma.payment.count({ where: { studioId } }),
    prisma.clientBookingPlan.count({ where: { studioId } }),
    prisma.clientLocationCreditBalance.count({ where: { studioId } }),
    prisma.clientCreditLedger.count({ where: { studioId } }),
    prisma.clientCreditGrant.count({ where: { studioId } }),
    prisma.clientStripeCustomer.count({ where: { studioId } }),
    prisma.automationJob.count({ where: { studioId } }),
    prisma.message.count({ where: { studioId } }),
    prisma.mobilePushDevice.count({ where: { studioId } }),
    prisma.location.findMany({ where: { studioId }, select: { id: true, name: true } }),
  ])
  return {
    studio,
    clients,
    locations,
    counts: {
      clients: clients.length,
      teachers,
      classTypes,
      classSessions,
      bookings,
      payments,
      bookingPlans,
      creditBalances,
      creditLedger,
      creditGrants,
      clientStripeCustomers,
      automationJobs,
      messages,
      mobilePushDevices,
    },
  }
}

async function writeProdBackup(prisma: PrismaClient, studioId: string) {
  mkdirSync(backupRoot, { recursive: true })
  const externalBackupPath = process.env.REFORMED_PROD_BACKUP_FILE || null
  const backupPath = path.join(
    backupRoot,
    `reformed-prod-scoped-before-final-import-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  )
  const backup = {
    generatedAt: new Date().toISOString(),
    studioId,
    externalBackupPath,
    tables: {
      studio: await prisma.studio.findUnique({ where: { id: studioId } }),
      locations: await prisma.location.findMany({ where: { studioId } }),
      clients: await prisma.client.findMany({ where: { studioId } }),
      clientStripeCustomers: await prisma.clientStripeCustomer.findMany({ where: { studioId } }),
      clientLocationCreditBalances: await prisma.clientLocationCreditBalance.findMany({ where: { studioId } }),
      clientCreditLedger: await prisma.clientCreditLedger.findMany({ where: { studioId } }),
      clientCreditGrants: await prisma.clientCreditGrant.findMany({ where: { studioId } }),
      clientBookingPlans: await prisma.clientBookingPlan.findMany({ where: { studioId } }),
      payments: await prisma.payment.findMany({ where: { studioId } }),
      bookings: await prisma.booking.findMany({ where: { studioId } }),
      classSessions: await prisma.classSession.findMany({ where: { studioId } }),
      classTypes: await prisma.classType.findMany({ where: { studioId } }),
      teachers: await prisma.teacher.findMany({ where: { studioId }, include: { user: true } }),
      waitlists: await prisma.waitlist.findMany({ where: { studioId } }),
    },
  }
  writeFileSync(backupPath, `${JSON.stringify(backup, null, 2)}\n`)
  return backupPath
}

function buildMembershipByClientLocationName(memberships: MembershipGrantSource[]) {
  const map = new Map<string, MembershipGrantSource[]>()
  for (const membership of memberships) {
    const key = `${membership.location}:${membership.clientEmail}:${membership.membershipName.toLowerCase()}`
    const list = map.get(key) || []
    list.push(membership)
    map.set(key, list)
  }
  return map
}

function resolveLocationStripeAccount(
  studio: Awaited<ReturnType<typeof currentProdSnapshot>>["studio"],
  locationCode: LocationCode,
) {
  const locationName = locationDefinitions[locationCode].name.toLowerCase()
  const currency = locationCode === "IE" ? "eur" : "gbp"
  return (
    studio.stripeAccounts.find((account) => account.location?.name.toLowerCase() === locationName)?.stripeAccountId ||
    studio.stripeAccounts.find((account) => account.currency.toLowerCase() === currency)?.stripeAccountId ||
    null
  )
}

async function applyFinalImport(args: {
  prisma: PrismaClient
  current: Awaited<ReturnType<typeof currentProdSnapshot>>
  sourceClients: Map<string, SourceClient>
  rowsByType: Map<string, SourceCsvRow[]>
  dashboardMemberships: MembershipGrantSource[]
  timetableEvents: Array<TimetableEvent & { sourceAccount: SourceAccount; location: LocationCode }>
  stripeMappingRowsReady: CsvRecord[]
  blockers: string[]
}) {
  const { prisma, current, sourceClients, rowsByType, dashboardMemberships, timetableEvents, stripeMappingRowsReady, blockers } = args
  if (blockers.length > 0) {
    throw new Error(`Apply blocked until dry-run blockers are resolved:\n- ${blockers.join("\n- ")}`)
  }
  const rebillingEnabled = String(process.env.INTERNAL_REBILLING_ENABLED || "").toLowerCase() === "true"
  const disabledStudios = String(process.env.INTERNAL_REBILLING_DISABLED_STUDIOS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
  if (rebillingEnabled && !disabledStudios.includes(TARGET_STUDIO_SUBDOMAIN)) {
    throw new Error("Refusing apply while internal rebilling is enabled for Reformed. Disable Reformed billing first.")
  }

  const studioId = current.studio.id
  const backupPath = await writeProdBackup(prisma, studioId)

  const locationIdByCode = new Map<LocationCode, string>()
  for (const [code, location] of Object.entries(locationDefinitions) as Array<[LocationCode, typeof locationDefinitions[LocationCode]]>) {
    const existing = current.locations.find((entry) => entry.name.toLowerCase() === location.name.toLowerCase())
    const id = existing?.id || idFor("loc", `${TARGET_STUDIO_SUBDOMAIN}:${code}`)
    locationIdByCode.set(code, id)
    await prisma.location.upsert({
      where: { id },
      update: { ...location, studioId, isActive: true },
      create: { id, ...location, studioId, isActive: true },
    })
  }

  await prisma.$transaction([
    prisma.waitlist.deleteMany({ where: { studioId } }),
    prisma.booking.deleteMany({ where: { studioId } }),
    prisma.clientCreditLedger.deleteMany({ where: { studioId } }),
    prisma.clientCreditGrant.deleteMany({ where: { studioId } }),
    prisma.clientLocationCreditBalance.deleteMany({ where: { studioId } }),
    prisma.clientBookingPlan.deleteMany({ where: { studioId } }),
    prisma.clientStripeCustomer.deleteMany({ where: { studioId } }),
    prisma.payment.deleteMany({ where: { studioId } }),
    prisma.classSession.deleteMany({ where: { studioId } }),
  ])

  await prisma.studio.update({
    where: { id: studioId },
    data: {
      name: "Reformed",
      primaryColor: "#111111",
      stripeCurrency: "gbp",
      country: "UK",
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
      timezone: "Europe/London",
    },
  })

  const importableClients = [...sourceClients.values()].filter((client) => client.email)
  for (const client of importableClients) {
    await prisma.client.upsert({
      where: { email_studioId: { email: client.email, studioId } },
      update: {
        firstName: client.firstName,
        lastName: client.lastName,
        phone: client.phone || undefined,
        isActive: true,
        marketingEmailOptIn: false,
        marketingSmsOptIn: false,
      },
      create: {
        id: idFor("client", `${TARGET_STUDIO_SUBDOMAIN}:${client.email}`),
        email: client.email,
        password: null,
        firstName: client.firstName,
        lastName: client.lastName,
        phone: client.phone || null,
        studioId,
        isActive: true,
        marketingEmailOptIn: false,
        marketingSmsOptIn: false,
      },
    })
  }

  const clients = await prisma.client.findMany({ where: { studioId }, select: { id: true, email: true } })
  const clientIdByEmail = new Map(clients.map((client) => [normalizeEmail(client.email), client.id]))

  const teacherNames = new Set<string>()
  for (const event of timetableEvents) {
    const teacher = event.staff?.[0] || event.owner
    const teacherName = normalizeName(`${teacher?.firstName || ""} ${teacher?.lastName || ""}`)
    if (teacherName) teacherNames.add(teacherName)
  }
  if (teacherNames.size === 0) teacherNames.add("Tommy McCaffery")

  const teacherIdByName = new Map<string, string>()
  for (const teacherName of [...teacherNames].sort()) {
    const split = splitName(teacherName)
    const emailSlug = teacherName.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "")
    const email = `${emailSlug}@${TARGET_STUDIO_SUBDOMAIN}.studio.local`
    const teacherId = idFor("teacher", `${TARGET_STUDIO_SUBDOMAIN}:teacher:${email}`)
    const user = await prisma.user.upsert({
      where: { email },
      update: { firstName: split.firstName, lastName: split.lastName, role: Role.TEACHER },
      create: {
        email,
        password: idFor("disabled-password", email),
        firstName: split.firstName,
        lastName: split.lastName,
        role: Role.TEACHER,
      },
    })
    const existingTeacherForUser = await prisma.teacher.findUnique({ where: { userId: user.id }, select: { id: true } })
    const resolvedTeacherId = existingTeacherForUser?.id || teacherId
    await prisma.teacher.upsert({
      where: { id: resolvedTeacherId },
      update: { userId: user.id, studioId, isActive: true },
      create: { id: resolvedTeacherId, userId: user.id, studioId, isActive: true, specialties: [] },
    })
    teacherIdByName.set(teacherName.toLowerCase(), resolvedTeacherId)
  }
  const defaultTeacherId = teacherIdByName.values().next().value as string

  const bookingRows = [...rowsByType.values()].flat().filter((row) => row.type === "bookings")
  const dedupedBookingRows = dedupeBookingRows(bookingRows).rows
  const classNames = new Set<string>()
  for (const event of timetableEvents) classNames.add(normalizeSourceClassName(event.title))
  for (const row of dedupedBookingRows) classNames.add(normalizeSourceClassName(row.Session))

  const classTypeIdByName = new Map<string, string>()
  for (const name of [...classNames].sort()) {
    const id = idFor("class", `${TARGET_STUDIO_SUBDOMAIN}:${name}`)
    classTypeIdByName.set(name, id)
    await prisma.classType.upsert({
      where: { id },
      update: { name, duration: 50, capacity: 10, price: name.includes("Reformer") ? 17 : 0, studioId, isActive: true },
      create: {
        id,
        name,
        description: "Imported from LegitFit.",
        duration: 50,
        capacity: 10,
        price: name.includes("Reformer") ? 17 : 0,
        studioId,
        isActive: true,
      },
    })
  }

  const sessionIdByKey = new Map<string, string>()
  for (const event of timetableEvents) {
    const startTime = parseDate(event.start)
    if (!startTime) continue
    const endTime = parseDate(event.end) || new Date(startTime.getTime() + 50 * 60 * 1000)
    const className = normalizeSourceClassName(event.title)
    const key = sessionKey(event.location, event.title, startTime)
    const sessionId = idFor("session", `${TARGET_STUDIO_SUBDOMAIN}:${key}`)
    sessionIdByKey.set(key, sessionId)
    const teacher = event.staff?.[0] || event.owner
    const teacherName = normalizeName(`${teacher?.firstName || ""} ${teacher?.lastName || ""}`)
    const teacherId = teacherIdByName.get(teacherName.toLowerCase()) || defaultTeacherId
    await prisma.classSession.upsert({
      where: { id: sessionId },
      update: {
        startTime,
        endTime,
        timezone: locationDefinitions[event.location].timezone,
        capacity: event.size || 10,
        studioId,
        classTypeId: classTypeIdByName.get(className)!,
        teacherId,
        locationId: locationIdByCode.get(event.location)!,
      },
      create: {
        id: sessionId,
        startTime,
        endTime,
        timezone: locationDefinitions[event.location].timezone,
        capacity: event.size || 10,
        notes: `Imported from LegitFit timetable (${event.sourceAccount}).`,
        studioId,
        classTypeId: classTypeIdByName.get(className)!,
        teacherId,
        locationId: locationIdByCode.get(event.location)!,
      },
    })
  }

  for (const row of dedupedBookingRows) {
    const startTime = parseDate(row["Session Date"])
    if (!startTime) continue
    const key = sessionKey(row.location, row.Session, startTime)
    if (sessionIdByKey.has(key)) continue
    if (bookingStatusFromCsv(row, startTime) === BookingStatus.CANCELLED) continue
    const className = normalizeSourceClassName(row.Session)
    const sessionId = idFor("session", `${TARGET_STUDIO_SUBDOMAIN}:${key}`)
    sessionIdByKey.set(key, sessionId)
    const assignedBy = normalizeName(row["Assigned By"])
    const teacherId = teacherIdByName.get(assignedBy.toLowerCase()) || defaultTeacherId
    await prisma.classSession.create({
      data: {
        id: sessionId,
        startTime,
        endTime: new Date(startTime.getTime() + 50 * 60 * 1000),
        timezone: locationDefinitions[row.location].timezone,
        capacity: 10,
        notes: "Imported from LegitFit booking export fallback.",
        studioId,
        classTypeId: classTypeIdByName.get(className)!,
        teacherId,
        locationId: locationIdByCode.get(row.location)!,
      },
    })
  }

  const paymentsByLocationEmailAmount = new Map<string, string[]>()
  const paymentRows = [...rowsByType.values()].flat().filter((row) => row.type === "payments")
  for (const row of paymentRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const paymentDate = parseDate(row["Payment Date"]) || new Date()
    const paymentId = idFor("payment", `${TARGET_STUDIO_SUBDOMAIN}:${row.file}:${row.__rowNumber}:${email}`)
    const status = paymentStatus(row)
    await prisma.payment.upsert({
      where: { id: paymentId },
      update: {
        amount: toMinor(row.Charged),
        netAmount: toMinor(row.Received),
        currency: row.currency,
        status,
        description: `LegitFit ${row.Type || "Payment"}: ${row.Product || "Unknown product"} (${locationDefinitions[row.location].name})`,
        refundedAmount: status === PaymentStatus.REFUNDED ? toMinor(row.Charged) : null,
        refundedAt: status === PaymentStatus.REFUNDED ? paymentDate : null,
        stripeConnectedAccountId: resolveLocationStripeAccount(current.studio, row.location),
      },
      create: {
        id: paymentId,
        amount: toMinor(row.Charged),
        netAmount: toMinor(row.Received),
        currency: row.currency,
        status,
        description: `LegitFit ${row.Type || "Payment"}: ${row.Product || "Unknown product"} (${locationDefinitions[row.location].name})`,
        refundedAmount: status === PaymentStatus.REFUNDED ? toMinor(row.Charged) : null,
        refundedAt: status === PaymentStatus.REFUNDED ? paymentDate : null,
        stripeConnectedAccountId: resolveLocationStripeAccount(current.studio, row.location),
        studioId,
        clientId,
        createdAt: paymentDate,
        updatedAt: paymentDate,
      },
    })
    const amount = parseMoney(row.Charged)
    if (amount > 0) {
      const key = `${row.location}:${email}:${amount.toFixed(2)}`
      const ids = paymentsByLocationEmailAmount.get(key) || []
      ids.push(paymentId)
      paymentsByLocationEmailAmount.set(key, ids)
    }
  }

  const stripeCustomerByLocationEmail = new Map<string, { customerId: string; connectedAccountId: string }>()
  for (const row of stripeMappingRowsReady) {
    const email = normalizeEmail(row["dbClientEmail"] || row["sourceEmail"] || row["stripeEmail"])
    const connectedAccountId = String(row["connectedAccountId"] || "")
    const stripeCustomerId = String(row["stripeCustomerId"] || "")
    const sourceAccount = String(row["sourceAccount"] || "").toLowerCase() as SourceAccount
    const location = sourceAccount === "ie" ? "IE" : sourceAccount === "ni" ? "NI" : null
    const clientId = clientIdByEmail.get(email)
    if (!email || !location || !clientId || !connectedAccountId || !stripeCustomerId) continue
    await prisma.clientStripeCustomer.upsert({
      where: { clientId_stripeConnectedAccountId: { clientId, stripeConnectedAccountId: connectedAccountId } },
      update: { stripeCustomerId },
      create: { studioId, clientId, stripeConnectedAccountId: connectedAccountId, stripeCustomerId },
    })
    stripeCustomerByLocationEmail.set(`${location}:${email}`, { customerId: stripeCustomerId, connectedAccountId })
  }

  const activeDashboardMemberships = dashboardMemberships.filter((membership) => /^active$/i.test(membership.status))
  const membershipByClientLocationName = buildMembershipByClientLocationName(activeDashboardMemberships)
  const entitlementRows = [...rowsByType.values()].flat().filter((row) => row.type === "packages" || row.type === "memberships")
  const planIdByRowKey = new Map<string, string>()
  const dashboardMembershipPlanIdByMembershipId = new Map<string, string>()

  for (const row of entitlementRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const isPackage = row.type === "packages"
    const title = normalizeName(row["Package Name"] || row["Membership Name"] || "Imported entitlement")
    const planId = idFor("plan", `${TARGET_STUDIO_SUBDOMAIN}:${row.file}:${row.__rowNumber}:${email}`)
    planIdByRowKey.set(`${row.file}:${row.__rowNumber}:${email}`, planId)
    const membershipMatch = !isPackage
      ? membershipByClientLocationName.get(`${row.location}:${email}:${title.toLowerCase()}`)?.[0]
      : null
    if (membershipMatch) dashboardMembershipPlanIdByMembershipId.set(membershipMatch.membershipId, planId)
    const interval = membershipMatch ? billingIntervalUnit(membershipMatch.billingInterval) : billingIntervalUnit(row["Billing Interval"])
    const intervalCount = membershipMatch ? billingIntervalCount(membershipMatch.billingInterval) : billingIntervalCount(row["Billing Interval"])
    const intervalEnd = membershipMatch
      ? parseDate(membershipMatch.renewalDate || membershipMatch.endDate || membershipMatch.sessionsRefresh)
      : parseDate(row["Next Billing"] || row["Membership End"] || row["Package End"])
    const originalStart = parseDate(row["Membership Start"] || row["Package Start"])
    const intervalStart = intervalEnd && membershipMatch ? subtractInterval(intervalEnd, interval, intervalCount) : originalStart
    const stripeMapping = stripeCustomerByLocationEmail.get(`${row.location}:${email}`)
    await prisma.clientBookingPlan.upsert({
      where: { id: planId },
      update: {
        kind: isPackage ? "PACK" : "MEMBERSHIP",
        status: entitlementStatus(row.Status),
        title,
        autoRenew: !isPackage && /^active$/i.test(String(row.Status || "")),
        creditsPerRenewal: membershipMatch?.sessionLimit || (isPackage ? parseInteger(row["Remaining Sessions"]) || null : null),
        creditsPerInterval: membershipMatch?.sessionLimit || null,
        creditsUsedInInterval: membershipMatch ? Math.max(0, membershipMatch.sessionLimit - membershipMatch.remainingSessions) : 0,
        pricePerCycle: membershipMatch?.priceMajor || parseMoney(row["Amount Paid"]) || null,
        currency: row.currency,
        billingInterval: isPackage ? null : interval,
        billingIntervalCount: isPackage ? null : intervalCount,
        startDate: originalStart,
        endDate: parseDate(row["Membership End"] || row["Package End"]),
        currentIntervalStart: intervalStart,
        currentIntervalEnd: intervalEnd,
        nextChargeAt: !isPackage ? parseDate(row["Next Billing"] || membershipMatch?.renewalDate) : null,
        stripeConnectedAccountId: stripeMapping?.connectedAccountId || resolveLocationStripeAccount(current.studio, row.location),
        stripeCustomerId: stripeMapping?.customerId || null,
        locationId: locationIdByCode.get(row.location),
        locationName: locationDefinitions[row.location].name,
        source: "legitfit",
        sourceFile: row.file,
        sourceRow: row.__rowNumber,
        metadata: {
          status: row.Status || null,
          assignedBy: row["Assigned By"] || null,
          dashboardMembershipId: membershipMatch?.membershipId || null,
          stripeMappingAvailable: Boolean(stripeMapping),
        } as Prisma.InputJsonValue,
      },
      create: {
        id: planId,
        studioId,
        clientId,
        kind: isPackage ? "PACK" : "MEMBERSHIP",
        status: entitlementStatus(row.Status),
        title,
        description: `Imported from LegitFit ${row.type}.`,
        autoRenew: !isPackage && /^active$/i.test(String(row.Status || "")),
        creditsPerRenewal: membershipMatch?.sessionLimit || (isPackage ? parseInteger(row["Remaining Sessions"]) || null : null),
        creditsPerInterval: membershipMatch?.sessionLimit || null,
        creditsUsedInInterval: membershipMatch ? Math.max(0, membershipMatch.sessionLimit - membershipMatch.remainingSessions) : 0,
        pricePerCycle: membershipMatch?.priceMajor || parseMoney(row["Amount Paid"]) || null,
        currency: row.currency,
        billingInterval: isPackage ? null : interval,
        billingIntervalCount: isPackage ? null : intervalCount,
        startDate: originalStart,
        endDate: parseDate(row["Membership End"] || row["Package End"]),
        currentIntervalStart: intervalStart,
        currentIntervalEnd: intervalEnd,
        nextChargeAt: !isPackage ? parseDate(row["Next Billing"] || membershipMatch?.renewalDate) : null,
        stripeConnectedAccountId: stripeMapping?.connectedAccountId || resolveLocationStripeAccount(current.studio, row.location),
        stripeCustomerId: stripeMapping?.customerId || null,
        locationId: locationIdByCode.get(row.location),
        locationName: locationDefinitions[row.location].name,
        source: "legitfit",
        sourceFile: row.file,
        sourceRow: row.__rowNumber,
        metadata: {
          status: row.Status || null,
          assignedBy: row["Assigned By"] || null,
          dashboardMembershipId: membershipMatch?.membershipId || null,
          stripeMappingAvailable: Boolean(stripeMapping),
        } as Prisma.InputJsonValue,
      },
    })
  }

  const creditTotals = new Map<string, { clientId: string; locationId: string; credits: number }>()
  const addGrantLedger = async (input: {
    grantId: string
    clientId: string
    locationId: string
    delta: number
    title: string
    reason: string
    metadata: Prisma.InputJsonValue
    clientBookingPlanId?: string | null
  }) => {
    const key = `${input.clientId}:${input.locationId}`
    const currentTotal = creditTotals.get(key) || { clientId: input.clientId, locationId: input.locationId, credits: 0 }
    currentTotal.credits += input.delta
    creditTotals.set(key, currentTotal)
    await prisma.clientCreditLedger.create({
      data: {
        id: idFor("ledger", `${input.grantId}:grant`),
        studioId,
        clientId: input.clientId,
        locationId: input.locationId,
        delta: input.delta,
        balanceAfter: currentTotal.credits,
        reason: input.reason,
        source: "legitfit",
        clientCreditGrantId: input.grantId,
        clientBookingPlanId: input.clientBookingPlanId || null,
        metadata: input.metadata,
      },
    })
  }

  const activePackageRows = entitlementRows.filter(
    (row) => row.type === "packages" && /^active$/i.test(String(row.Status || "")) && parseInteger(row["Remaining Sessions"]) > 0,
  )
  for (const row of activePackageRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    const amount = parseInteger(row["Remaining Sessions"])
    if (!clientId || amount <= 0) continue
    const locationId = locationIdByCode.get(row.location)!
    const title = normalizeName(row["Package Name"] || "Imported class pack")
    const grantId = idFor("grant", `${TARGET_STUDIO_SUBDOMAIN}:${row.file}:${row.__rowNumber}:package:${email}`)
    const paymentKey = `${row.location}:${email}:${parseMoney(row["Amount Paid"]).toFixed(2)}`
    const matchedPaymentId = paymentsByLocationEmailAmount.get(paymentKey)?.shift() || null
    const planId = planIdByRowKey.get(`${row.file}:${row.__rowNumber}:${email}`) || null
    await prisma.clientCreditGrant.create({
      data: {
        id: grantId,
        studioId,
        clientId,
        locationId,
        paymentId: matchedPaymentId,
        clientBookingPlanId: planId,
        kind: ClientCreditGrantKind.PACK,
        status: ClientCreditGrantStatus.ACTIVE,
        title,
        totalCredits: amount,
        remainingCredits: amount,
        startsAt: parseDate(row["Package Start"]) || new Date(),
        expiresAt: parseDate(row["Package End"]),
        grantedAt: parseDate(row["Package Start"]) || new Date(),
        amountPaid: parseMoney(row["Amount Paid"]),
        currency: row.currency,
        source: "legitfit",
        sourceFile: row.file,
        sourceRow: row.__rowNumber,
        metadata: {
          status: row.Status || null,
          assignedBy: row["Assigned By"] || null,
          noSourceExpiry: !parseDate(row["Package End"]),
          zeroPaymentCredit: parseMoney(row["Amount Paid"]) <= 0,
        } as Prisma.InputJsonValue,
      },
    })
    await addGrantLedger({
      grantId,
      clientId,
      locationId,
      delta: amount,
      title,
      reason: "migration_import_pack",
      clientBookingPlanId: planId,
      metadata: { sourceFile: row.file, sourceRow: row.__rowNumber, title } as Prisma.InputJsonValue,
    })
  }

  for (const membership of activeDashboardMemberships) {
    const clientId = clientIdByEmail.get(membership.clientEmail)
    if (!clientId) continue
    const locationId = locationIdByCode.get(membership.location)!
    const interval = billingIntervalUnit(membership.billingInterval)
    const intervalCount = billingIntervalCount(membership.billingInterval)
    const intervalEnd = parseDate(membership.renewalDate || membership.endDate || membership.sessionsRefresh)
    if (!intervalEnd) continue
    const intervalStart = subtractInterval(intervalEnd, interval, intervalCount)
    const stripeMapping = stripeCustomerByLocationEmail.get(`${membership.location}:${membership.clientEmail}`)
    const planId =
      dashboardMembershipPlanIdByMembershipId.get(membership.membershipId) ||
      idFor("plan", `${TARGET_STUDIO_SUBDOMAIN}:dashboard-membership:${membership.account}:${membership.membershipId}`)
    await prisma.clientBookingPlan.upsert({
      where: { id: planId },
      update: {
        kind: "MEMBERSHIP",
        status: "active",
        title: membership.membershipName,
        autoRenew: true,
        creditsPerRenewal: membership.sessionLimit || null,
        creditsPerInterval: membership.sessionLimit || null,
        creditsUsedInInterval: Math.max(0, membership.sessionLimit - membership.remainingSessions),
        pricePerCycle: membership.priceMajor || null,
        currency: membership.currency,
        billingInterval: interval,
        billingIntervalCount: intervalCount,
        startDate: parseDate(membership.startDate),
        currentIntervalStart: intervalStart,
        currentIntervalEnd: intervalEnd,
        nextChargeAt: parseDate(membership.renewalDate) || intervalEnd,
        stripeConnectedAccountId: stripeMapping?.connectedAccountId || resolveLocationStripeAccount(current.studio, membership.location),
        stripeCustomerId: stripeMapping?.customerId || null,
        locationId,
        locationName: locationDefinitions[membership.location].name,
        source: "legitfit_dashboard",
        sourceFile: membership.sourceFile,
        sourceRow: null,
        metadata: { membershipId: membership.membershipId, sessionsRefresh: membership.sessionsRefresh } as Prisma.InputJsonValue,
      },
      create: {
        id: planId,
        studioId,
        clientId,
        kind: "MEMBERSHIP",
        status: "active",
        title: membership.membershipName,
        description: "Active membership imported from LegitFit dashboard services.",
        autoRenew: true,
        creditsPerRenewal: membership.sessionLimit || null,
        creditsPerInterval: membership.sessionLimit || null,
        creditsUsedInInterval: Math.max(0, membership.sessionLimit - membership.remainingSessions),
        pricePerCycle: membership.priceMajor || null,
        currency: membership.currency,
        billingInterval: interval,
        billingIntervalCount: intervalCount,
        startDate: parseDate(membership.startDate),
        currentIntervalStart: intervalStart,
        currentIntervalEnd: intervalEnd,
        nextChargeAt: parseDate(membership.renewalDate) || intervalEnd,
        stripeConnectedAccountId: stripeMapping?.connectedAccountId || resolveLocationStripeAccount(current.studio, membership.location),
        stripeCustomerId: stripeMapping?.customerId || null,
        locationId,
        locationName: locationDefinitions[membership.location].name,
        source: "legitfit_dashboard",
        sourceFile: membership.sourceFile,
        sourceRow: null,
        metadata: { membershipId: membership.membershipId, sessionsRefresh: membership.sessionsRefresh } as Prisma.InputJsonValue,
      },
    })
    const grantId = idFor("grant", `${TARGET_STUDIO_SUBDOMAIN}:dashboard-membership:${membership.account}:${membership.membershipId}`)
    await prisma.clientCreditGrant.create({
      data: {
        id: grantId,
        studioId,
        clientId,
        locationId,
        clientBookingPlanId: planId,
        kind: ClientCreditGrantKind.MEMBERSHIP,
        status: membership.remainingSessions > 0 ? ClientCreditGrantStatus.ACTIVE : ClientCreditGrantStatus.USED,
        title: membership.membershipName,
        totalCredits: membership.sessionLimit,
        remainingCredits: membership.remainingSessions,
        startsAt: intervalStart,
        expiresAt: intervalEnd,
        grantedAt: intervalStart,
        amountPaid: membership.priceMajor || null,
        currency: membership.currency,
        source: "legitfit_dashboard",
        sourceFile: membership.sourceFile,
        metadata: {
          membershipId: membership.membershipId,
          status: membership.status,
          sessionLimit: membership.sessionLimit,
          remainingSessions: membership.remainingSessions,
          billingInterval: membership.billingInterval,
          renewalDate: membership.renewalDate,
          startDate: membership.startDate,
          endDate: membership.endDate,
          sessionsRefresh: membership.sessionsRefresh,
        } as Prisma.InputJsonValue,
      },
    })
    if (membership.remainingSessions > 0) {
      await addGrantLedger({
        grantId,
        clientId,
        locationId,
        delta: membership.remainingSessions,
        title: membership.membershipName,
        reason: "migration_import_membership_interval",
        clientBookingPlanId: planId,
        metadata: { membershipId: membership.membershipId, title: membership.membershipName } as Prisma.InputJsonValue,
      })
    }
  }

  for (const total of creditTotals.values()) {
    await prisma.clientLocationCreditBalance.upsert({
      where: { clientId_locationId: { clientId: total.clientId, locationId: total.locationId } },
      update: { credits: total.credits },
      create: { studioId, clientId: total.clientId, locationId: total.locationId, credits: total.credits },
    })
  }

  for (const row of dedupedBookingRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    const startTime = parseDate(row["Session Date"])
    if (!clientId || !startTime) continue
    const key = sessionKey(row.location, row.Session, startTime)
    const sessionId = sessionIdByKey.get(key)
    if (!sessionId) continue
    await prisma.booking.upsert({
      where: { clientId_classSessionId: { clientId, classSessionId: sessionId } },
      update: {
        status: bookingStatusFromCsv(row, startTime),
        paidAmount: parseMoney(row["Amount Paid"]),
        cancelledAt: bookingStatusFromCsv(row, startTime) === BookingStatus.CANCELLED ? parseDate(row["Cancelled At"]) || parseDate(row["Booking Date"]) : null,
        cancellationReason: bookingStatusFromCsv(row, startTime) === BookingStatus.CANCELLED ? String(row.Status || "") : null,
      },
      create: {
        id: idFor("booking", `${TARGET_STUDIO_SUBDOMAIN}:csv:${row.file}:${row.__rowNumber}:${email}`),
        studioId,
        clientId,
        classSessionId: sessionId,
        status: bookingStatusFromCsv(row, startTime),
        paidAmount: parseMoney(row["Amount Paid"]),
        notes: `LegitFit service used: ${row["Service Used"] || "n/a"}`,
        cancelledAt: bookingStatusFromCsv(row, startTime) === BookingStatus.CANCELLED ? parseDate(row["Cancelled At"]) || parseDate(row["Booking Date"]) : null,
        cancellationReason: bookingStatusFromCsv(row, startTime) === BookingStatus.CANCELLED ? String(row.Status || "") : null,
        createdAt: parseDate(row["Booking Date"]) || new Date(),
      },
    })
  }

  for (const event of timetableEvents) {
    const startTime = parseDate(event.start)
    if (!startTime || !event.bookings?.length) continue
    const key = sessionKey(event.location, event.title, startTime)
    const sessionId = sessionIdByKey.get(key)
    if (!sessionId) continue
    for (const booking of event.bookings as Array<{ _id?: string; status?: string; attendance?: boolean; client?: { email?: string } }>) {
      const email = normalizeEmail(booking.client?.email)
      const clientId = clientIdByEmail.get(email)
      if (!clientId) continue
      await prisma.booking.upsert({
        where: { clientId_classSessionId: { clientId, classSessionId: sessionId } },
        update: { status: bookingStatusFromDashboard(booking.status, booking.attendance, startTime) },
        create: {
          id: idFor("booking", `${TARGET_STUDIO_SUBDOMAIN}:dashboard:${event.sourceAccount}:${booking._id || `${sessionId}:${email}`}`),
          studioId,
          clientId,
          classSessionId: sessionId,
          status: bookingStatusFromDashboard(booking.status, booking.attendance, startTime),
          paidAmount: null,
          notes: `Imported from LegitFit timetable (${event.sourceAccount}).`,
          createdAt: startTime,
        },
      })
    }
  }

  const finalCounts = {
    clients: await prisma.client.count({ where: { studioId } }),
    locations: await prisma.location.count({ where: { studioId } }),
    classTypes: await prisma.classType.count({ where: { studioId } }),
    teachers: await prisma.teacher.count({ where: { studioId } }),
    classSessions: await prisma.classSession.count({ where: { studioId } }),
    bookings: await prisma.booking.count({ where: { studioId } }),
    payments: await prisma.payment.count({ where: { studioId } }),
    bookingPlans: await prisma.clientBookingPlan.count({ where: { studioId } }),
    creditGrants: await prisma.clientCreditGrant.count({ where: { studioId } }),
    creditLedger: await prisma.clientCreditLedger.count({ where: { studioId } }),
    creditBalances: await prisma.clientLocationCreditBalance.count({ where: { studioId } }),
    clientStripeCustomers: await prisma.clientStripeCustomer.count({ where: { studioId } }),
    usableCredits: await prisma.clientCreditGrant.aggregate({
      where: { studioId, status: ClientCreditGrantStatus.ACTIVE },
      _sum: { remainingCredits: true },
    }),
  }

  const applySummary = {
    generatedAt: new Date().toISOString(),
    studioId,
    backupPath,
    finalCounts: {
      ...finalCounts,
      usableCredits: finalCounts.usableCredits._sum.remainingCredits || 0,
    },
    safety: {
      notificationsSent: false,
      stripeChargesCreated: false,
      stripeSubscriptionsCreated: false,
      rebillingEnabledDuringImport: rebillingEnabled,
    },
  }
  writeFileSync(path.join(dryRunRoot, "prod-import-apply-summary.json"), `${JSON.stringify(applySummary, null, 2)}\n`)
  return applySummary
}

async function main() {
  requireTarget()
  loadLocalEnv()
  const prodUrl = process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL
  if (!prodUrl) throw new Error("Missing SUPABASE_PROD_DIRECT_URL or SUPABASE_PROD_DATABASE_URL.")
  process.env.DATABASE_URL = prodUrl
  process.env.DIRECT_URL = prodUrl

  const prisma = new PrismaClient()
  try {
    const current = await currentProdSnapshot(prisma)
    const sourceClients = collectDashboardClients()
    const { rowsByType, fileInventory } = collectCsvData(sourceClients)
    const dashboardMemberships = collectDashboardMemberships()
    const sourceClientList = [...sourceClients.values()]
    const importableClients = sourceClientList.filter((client) => client.email)
    const notImportableClients = sourceClientList.filter((client) => !client.email)
    const currentClientByEmail = new Map(current.clients.map((client) => [normalizeEmail(client.email), client]))
    const sourceEmailSet = new Set(importableClients.map((client) => client.email))
    const existingSourceClients = importableClients.filter((client) => currentClientByEmail.has(client.email))
    const newSourceClients = importableClients.filter((client) => !currentClientByEmail.has(client.email))
    const currentClientsNotInFreshSource = current.clients.filter((client) => !sourceEmailSet.has(normalizeEmail(client.email)))
    const crossLocationClients = importableClients.filter((client) => client.sourceLocations.size > 1)

    const timetableEvents = [...collectTimetableEvents("ni"), ...collectTimetableEvents("ie")]
    const timetableByLocation = new Map<string, number>()
    const timetableWithStaffByLocation = new Map<string, number>()
    const classNames = new Set<string>()
    const teacherNames = new Set<string>()
    for (const event of timetableEvents) {
      increment(timetableByLocation, event.location)
      if (event.staff?.length) increment(timetableWithStaffByLocation, event.location)
      if (event.title) classNames.add(normalizeName(event.title))
      const staff = event.staff?.[0] || event.owner
      const teacherName = normalizeName(`${staff?.firstName || ""} ${staff?.lastName || ""}`)
      if (teacherName) teacherNames.add(teacherName)
    }

    const bookingRows = [...rowsByType.values()].flat().filter((row) => row.type === "bookings")
    const bookingStatusCounts = new Map<string, number>()
    const bookingImportKeys = new Set<string>()
    let bookingRowsWithoutEmailOrDate = 0
    for (const row of bookingRows) {
      increment(bookingStatusCounts, row.Status || "(blank)")
      const key = bookingKey(row, row.location)
      if (key) bookingImportKeys.add(key)
      else bookingRowsWithoutEmailOrDate += 1
    }

    const paymentRows = [...rowsByType.values()].flat().filter((row) => row.type === "payments")
    const paymentStatusCounts = new Map<string, number>()
    const paymentCurrencyStatus = new Map<string, number>()
    const paymentGrossByCurrencyStatus = new Map<string, number>()
    let paymentGrossEur = 0
    let paymentGrossGbp = 0
    for (const row of paymentRows) {
      increment(paymentStatusCounts, row.Status || "(blank)")
      increment(paymentCurrencyStatus, `${row.currency}:${row.Status || "(blank)"}`)
      const statusKey = `${row.currency}:${row.Status || "(blank)"}`
      paymentGrossByCurrencyStatus.set(statusKey, (paymentGrossByCurrencyStatus.get(statusKey) || 0) + parseMoney(row.Charged))
      if (row.currency === "eur") paymentGrossEur += parseMoney(row.Charged)
      if (row.currency === "gbp") paymentGrossGbp += parseMoney(row.Charged)
    }

    const entitlementRows = [...rowsByType.values()].flat().filter((row) => row.type === "packages" || row.type === "memberships")
    const activeMembershipGrantRows = dashboardMemberships.filter((membership) => /^active$/i.test(membership.status))
    const membershipGrantRowsWithUsableCredits = activeMembershipGrantRows.filter((membership) => membership.remainingSessions > 0)
    const activeMembershipUsableCredits = activeMembershipGrantRows.reduce((sum, membership) => sum + membership.remainingSessions, 0)
    const activeMembershipIntervalCredits = activeMembershipGrantRows.reduce((sum, membership) => sum + membership.sessionLimit, 0)
    const activeMembershipsWithoutExpiry = activeMembershipGrantRows.filter(
      (membership) => !parseDate(membership.endDate || membership.renewalDate || membership.sessionsRefresh),
    )
    const paymentRowsByEmailAmount = new Map<string, number>()
    const usedPaymentRowsByEmailAmount = new Map<string, number>()
    for (const row of paymentRows) {
      const email = normalizeEmail(row["Client Email"])
      const amount = parseMoney(row.Charged)
      if (!email || amount <= 0) continue
      const key = `${row.location}:${email}:${amount.toFixed(2)}`
      paymentRowsByEmailAmount.set(key, (paymentRowsByEmailAmount.get(key) || 0) + 1)
    }
    const packageOnlyPaymentEvidenceRows = entitlementRows
      .filter((row) => row.type === "packages")
      .filter((row) => {
        const email = normalizeEmail(row["Client Email"])
        const amount = parseMoney(row["Amount Paid"] || row.Price || row.Amount || row.Charged)
        if (!email || amount <= 0) return false
        const key = `${row.location}:${email}:${amount.toFixed(2)}`
        const used = usedPaymentRowsByEmailAmount.get(key) || 0
        const available = paymentRowsByEmailAmount.get(key) || 0
        if (used < available) {
          usedPaymentRowsByEmailAmount.set(key, used + 1)
          return false
        }
        return true
      })
    const activeCreditRows = entitlementRows.filter(
      (row) =>
        row.type === "packages" &&
        /^active$/i.test(String(row.Status || "")) &&
        Number(row["Remaining Sessions"] || 0) > 0,
    )
    const activePackageCreditRowsWithExpiry = activeCreditRows.filter((row) => parseDate(row["Package End"]))
    const activePackageCreditRowsWithoutExpiry = activeCreditRows.filter((row) => !parseDate(row["Package End"]))
    const activePackageZeroPaymentCreditRows = activeCreditRows.filter((row) => parseMoney(row["Amount Paid"]) <= 0)
    const activeCreditByClientLocation = new Map<string, number>()
    for (const row of activeCreditRows) {
      const email = normalizeEmail(row["Client Email"])
      if (!email) continue
      const key = `${row.location}:${email}`
      activeCreditByClientLocation.set(key, (activeCreditByClientLocation.get(key) || 0) + Number(row["Remaining Sessions"] || 0))
    }

    const stripeMappings = existsSync(stripeMappingFile) ? readReportCsv(stripeMappingFile) : []
    const stripeMappingRowsReady = stripeMappings.filter((row) => row["proposedAction"] === "map_this_customer")
    const stripeMappingsBySourceAccount = new Map<string, number>()
    for (const row of stripeMappingRowsReady) increment(stripeMappingsBySourceAccount, row["sourceAccount"] || "(blank)")
    const manualPaginationRepairRows = existsSync(manualPaginationRepairFile) ? readReportCsv(manualPaginationRepairFile) : []

    const plannedReplacement = {
      strategy: "dry_run_only_preserve_studio_owner_login_and_connected_stripe_accounts",
      preserve: [
        "Studio row",
        "Owner user/login",
        "StudioStripeAccount rows and connected account IDs",
        "Existing client IDs where email matches fresh source",
      ],
      replaceAfterBackup: {
        classSessions: current.counts.classSessions,
        bookings: current.counts.bookings,
        payments: current.counts.payments,
        bookingPlans: current.counts.bookingPlans,
        creditBalances: current.counts.creditBalances,
        creditLedger: current.counts.creditLedger,
        creditGrants: current.counts.creditGrants,
        clientStripeCustomers: current.counts.clientStripeCustomers,
      },
      upsertOrEnsure: {
        clientsToUpdate: existingSourceClients.length,
        clientsToCreate: newSourceClients.length,
        currentClientsNotInFreshSourceKeptForManualReview: currentClientsNotInFreshSource.length,
        locations: 2,
        classTypesFromTimetable: classNames.size,
        teachersFromTimetableStaffOwner: teacherNames.size,
      },
      createFromFreshSource: {
        timetableSessions: timetableEvents.length,
        dedupedBookingRows: bookingImportKeys.size,
        rawBookingRows: bookingRows.length,
        payments: paymentRows.length,
        bookingPlans: entitlementRows.length,
        activePackageCreditBalances: activeCreditByClientLocation.size,
        activePackageCreditGrantRows: activeCreditRows.length,
        activePackageCreditTotalRemainingSessions: [...activeCreditByClientLocation.values()].reduce((sum, value) => sum + value, 0),
        activeMembershipCreditGrantRows: activeMembershipGrantRows.length,
        activeMembershipCreditGrantRowsWithUsableCredits: membershipGrantRowsWithUsableCredits.length,
        activeMembershipUsableCredits,
        totalUsableCreditsAfterImport:
          [...activeCreditByClientLocation.values()].reduce((sum, value) => sum + value, 0) + activeMembershipUsableCredits,
        clientStripeCustomerMappings: stripeMappingRowsReady.length,
        packageOnlyPaymentEvidenceRows: packageOnlyPaymentEvidenceRows.length,
      },
      notApplied: !APPLY,
    }

    const blockers = []
    if (notImportableClients.length > 0) blockers.push(`${notImportableClients.length} source client identities have no email and cannot be imported into Client without a real email.`)
    if (bookingRowsWithoutEmailOrDate > 0) blockers.push(`${bookingRowsWithoutEmailOrDate} booking rows lack email/session date and need exclusion or manual handling.`)
    if (stripeMappingRowsReady.length === 0) blockers.push("No ready Stripe customer mapping rows found.")
    if (current.counts.automationJobs !== 0) blockers.push("Automation jobs exist for Reformed; review before replacement.")
    if (current.counts.messages !== 0) blockers.push("Messages exist for Reformed; review before replacement.")

    const summary = {
      generatedAt: new Date().toISOString(),
      target: "prod",
      apply: APPLY,
      replaceExistingRequested: REPLACE_EXISTING,
      reportRoot: dryRunRoot,
      studio: {
        id: current.studio.id,
        name: current.studio.name,
        subdomain: current.studio.subdomain,
        multiStripeAccountsAllowed: current.studio.multiStripeAccountsAllowed,
        multiStripeAccountsEnabled: current.studio.multiStripeAccountsEnabled,
        locationScopedCreditsEnabled: current.studio.locationScopedCreditsEnabled,
        stripeAccounts: current.studio.stripeAccounts.map((account) => ({
          label: account.label,
          stripeAccountId: account.stripeAccountId,
          currency: account.currency,
          status: account.status,
          chargesEnabled: account.chargesEnabled,
          location: account.location?.name || "",
        })),
      },
      currentProdCounts: current.counts,
      sourceCounts: {
        csvFiles: fileInventory,
        combinedSourceClients: sourceClientList.length,
        importableSourceClientsWithEmail: importableClients.length,
        notImportableSourceClientsWithoutEmail: notImportableClients.length,
        existingSourceClientsMatchedCurrentByEmail: existingSourceClients.length,
        newSourceClientsNotCurrentByEmail: newSourceClients.length,
        currentClientsNotInFreshSource: currentClientsNotInFreshSource.length,
        crossLocationClients: crossLocationClients.length,
        timetableEvents: timetableEvents.length,
        timetableByLocation: countObject(timetableByLocation),
        timetableWithStaffByLocation: countObject(timetableWithStaffByLocation),
        classTypesFromTimetable: classNames.size,
        teachersFromTimetableStaffOwner: teacherNames.size,
        rawBookingRows: bookingRows.length,
        dedupedBookingImportKeys: bookingImportKeys.size,
        bookingRowsWithoutEmailOrDate,
        bookingStatusCounts: countObject(bookingStatusCounts),
        paymentRows: paymentRows.length,
        paymentStatusCounts: countObject(paymentStatusCounts),
        paymentCurrencyStatus: countObject(paymentCurrencyStatus),
        paymentGrossMajor: {
          eur: Number(paymentGrossEur.toFixed(2)),
          gbp: Number(paymentGrossGbp.toFixed(2)),
        },
        paymentGrossMajorByCurrencyStatus: Object.fromEntries(
          [...paymentGrossByCurrencyStatus.entries()]
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([key, value]) => [key, Number(value.toFixed(2))]),
        ),
        entitlementRows: entitlementRows.length,
        activeCreditRows: activeCreditRows.length,
        activeCreditBalancesByClientLocation: activeCreditByClientLocation.size,
        activeCreditTotalRemainingSessions: [...activeCreditByClientLocation.values()].reduce((sum, value) => sum + value, 0),
        activePackageCreditRowsWithExpiry: activePackageCreditRowsWithExpiry.length,
        activePackageCreditRowsWithoutExpiry: activePackageCreditRowsWithoutExpiry.length,
        activePackageCreditSessionsWithExpiry: activePackageCreditRowsWithExpiry.reduce((sum, row) => sum + Number(row["Remaining Sessions"] || 0), 0),
        activePackageCreditSessionsWithoutExpiry: activePackageCreditRowsWithoutExpiry.reduce((sum, row) => sum + Number(row["Remaining Sessions"] || 0), 0),
        activePackageZeroPaymentCreditRows: activePackageZeroPaymentCreditRows.length,
        activePackageZeroPaymentCreditSessions: activePackageZeroPaymentCreditRows.reduce((sum, row) => sum + Number(row["Remaining Sessions"] || 0), 0),
        dashboardMembershipRows: dashboardMemberships.length,
        activeMembershipGrantRows: activeMembershipGrantRows.length,
        activeMembershipGrantRowsWithUsableCredits: membershipGrantRowsWithUsableCredits.length,
        activeMembershipIntervalCredits,
        activeMembershipUsableCredits,
        activeMembershipsWithoutExpiry: activeMembershipsWithoutExpiry.length,
        totalUsableCreditsAfterImport:
          [...activeCreditByClientLocation.values()].reduce((sum, value) => sum + value, 0) + activeMembershipUsableCredits,
        packageOnlyPaymentEvidenceRows: packageOnlyPaymentEvidenceRows.length,
        packageOnlyPaymentEvidenceGrossMajorByCurrency: {
          eur: Number(packageOnlyPaymentEvidenceRows.filter((row) => row.currency === "eur").reduce((sum, row) => sum + parseMoney(row["Amount Paid"] || row.Price || row.Amount || row.Charged), 0).toFixed(2)),
          gbp: Number(packageOnlyPaymentEvidenceRows.filter((row) => row.currency === "gbp").reduce((sum, row) => sum + parseMoney(row["Amount Paid"] || row.Price || row.Amount || row.Charged), 0).toFixed(2)),
        },
        stripeMappingRowsReady: stripeMappingRowsReady.length,
        stripeMappingsBySourceAccount: countObject(stripeMappingsBySourceAccount),
        manualPaginationRepairRows: manualPaginationRepairRows.length,
      },
      plannedReplacement,
      blockers,
      warnings: [
        ...(currentClientsNotInFreshSource.length
          ? [`${currentClientsNotInFreshSource.length} current prod clients are not present in the fresh source email set; dry-run keeps them for manual review instead of deleting.`]
          : ["All current prod clients are present in the fresh source email set after dashboard profile and manual pagination-repair sources."]),
        `${crossLocationClients.length} clients appear in both source locations and require location-scoped credits/payments/Stripe mappings.`,
        APPLY
          ? "Apply requested; the importer writes a local backup before replacing source-backed Reformed records."
          : "Apply path is available but not running; use --apply --replace-existing only after reviewing this dry-run.",
        "No customer emails, SMS, push notifications, Stripe charges, Stripe subscriptions, or password resets are triggered by this dry-run.",
        ...(packageOnlyPaymentEvidenceRows.length
          ? [`${packageOnlyPaymentEvidenceRows.length} paid package rows have no matching payment export row and must be imported/reconciled from package source evidence so revenue and credits are not missed.`]
          : []),
        `${activePackageZeroPaymentCreditRows.length} active package credit rows have amount paid 0; user approved importing these as usable source-backed credits with payment amount 0 and no Stripe charge.`,
        `${activePackageCreditRowsWithoutExpiry.length} active package credit rows have no source expiry; user approved importing source no-expiry package credits with expiresAt null.`,
        `${activeMembershipGrantRows.length} active membership interval grant rows found in dashboard services; ${activeMembershipUsableCredits} usable membership credits should be imported with interval expiry.`,
      ],
    }

    mkdirSync(dryRunRoot, { recursive: true })
    writeFileSync(path.join(dryRunRoot, "prod-import-dry-run.json"), `${JSON.stringify(summary, null, 2)}\n`)
    writeCsv(
      path.join(dryRunRoot, "new-source-clients-not-current.csv"),
      newSourceClients.map((client) => ({
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        sourceAccounts: [...client.sourceAccounts].sort().join("|"),
        sourceLocations: [...client.sourceLocations].sort().join("|"),
        legitfitIds: [...client.legitfitIds].sort().join("|"),
      })),
      ["email", "firstName", "lastName", "sourceAccounts", "sourceLocations", "legitfitIds"],
    )
    writeCsv(
      path.join(dryRunRoot, "current-clients-not-in-fresh-source.csv"),
      currentClientsNotInFreshSource.map((client) => ({
        clientId: client.id,
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        isActive: String(client.isActive),
      })),
      ["clientId", "email", "firstName", "lastName", "isActive"],
    )
    writeCsv(
      path.join(dryRunRoot, "not-importable-source-clients.csv"),
      notImportableClients.map((client) => ({
        keyHash: hash(client.key),
        firstName: client.firstName,
        lastName: client.lastName,
        sourceAccounts: [...client.sourceAccounts].sort().join("|"),
        sourceLocations: [...client.sourceLocations].sort().join("|"),
        legitfitIds: [...client.legitfitIds].sort().join("|"),
      })),
      ["keyHash", "firstName", "lastName", "sourceAccounts", "sourceLocations", "legitfitIds"],
    )
    writeCsv(
      path.join(dryRunRoot, "package-only-payment-evidence.csv"),
      packageOnlyPaymentEvidenceRows.map((row) => ({
        account: row.account,
        location: row.location,
        currency: row.currency,
        clientEmail: normalizeEmail(row["Client Email"]),
        clientName: row["Client Name"],
        packageName: row["Package Name"],
        status: row.Status,
        packageStart: row["Package Start"],
        packageEnd: row["Package End"],
        amountPaid: row["Amount Paid"] || row.Price || row.Amount || row.Charged,
        remainingSessions: row["Remaining Sessions"],
        assignedBy: row["Assigned By"],
        sourceFile: row.file,
        sourceRow: row.__rowNumber,
      })),
      ["account", "location", "currency", "clientEmail", "clientName", "packageName", "status", "packageStart", "packageEnd", "amountPaid", "remainingSessions", "assignedBy", "sourceFile", "sourceRow"],
    )
    writeCsv(
      path.join(dryRunRoot, "zero-payment-active-package-credits.csv"),
      activePackageZeroPaymentCreditRows.map((row) => ({
        account: row.account,
        location: row.location,
        currency: row.currency,
        clientEmail: normalizeEmail(row["Client Email"]),
        clientName: row["Client Name"],
        packageName: row["Package Name"],
        status: row.Status,
        packageStart: row["Package Start"],
        packageEnd: row["Package End"],
        amountPaid: row["Amount Paid"],
        remainingSessions: row["Remaining Sessions"],
        assignedBy: row["Assigned By"],
        sourceFile: row.file,
        sourceRow: row.__rowNumber,
        importDecision: "Import as usable source-backed credits with payment amount 0; do not create a Stripe charge.",
      })),
      ["account", "location", "currency", "clientEmail", "clientName", "packageName", "status", "packageStart", "packageEnd", "amountPaid", "remainingSessions", "assignedBy", "sourceFile", "sourceRow", "importDecision"],
    )
    writeCsv(
      path.join(dryRunRoot, "membership-credit-grants-to-import.csv"),
      activeMembershipGrantRows.map((membership) => ({
        account: membership.account,
        location: membership.location,
        currency: membership.currency,
        clientEmail: membership.clientEmail,
        clientName: membership.clientName,
        membershipName: membership.membershipName,
        status: membership.status,
        sessionLimit: membership.sessionLimit,
        remainingSessions: membership.remainingSessions,
        usedSessionsInInterval: Math.max(0, membership.sessionLimit - membership.remainingSessions),
        billingInterval: membership.billingInterval,
        startDate: membership.startDate,
        endDate: membership.endDate,
        renewalDate: membership.renewalDate,
        sessionsRefresh: membership.sessionsRefresh,
        priceMajor: membership.priceMajor.toFixed(2),
        sourceFile: membership.sourceFile,
        importDecision:
          membership.remainingSessions > 0
            ? "Import as current-interval MEMBERSHIP credit grant with expiry at end/renewal date."
            : "Import membership plan/interval record; grant has 0 usable remaining credits for current interval.",
      })),
      ["account", "location", "currency", "clientEmail", "clientName", "membershipName", "status", "sessionLimit", "remainingSessions", "usedSessionsInInterval", "billingInterval", "startDate", "endDate", "renewalDate", "sessionsRefresh", "priceMajor", "sourceFile", "importDecision"],
    )

    const md = [
      "# Reformed Final Production Import Dry Run",
      "",
      `Generated: ${summary.generatedAt}`,
      "",
      "## Safety",
      "",
      "- No database writes were performed.",
      APPLY ? "- Apply mode requested; prod writes run only after the local backup is written." : "- No database writes were performed.",
      "- No customer emails, SMS, push notifications, Stripe charges, subscriptions, or password resets are triggered.",
      "",
      "## Current Prod Counts",
      "",
      ...Object.entries(summary.currentProdCounts).map(([key, value]) => `- ${key}: ${value}`),
      "",
      "## Fresh Source Counts",
      "",
      `- Combined source clients: ${summary.sourceCounts.combinedSourceClients}`,
      `- Importable clients with email: ${summary.sourceCounts.importableSourceClientsWithEmail}`,
      `- Existing source clients matched current by email: ${summary.sourceCounts.existingSourceClientsMatchedCurrentByEmail}`,
      `- New source clients not current by email: ${summary.sourceCounts.newSourceClientsNotCurrentByEmail}`,
      `- Current clients not in fresh source: ${summary.sourceCounts.currentClientsNotInFreshSource}`,
      `- Cross-location clients: ${summary.sourceCounts.crossLocationClients}`,
      `- Timetable events: ${summary.sourceCounts.timetableEvents}`,
      `- Deduped booking import keys: ${summary.sourceCounts.dedupedBookingImportKeys}`,
      `- Payments: ${summary.sourceCounts.paymentRows}`,
      `- Package-only payment evidence rows: ${summary.sourceCounts.packageOnlyPaymentEvidenceRows}`,
      `- Booking plans/entitlements: ${summary.sourceCounts.entitlementRows}`,
      `- Active package credit balances by client/location: ${summary.sourceCounts.activeCreditBalancesByClientLocation}`,
      `- Active package credit total remaining sessions: ${summary.sourceCounts.activeCreditTotalRemainingSessions}`,
      `- Active membership credit grant rows: ${summary.sourceCounts.activeMembershipGrantRows}`,
      `- Active membership usable credits: ${summary.sourceCounts.activeMembershipUsableCredits}`,
      `- Total usable credits after import: ${summary.sourceCounts.totalUsableCreditsAfterImport}`,
      `- Stripe customer mappings ready: ${summary.sourceCounts.stripeMappingRowsReady}`,
      `- Manual pagination repair rows: ${summary.sourceCounts.manualPaginationRepairRows}`,
      "",
      "## Planned Replacement Strategy",
      "",
      `- Preserve: ${summary.plannedReplacement.preserve.join("; ")}`,
      `- Replace after backup: ${Object.entries(summary.plannedReplacement.replaceAfterBackup).map(([key, value]) => `${key}=${value}`).join(", ")}`,
      `- Create from fresh source: ${Object.entries(summary.plannedReplacement.createFromFreshSource).map(([key, value]) => `${key}=${value}`).join(", ")}`,
      "",
      "## Blockers",
      "",
      ...(blockers.length ? blockers.map((blocker) => `- ${blocker}`) : ["- None for dry-run review."]),
      "",
      "## Warnings",
      "",
      ...summary.warnings.map((warning) => `- ${warning}`),
      "",
      "## Files",
      "",
      `- ${path.join(dryRunRoot, "prod-import-dry-run.json")}`,
      `- ${path.join(dryRunRoot, "new-source-clients-not-current.csv")}`,
      `- ${path.join(dryRunRoot, "current-clients-not-in-fresh-source.csv")}`,
      `- ${path.join(dryRunRoot, "not-importable-source-clients.csv")}`,
      `- ${path.join(dryRunRoot, "package-only-payment-evidence.csv")}`,
      `- ${path.join(dryRunRoot, "zero-payment-active-package-credits.csv")}`,
      `- ${path.join(dryRunRoot, "membership-credit-grants-to-import.csv")}`,
      "",
    ].join("\n")
    writeFileSync(path.join(dryRunRoot, "README.md"), md)

    console.log(JSON.stringify(summary, null, 2))
    if (APPLY) {
      const applySummary = await applyFinalImport({
        prisma,
        current,
        sourceClients,
        rowsByType,
        dashboardMemberships,
        timetableEvents,
        stripeMappingRowsReady,
        blockers,
      })
      console.log(JSON.stringify(applySummary, null, 2))
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
