import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { PrismaClient } from "@prisma/client"

type LocationCode = "NI" | "IE"

const ROOT = process.cwd()
const APPLY = process.argv.includes("--apply")
const TARGET_PROD = process.argv.includes("--target-prod")
const TARGET_STAGING = process.argv.includes("--target-staging")
const SUBDOMAIN = process.env.REFORMED_SUBDOMAIN || "reformed"
const BACKUP_FILE = process.env.REFORMED_SOURCE_LOCATION_BACKUP_FILE || ""
const REPORT_DIR = path.join(ROOT, "imports", "reformed", "reports", "client-source-location-repair")
const REPORT_FILE = path.join(
  REPORT_DIR,
  `${TARGET_PROD ? "prod" : TARGET_STAGING ? "staging" : "default"}-${APPLY ? "apply" : "dry-run"}.json`
)
const MANUAL_REPAIR_FILE = path.join(ROOT, "imports", "reformed", "incoming", "final-2026-06-24", "manual", "pagination-repair-clients.csv")

const sourceIndexes: Record<LocationCode, { locationName: string; file: string }> = {
  NI: {
    locationName: "Enniskillen",
    file: path.join(
      ROOT,
      "imports",
      "reformed",
      "raw-dashboard",
      "2026-06-24T14-17-24-999Z",
      "ni",
      "full-capture",
      "clients-index.json"
    ),
  },
  IE: {
    locationName: "Donegal Town",
    file: path.join(
      ROOT,
      "imports",
      "reformed",
      "raw-dashboard",
      "2026-06-24T18-36-38-269Z",
      "ie",
      "full-capture",
      "clients-index.json"
    ),
  },
}

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) return
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match || process.env[match[1]]) continue
    let value = match[2].trim()
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    process.env[match[1]] = value
  }
}

loadEnvFile(path.join(ROOT, ".env.local"))
loadEnvFile(path.join(ROOT, ".env"))

if (TARGET_PROD && TARGET_STAGING) {
  throw new Error("Choose one target: --target-prod or --target-staging")
}

if (TARGET_PROD) {
  process.env.DATABASE_URL = process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL || process.env.DATABASE_URL
  process.env.DIRECT_URL = process.env.SUPABASE_PROD_DIRECT_URL || process.env.DIRECT_URL
}

if (TARGET_STAGING) {
  process.env.DATABASE_URL = process.env.SUPABASE_STAGING_DIRECT_URL || process.env.SUPABASE_STAGING_DATABASE_URL || process.env.DATABASE_URL
  process.env.DIRECT_URL = process.env.SUPABASE_STAGING_DIRECT_URL || process.env.DIRECT_URL
}

if (APPLY && !TARGET_PROD && !TARGET_STAGING) {
  throw new Error("Refusing to apply without --target-prod or --target-staging")
}

if (APPLY && (!BACKUP_FILE || !existsSync(BACKUP_FILE))) {
  throw new Error("Refusing to apply without REFORMED_SOURCE_LOCATION_BACKUP_FILE pointing at an existing database backup.")
}

const prisma = new PrismaClient()

function idFor(prefix: string, value: string) {
  return `${prefix}_${createHash("sha256").update(value).digest("hex").slice(0, 22)}`
}

function normalizeEmail(value: unknown) {
  return String(value || "").trim().toLowerCase()
}

function parseCsv(text: string) {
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
  const headers = (rows.shift() || []).map((header) => header.replace(/^\uFEFF/, "").trim())
  return rows
    .filter((cells) => cells.some((cell) => cell.trim()))
    .map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] || ""])))
}

function readSourceClients() {
  const sourceClientsByLocation = new Map<LocationCode, Array<{ sourceId: string; identifiers: string[] }>>()
  const sourceCounts: Record<LocationCode, number> = { NI: 0, IE: 0 }
  for (const [locationCode, source] of Object.entries(sourceIndexes) as Array<[LocationCode, typeof sourceIndexes[LocationCode]]>) {
    if (!existsSync(source.file)) throw new Error(`Missing source index ${source.file}`)
    const parsed = JSON.parse(readFileSync(source.file, "utf8"))
    const sourceClients: Array<{ sourceId: string; identifiers: string[] }> = []
    for (const client of parsed.clients || []) {
      const identifiers = new Set<string>()
      const email = normalizeEmail(client.email)
      const sourceId = String(client._id || client.id || "").trim()
      if (email) identifiers.add(email)
      if (sourceId) identifiers.add(`removed+${sourceId.toLowerCase()}@legitfit.com`)
      if (identifiers.size) {
        sourceClients.push({ sourceId, identifiers: Array.from(identifiers) })
      }
    }
    sourceClientsByLocation.set(locationCode, sourceClients)
    sourceCounts[locationCode] = sourceClients.length
  }
  if (existsSync(MANUAL_REPAIR_FILE)) {
    for (const row of parseCsv(readFileSync(MANUAL_REPAIR_FILE, "utf8"))) {
      const locationCode = String(row.location || "").toUpperCase() as LocationCode
      if (locationCode !== "NI" && locationCode !== "IE") continue
      const identifiers = new Set<string>()
      const email = normalizeEmail(row.email)
      const sourceId = String(row.legitfitId || "").trim()
      if (email) identifiers.add(email)
      if (sourceId) identifiers.add(`removed+${sourceId.toLowerCase()}@legitfit.com`)
      if (!identifiers.size) continue
      const rows = sourceClientsByLocation.get(locationCode) || []
      rows.push({ sourceId, identifiers: Array.from(identifiers) })
      sourceClientsByLocation.set(locationCode, rows)
      sourceCounts[locationCode] = (sourceCounts[locationCode] || 0) + 1
    }
  }
  return { sourceClientsByLocation, sourceCounts }
}

async function main() {
  const studio = await prisma.studio.findUnique({
    where: { subdomain: SUBDOMAIN },
    select: { id: true, name: true, locationScopedCreditsEnabled: true },
  })
  if (!studio) throw new Error(`Studio not found for subdomain ${SUBDOMAIN}`)

  const locations = await prisma.location.findMany({
    where: { studioId: studio.id },
    select: { id: true, name: true },
  })
  const locationByCode = new Map<LocationCode, { id: string; name: string }>()
  for (const [locationCode, source] of Object.entries(sourceIndexes) as Array<[LocationCode, typeof sourceIndexes[LocationCode]]>) {
    const location = locations.find((candidate) => candidate.name === source.locationName)
    if (!location) throw new Error(`Location not found: ${source.locationName}`)
    locationByCode.set(locationCode, location)
  }

  const { sourceClientsByLocation, sourceCounts } = readSourceClients()
  const clients = await prisma.client.findMany({
    where: { studioId: studio.id },
    select: { id: true, email: true },
  })
  const clientByEmail = new Map(clients.map((client) => [client.email.toLowerCase(), client]))
  const existingBalances = await prisma.clientLocationCreditBalance.findMany({
    where: { studioId: studio.id },
    select: { clientId: true, locationId: true },
  })
  const existingBalanceKeys = new Set(existingBalances.map((balance) => `${balance.clientId}:${balance.locationId}`))

  const unmatchedSourceClients: Array<{ locationCode: LocationCode; sourceId: string; identifiers: string[] }> = []
  const toCreate: Array<{ clientId: string; locationId: string; locationCode: LocationCode; identifier: string }> = []
  for (const [locationCode, sourceClients] of sourceClientsByLocation.entries()) {
    const location = locationByCode.get(locationCode)!
    for (const sourceClient of sourceClients) {
      const matchedClients = sourceClient.identifiers
        .map((identifier) => ({ identifier, client: clientByEmail.get(identifier) }))
        .filter((match): match is { identifier: string; client: { id: string; email: string } } => Boolean(match.client))

      if (!matchedClients.length) {
        unmatchedSourceClients.push({ locationCode, ...sourceClient })
        continue
      }

      for (const match of matchedClients) {
        const key = `${match.client.id}:${location.id}`
        if (existingBalanceKeys.has(key)) continue
        toCreate.push({ clientId: match.client.id, locationId: location.id, locationCode, identifier: match.identifier })
        existingBalanceKeys.add(key)
      }
    }
  }

  if (APPLY) {
    await prisma.clientLocationCreditBalance.createMany({
      data: toCreate.map((row) => ({
        id: idFor("clcb", `${SUBDOMAIN}:source-location:${row.clientId}:${row.locationId}`),
        studioId: studio.id,
        clientId: row.clientId,
        locationId: row.locationId,
        credits: 0,
      })),
      skipDuplicates: true,
    })
  }

  const clientsWithoutLocationAfterRepair = await prisma.$queryRaw<Array<{ count: number }>>`
    WITH source_location AS (
      SELECT DISTINCT cb."clientId"
      FROM "ClientLocationCreditBalance" cb
      WHERE cb."studioId" = ${studio.id}
      UNION
      SELECT DISTINCT b."clientId"
      FROM "Booking" b
      WHERE b."studioId" = ${studio.id}
        AND b.status::text <> 'CANCELLED'
      UNION
      SELECT DISTINCT cbp."clientId"
      FROM "ClientBookingPlan" cbp
      WHERE cbp."studioId" = ${studio.id}
        AND cbp."locationId" IS NOT NULL
    )
    SELECT COUNT(*)::int AS count
    FROM "Client" c
    WHERE c."studioId" = ${studio.id}
      AND NOT EXISTS (SELECT 1 FROM source_location sl WHERE sl."clientId" = c.id)
  `

  const summary = {
    mode: APPLY ? "apply" : "dry-run",
    target: TARGET_PROD ? "prod" : TARGET_STAGING ? "staging" : "default",
    studio,
    sourceCounts,
    existingLocationCreditBalanceRows: existingBalances.length,
    sourceLocationRowsToCreate: toCreate.length,
    createdRows: APPLY ? toCreate.length : 0,
    toCreateByLocation: toCreate.reduce<Record<LocationCode, number>>((counts, row) => {
      counts[row.locationCode] = (counts[row.locationCode] || 0) + 1
      return counts
    }, { NI: 0, IE: 0 }),
    unmatchedSourceClientsCount: unmatchedSourceClients.length,
    unmatchedSourceClients: unmatchedSourceClients.slice(0, 50),
    estimatedClientsWithoutLocationAfterRepair: APPLY
      ? clientsWithoutLocationAfterRepair[0]?.count ?? null
      : Math.max(0, (clientsWithoutLocationAfterRepair[0]?.count ?? 0) - toCreate.length),
    notes: [
      "Creates zero-credit ClientLocationCreditBalance rows from authorised LegitFit account source indexes.",
      "Does not change client credit totals, bookings, payments, emails, passwords, or notifications.",
      "Clients present in both source accounts receive both source locations.",
    ],
  }

  mkdirSync(REPORT_DIR, { recursive: true })
  writeFileSync(REPORT_FILE, `${JSON.stringify(summary, null, 2)}\n`)
  console.log(JSON.stringify(summary, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
