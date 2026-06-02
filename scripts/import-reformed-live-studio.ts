import { createHash, randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import {
  BookingStatus,
  PaymentStatus,
  Prisma,
  PrismaClient,
  Role,
  StudioMigrationSource,
} from "@prisma/client"

const prisma = new PrismaClient()

const APPLY = process.argv.includes("--apply")
const UPDATE_EXISTING = process.argv.includes("--update-existing")
const SEED_PROVISIONAL_SCHEDULE = process.argv.includes("--seed-provisional-schedule")
const IMPORT_ROOT = path.join(process.cwd(), "imports", "reformed", "raw")
const REPORT_PATH = path.join(process.cwd(), "imports", "reformed", "reports", "live-import-dry-run.json")
const SUBDOMAIN = process.env.REFORMED_SUBDOMAIN || "reformed"
const OWNER_EMAIL = process.env.REFORMED_OWNER_EMAIL || "reformed.owner.sample@thecurrent.app"
const OWNER_PASSWORD = process.env.REFORMED_OWNER_PASSWORD || ""
const TEACHER_PASSWORD = process.env.REFORMED_TEACHER_PASSWORD || randomBytes(24).toString("base64url")
const CLIENT_PASSWORD_HASH = null

type LocationCode = "NI" | "IE"
type CsvRecord = { __rowNumber: number; [key: string]: string | number }

const bookingFiles = [
  { locationCode: "IE" as const, currency: "eur", file: "ie/bookings.csv" },
  { locationCode: "NI" as const, currency: "gbp", file: "ni/bookings_2024-01-01_to_2025-01-01.csv" },
  { locationCode: "NI" as const, currency: "gbp", file: "ni/bookings_2025-01-02_to_2026-01-01.csv" },
  { locationCode: "NI" as const, currency: "gbp", file: "ni/bookings_2026-01-02_to_2026-05-28.csv" },
]

const entitlementFiles = [
  { locationCode: "IE" as const, currency: "eur", kind: "packages" as const, file: "ie/packages.csv" },
  { locationCode: "IE" as const, currency: "eur", kind: "memberships" as const, file: "ie/memberships.csv" },
  { locationCode: "NI" as const, currency: "gbp", kind: "packages" as const, file: "ni/packages.csv" },
  { locationCode: "NI" as const, currency: "gbp", kind: "memberships" as const, file: "ni/memberships.csv" },
]

const paymentFiles = [
  { locationCode: "IE" as const, currency: "eur", file: "ie/all-payments_2026-01-01_to_2026-05-28.csv" },
  { locationCode: "NI" as const, currency: "gbp", file: "ni/all-payments_2024-01-01_to_2026-05-28.csv" },
]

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

const publicClassTypes = [
  { name: "Reformer Beginner", description: "Foundational reformer class for new and returning clients.", duration: 50, capacity: 10, price: 17 },
  { name: "Reformer Intermediate", description: "Progressive reformer class for established clients.", duration: 50, capacity: 10, price: 17 },
  { name: "Athletic Reformer", description: "Higher-intensity reformer class focused on strength and stamina.", duration: 50, capacity: 10, price: 17 },
  { name: "Men's Reformer", description: "Men-only reformer class.", duration: 50, capacity: 10, price: 17 },
]

const teachers = [
  { firstName: "Thomas", lastName: "McCaffery", specialties: ["Reformer Beginner", "Reformer Intermediate"] },
  { firstName: "Ultan", lastName: "Kelm", specialties: ["Men's Reformer", "Reformer Beginner"] },
  { firstName: "Hannah", lastName: "Ewing", specialties: ["Reformer Beginner", "Reformer Intermediate"] },
]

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

  const headers = (rows.shift() || []).map((header) => header.replace(/^\uFEFF/, "").trim())
  return rows
    .filter((cells) => cells.some((cell) => cell.trim().length > 0))
    .map((cells, rowIndex) => ({
      __rowNumber: rowIndex + 2,
      ...Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex] || ""])),
    }))
}

function readCsv(file: string) {
  return parseCsv(readFileSync(path.join(IMPORT_ROOT, file), "utf8"))
}

function idFor(prefix: string, value: string) {
  return `${prefix}_${createHash("sha256").update(value).digest("hex").slice(0, 22)}`
}

function normalizeEmail(value: unknown) {
  return String(value || "").trim().toLowerCase()
}

function normalizeName(value: unknown) {
  return String(value || "").trim().replace(/\s+/g, " ")
}

function splitName(fullName: unknown) {
  const parts = normalizeName(fullName).split(" ").filter(Boolean)
  if (parts.length === 0) return { firstName: "Unknown", lastName: "Client" }
  if (parts.length === 1) return { firstName: parts[0], lastName: "Client" }
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts.at(-1) || "Client" }
}

function parseMoney(value: unknown) {
  const text = String(value || "").trim()
  if (!text || text === "-") return 0
  const negative = text.startsWith("-") || /^\(.*\)$/.test(text)
  const parsed = Number.parseFloat(text.replace(/[^\d.]/g, ""))
  if (!Number.isFinite(parsed)) return 0
  return negative ? -parsed : parsed
}

function toMinor(value: unknown) {
  return Math.round(parseMoney(value) * 100)
}

function parseDate(value: unknown) {
  const text = String(value || "").trim()
  if (!text || text === "-") return null
  const slash = text.match(/^(\d{4})\/(\d{2})\/(\d{2})(?:\s+(\d{1,2}):(\d{2}))?/)
  if (slash) {
    return new Date(Number(slash[1]), Number(slash[2]) - 1, Number(slash[3]), Number(slash[4] || 12), Number(slash[5] || 0))
  }
  const monthNames: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  }
  const named = text.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{2,4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM))?/i)
  if (named) {
    const year = Number(named[3].length === 2 ? `20${named[3]}` : named[3])
    let hour = Number(named[4] || 12)
    const minute = Number(named[5] || 0)
    const meridiem = named[6]?.toUpperCase()
    if (meridiem === "PM" && hour < 12) hour += 12
    if (meridiem === "AM" && hour === 12) hour = 0
    return new Date(year, monthNames[named[2].slice(0, 3).toLowerCase()] ?? 0, Number(named[1]), hour, minute)
  }
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function normalizeSourceClassName(value: unknown) {
  const name = normalizeName(value)
  if (/men/i.test(name)) return "Men's Reformer"
  if (/athletic/i.test(name)) return "Athletic Reformer"
  if (/intermediate/i.test(name)) return "Reformer Intermediate"
  if (/beginner/i.test(name)) return "Reformer Beginner"
  return name || "Imported Class"
}

function bookingStatus(record: CsvRecord, startTime: Date) {
  const status = String(record.Status || "")
  if (/cancel/i.test(status)) return BookingStatus.CANCELLED
  if (startTime.getTime() < Date.now()) return BookingStatus.COMPLETED
  return BookingStatus.CONFIRMED
}

function bookingImportKey(row: CsvRecord & { locationCode: LocationCode }) {
  const email = normalizeEmail(row["Client Email"])
  const startTime = parseDate(row["Session Date"])
  if (!email || !startTime) return ""
  return `${row.locationCode}:${email}:${normalizeName(row.Session).toLowerCase()}:${startTime.toISOString()}`
}

function scoreBookingRow(row: CsvRecord) {
  const status = String(row.Status || "")
  const attended = /^yes$/i.test(String(row.Attended || "")) ? 2 : 0
  const active = /cancel/i.test(status) ? 0 : 10
  const bookingDate = parseDate(row["Booking Date"])?.getTime() || 0
  return active + attended + Math.min(bookingDate / 1_000_000_000_000, 9)
}

function dedupeBookingRows<T extends CsvRecord & { locationCode: LocationCode }>(rows: T[]) {
  const byKey = new Map<string, T>()
  let duplicateRows = 0

  for (const row of rows) {
    const key = bookingImportKey(row)
    if (!key) continue
    const current = byKey.get(key)
    if (!current) {
      byKey.set(key, row)
      continue
    }
    duplicateRows += 1
    if (scoreBookingRow(row) >= scoreBookingRow(current)) {
      byKey.set(key, row)
    }
  }

  return {
    rows: [...byKey.values()],
    duplicateRows,
  }
}

function paymentStatus(record: CsvRecord) {
  const status = String(record.Status || "")
  if (/refund/i.test(status)) return PaymentStatus.REFUNDED
  if (/fail/i.test(status)) return PaymentStatus.FAILED
  if (/paid/i.test(status)) return PaymentStatus.SUCCEEDED
  return PaymentStatus.PENDING
}

function reformedBookingFlowConfig() {
  return {
    normal: {
      enabledModes: ["single", "recurring", "pack"],
      defaultMode: "single",
      defaultSelection: { mode: "single", offerId: "single-drop-in" },
      singleOffers: [{ id: "single-drop-in", label: "Single Session", description: "Book one class.", pricingMode: "classPrice" }],
      subscriptionOffers: [],
      packOffers: [],
      locationOverrides: [
        {
          locationName: "Enniskillen",
          singleOffers: [{ id: "ni-single", label: "Single Class", description: "One Enniskillen class.", pricingMode: "fixedPrice", fixedPrice: 17 }],
          subscriptionOffers: [{ id: "ni-membership-8", label: "Membership · 8", description: "Eight classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 110 }],
          packOffers: [
            { id: "ni-pack-5", label: "5 Class Pass", description: "Five Enniskillen classes.", packSize: 5, discountPercent: 0, fixedPrice: 80, autoRenewEnabled: true },
            { id: "ni-pack-10", label: "10 Class Pass", description: "Ten Enniskillen classes.", packSize: 10, discountPercent: 0, fixedPrice: 150, autoRenewEnabled: true },
          ],
        },
        {
          locationName: "Donegal Town",
          singleOffers: [{ id: "ie-single", label: "Single Class", description: "One Donegal class.", pricingMode: "fixedPrice", fixedPrice: 21 }],
          subscriptionOffers: [
            { id: "ie-membership-4", label: "Membership · 4", description: "Four classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 70 },
            { id: "ie-membership-8", label: "Membership · 8", description: "Eight classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 140 },
            { id: "ie-membership-12", label: "Membership · 12", description: "Twelve classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 210 },
          ],
          packOffers: [
            { id: "ie-pack-5", label: "5 Class Pass", description: "Five Donegal classes.", packSize: 5, discountPercent: 0, fixedPrice: 100, autoRenewEnabled: true },
            { id: "ie-pack-10", label: "10 Class Pass", description: "Ten Donegal classes.", packSize: 10, discountPercent: 0, fixedPrice: 180, autoRenewEnabled: true },
          ],
        },
      ],
    },
    vault: { enabled: false, headline: "", subheadline: "", showSubscriptionPlans: false, showBundles: false, showCourses: false },
  }
}

type LatestWeekScheduleTemplate = {
  locationCode: LocationCode
  weekday: number
  hour: number
  minute: number
  sourceSessionName: string
  className: string
}

function buildLatestWeekScheduleTemplates(rows: Array<CsvRecord & { locationCode: LocationCode }>) {
  const datedRows = rows
    .map((row) => ({ row, startTime: parseDate(row["Session Date"]) }))
    .filter((item): item is { row: CsvRecord & { locationCode: LocationCode }; startTime: Date } => Boolean(item.startTime))
  const latestStartTime = datedRows.reduce<Date | null>(
    (latest, item) => (!latest || item.startTime > latest ? item.startTime : latest),
    null
  )
  if (!latestStartTime) return []

  const windowStart = new Date(latestStartTime)
  windowStart.setDate(windowStart.getDate() - 6)
  windowStart.setHours(0, 0, 0, 0)

  const byTemplate = new Map<string, LatestWeekScheduleTemplate>()
  for (const item of datedRows) {
    if (item.startTime < windowStart || item.startTime > latestStartTime) continue
    const sourceSessionName = normalizeName(item.row.Session)
    const key = `${item.row.locationCode}:${item.startTime.getDay()}:${item.startTime.getHours()}:${item.startTime.getMinutes()}:${sourceSessionName.toLowerCase()}`
    if (!byTemplate.has(key)) {
      byTemplate.set(key, {
        locationCode: item.row.locationCode,
        weekday: item.startTime.getDay(),
        hour: item.startTime.getHours(),
        minute: item.startTime.getMinutes(),
        sourceSessionName,
        className: normalizeSourceClassName(item.row.Session),
      })
    }
  }

  return [...byTemplate.values()].sort(
    (a, b) =>
      a.weekday - b.weekday ||
      a.hour - b.hour ||
      a.minute - b.minute ||
      a.locationCode.localeCompare(b.locationCode) ||
      a.className.localeCompare(b.className)
  )
}

function nextDateForTemplate(baseDate: Date, template: LatestWeekScheduleTemplate, weekOffset: number) {
  const date = new Date(baseDate)
  const dayOffset = (template.weekday - date.getDay() + 7) % 7
  date.setDate(date.getDate() + dayOffset + weekOffset * 7)
  date.setHours(template.hour, template.minute, 0, 0)
  return date
}

async function main() {
  if (APPLY && !OWNER_PASSWORD) {
    throw new Error("Set REFORMED_OWNER_PASSWORD before running with --apply")
  }

  const clientByEmail = new Map<string, { email: string; firstName: string; lastName: string; locations: Set<LocationCode> }>()
  const classNames = new Set(publicClassTypes.map((classType) => classType.name))
  const sessionKeys = new Set<string>()
  const bookingRows: Array<CsvRecord & { file: string; locationCode: LocationCode; currency: string }> = []
  const entitlementRows: Array<CsvRecord & { file: string; locationCode: LocationCode; currency: string; kind: "packages" | "memberships" }> = []
  const paymentRows: Array<CsvRecord & { file: string; locationCode: LocationCode; currency: string }> = []
  const warnings: string[] = []

  for (const source of bookingFiles) {
    for (const row of readCsv(source.file)) {
      const email = normalizeEmail(row["Client Email"])
      if (email) {
        const name = splitName(row["Client Name"])
        const client = clientByEmail.get(email) || { email, ...name, locations: new Set<LocationCode>() }
        client.locations.add(source.locationCode)
        clientByEmail.set(email, client)
      }
      classNames.add(normalizeSourceClassName(row.Session))
      const date = parseDate(row["Session Date"])
      if (date) sessionKeys.add(`${source.locationCode}|${normalizeName(row.Session)}|${date.toISOString()}`)
      bookingRows.push({ ...row, ...source })
    }
  }

  for (const source of entitlementFiles) {
    for (const row of readCsv(source.file)) {
      const email = normalizeEmail(row["Client Email"])
      if (email) {
        const name = splitName(row["Client Name"])
        const client = clientByEmail.get(email) || { email, ...name, locations: new Set<LocationCode>() }
        client.locations.add(source.locationCode)
        clientByEmail.set(email, client)
      }
      entitlementRows.push({ ...row, ...source })
    }
  }

  for (const source of paymentFiles) {
    for (const row of readCsv(source.file)) {
      const email = normalizeEmail(row["Client Email"])
      if (email) {
        const firstName = normalizeName(row["Client First Name"])
        const lastName = normalizeName(row["Client Last Name"])
        const client = clientByEmail.get(email) || {
          email,
          firstName: firstName || "Unknown",
          lastName: lastName || "Client",
          locations: new Set<LocationCode>(),
        }
        client.locations.add(source.locationCode)
        clientByEmail.set(email, client)
      } else {
        warnings.push(`${source.file}:${row.__rowNumber} payment skipped from client attribution because Client Email is blank`)
      }
      paymentRows.push({ ...row, ...source })
    }
  }

  const dedupedBookings = dedupeBookingRows(bookingRows)
  const importBookingRows = dedupedBookings.rows
  const latestWeekScheduleTemplates = buildLatestWeekScheduleTemplates(importBookingRows)
  const assignedTeacherRows = bookingRows.filter((row) => {
    const assignedBy = normalizeName(row["Assigned By"])
    return assignedBy && assignedBy !== "_"
  }).length
  if (assignedTeacherRows < bookingRows.length) {
    warnings.push(
      `Booking exports include usable teacher assignment for ${assignedTeacherRows} of ${bookingRows.length} rows; historical teacher allocation requires manual/source confirmation.`
    )
  }

  const activeCreditRows = entitlementRows.filter((row) => row.kind === "packages" && /^active$/i.test(String(row.Status || "")) && Number(row["Remaining Sessions"] || 0) > 0)
  const dryRun = {
    apply: APPLY,
    subdomain: SUBDOMAIN,
    ownerEmail: OWNER_EMAIL,
    seedProvisionalSchedule: SEED_PROVISIONAL_SCHEDULE,
    counts: {
      clients: clientByEmail.size,
      locations: Object.keys(locationDefinitions).length,
      teachers: teachers.length,
      classTypes: classNames.size,
      classSessions: sessionKeys.size,
      rawBookingRows: bookingRows.length,
      importBookingRows: importBookingRows.length,
      duplicateBookingRowsCollapsed: dedupedBookings.duplicateRows,
      payments: paymentRows.length,
      entitlements: entitlementRows.length,
      activePackageCreditRows: activeCreditRows.length,
      latestWeekScheduleTemplates: latestWeekScheduleTemplates.length,
      provisionalScheduleSessions: SEED_PROVISIONAL_SCHEDULE ? latestWeekScheduleTemplates.length * 4 : 0,
    },
    warnings,
    notes: [
      "No customer email/SMS/push notifications are sent; this script writes directly through Prisma.",
      "Historical payment rows do not include Stripe customer IDs, so ClientStripeCustomer mappings are intentionally not created in this import.",
      "Active package remaining sessions are imported into location-scoped balances. Active membership billing will be finalized during the later Stripe transfer import.",
      "Duplicate booking rows are collapsed to one booking per client/class session because the CURRENT booking model prevents duplicate client bookings for the same class.",
      "Use --seed-provisional-schedule during the dry-run apply only if Tomas needs upcoming classes to test before the final LegitFit export. Those classes are generated from the latest exported week and must be manually verified.",
    ],
  }

  writeFileSync(REPORT_PATH, `${JSON.stringify(dryRun, null, 2)}\n`)
  console.log(JSON.stringify(dryRun, null, 2))
  if (!APPLY) return

  const existingStudio = await prisma.studio.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } })
  if (existingStudio && !UPDATE_EXISTING) {
    throw new Error(`Studio ${SUBDOMAIN} already exists. Re-run with --update-existing after reviewing existing production data.`)
  }

  const ownerHash = await bcrypt.hash(OWNER_PASSWORD, 10)
  const teacherHash = await bcrypt.hash(TEACHER_PASSWORD, 10)
  const studioId = existingStudio?.id || idFor("studio", SUBDOMAIN)
  const ownerId = idFor("user", `${SUBDOMAIN}:owner:${OWNER_EMAIL}`)

  await prisma.user.upsert({
    where: { email: OWNER_EMAIL },
    update: { password: ownerHash, firstName: "Reformed", lastName: "Owner", role: Role.OWNER },
    create: { id: ownerId, email: OWNER_EMAIL, password: ownerHash, firstName: "Reformed", lastName: "Owner", role: Role.OWNER },
  })

  await prisma.studio.upsert({
    where: { subdomain: SUBDOMAIN },
    update: {
      name: "Reformed",
      ownerId,
      primaryColor: "#111111",
      stripeCurrency: "gbp",
      country: "UK",
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
      timezone: "Europe/London",
    },
    create: {
      id: studioId,
      name: "Reformed",
      subdomain: SUBDOMAIN,
      ownerId,
      primaryColor: "#111111",
      stripeCurrency: "gbp",
      country: "UK",
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
      timezone: "Europe/London",
      onboardingConfig: {
        create: {
          sourceSystem: StudioMigrationSource.OTHER,
          sourceLabel: "LegitFit",
          exportReceived: true,
          importValidated: true,
          notes: "Initial Reformed dry-run/live migration import from LegitFit CSV exports. Stripe subscription transfer pending.",
        },
      },
    },
  })

  await prisma.studioAppConfig.upsert({
    where: { studioId },
    update: { bookingFlowConfig: reformedBookingFlowConfig() as Prisma.InputJsonValue },
    create: { studioId, appDisplayName: "Reformed", supportEmail: "info@reformedpilates.co", bookingFlowConfig: reformedBookingFlowConfig() as Prisma.InputJsonValue },
  })

  const locationIdByCode = new Map<LocationCode, string>()
  for (const [code, location] of Object.entries(locationDefinitions) as Array<[LocationCode, typeof locationDefinitions[LocationCode]]>) {
    const id = idFor("loc", `${SUBDOMAIN}:${code}`)
    locationIdByCode.set(code, id)
    await prisma.location.upsert({
      where: { id },
      update: { ...location, studioId },
      create: { id, ...location, studioId },
    })
  }

  const teacherIds: string[] = []
  const teacherIdByName = new Map<string, string>()
  for (const teacher of teachers) {
    const email = `${teacher.firstName}.${teacher.lastName}`.toLowerCase().replace(/[^a-z0-9]+/g, ".") + `@${SUBDOMAIN}.studio.local`
    const userId = idFor("user", `${SUBDOMAIN}:teacher:${email}`)
    const teacherId = idFor("teacher", `${SUBDOMAIN}:teacher:${email}`)
    await prisma.user.upsert({
      where: { email },
      update: { password: teacherHash, firstName: teacher.firstName, lastName: teacher.lastName, role: Role.TEACHER },
      create: { id: userId, email, password: teacherHash, firstName: teacher.firstName, lastName: teacher.lastName, role: Role.TEACHER },
    })
    await prisma.teacher.upsert({
      where: { id: teacherId },
      update: { userId, studioId, specialties: teacher.specialties },
      create: { id: teacherId, userId, studioId, specialties: teacher.specialties },
    })
    teacherIds.push(teacherId)
    teacherIdByName.set(`${teacher.firstName} ${teacher.lastName}`.toLowerCase(), teacherId)
  }
  const defaultTeacherId = teacherIds[0]
  const resolveTeacherIdForBookingRow = (row: CsvRecord) => {
    const assignedBy = normalizeName(row["Assigned By"])
    if (!assignedBy || assignedBy === "_") return defaultTeacherId
    return teacherIdByName.get(assignedBy.toLowerCase()) || defaultTeacherId
  }
  const teacherIdForName = (name: string) => teacherIdByName.get(name.toLowerCase()) || defaultTeacherId
  const resolveTeacherIdForProvisionalTemplate = (template: LatestWeekScheduleTemplate) => {
    if (/men/i.test(template.sourceSessionName)) return teacherIdForName("Ultan Kelm")
    if (/athletic/i.test(template.sourceSessionName)) return teacherIdForName("Thomas McCaffery")
    if (template.locationCode === "IE") return teacherIdForName("Hannah Ewing")

    const rotation = ["Thomas McCaffery", "Hannah Ewing", "Ultan Kelm"]
    const index = (template.weekday + template.hour + template.minute) % rotation.length
    return teacherIdForName(rotation[index])
  }

  const classTypeIdByName = new Map<string, string>()
  for (const name of [...classNames].sort()) {
    const publicDefinition = publicClassTypes.find((entry) => entry.name === name)
    const id = idFor("class", `${SUBDOMAIN}:${name}`)
    classTypeIdByName.set(name, id)
    await prisma.classType.upsert({
      where: { id },
      update: {
        name,
        description: publicDefinition?.description || "Imported historical Reformed class.",
        duration: publicDefinition?.duration || 50,
        capacity: publicDefinition?.capacity || 10,
        price: publicDefinition?.price || 17,
        studioId,
      },
      create: {
        id,
        name,
        description: publicDefinition?.description || "Imported historical Reformed class.",
        duration: publicDefinition?.duration || 50,
        capacity: publicDefinition?.capacity || 10,
        price: publicDefinition?.price || 17,
        studioId,
      },
    })
  }

  for (const client of clientByEmail.values()) {
    await prisma.client.upsert({
      where: { email_studioId: { email: client.email, studioId } },
      update: { firstName: client.firstName, lastName: client.lastName, isActive: true },
      create: {
        id: idFor("client", `${SUBDOMAIN}:${client.email}`),
        email: client.email,
        password: CLIENT_PASSWORD_HASH,
        firstName: client.firstName,
        lastName: client.lastName,
        studioId,
        isActive: true,
        marketingEmailOptIn: false,
        marketingSmsOptIn: false,
      },
    })
  }

  const clientIdByEmail = new Map((await prisma.client.findMany({ where: { studioId }, select: { id: true, email: true } })).map((client) => [client.email.toLowerCase(), client.id]))

  const seenSessions = new Set<string>()
  for (const row of importBookingRows) {
    const startTime = parseDate(row["Session Date"])
    if (!startTime) continue
    const className = normalizeSourceClassName(row.Session)
    const locationId = locationIdByCode.get(row.locationCode)!
    const sourceSessionName = normalizeName(row.Session)
    const sessionId = idFor("session", `${SUBDOMAIN}:${row.locationCode}:${sourceSessionName}:${startTime.toISOString()}`)
    if (seenSessions.has(sessionId)) continue
    seenSessions.add(sessionId)
    const endTime = new Date(startTime.getTime() + 50 * 60 * 1000)
    const teacherId = resolveTeacherIdForBookingRow(row)
    await prisma.classSession.upsert({
      where: { id: sessionId },
      update: { startTime, endTime, studioId, classTypeId: classTypeIdByName.get(className)!, teacherId, locationId },
      create: {
        id: sessionId,
        startTime,
        endTime,
        timezone: locationDefinitions[row.locationCode].timezone,
        capacity: 10,
        notes: "Imported from LegitFit booking export.",
        studioId,
        classTypeId: classTypeIdByName.get(className)!,
        teacherId,
        locationId,
      },
    })
  }

  if (SEED_PROVISIONAL_SCHEDULE) {
    const baseDate = new Date()
    baseDate.setDate(baseDate.getDate() + 1)
    baseDate.setHours(0, 0, 0, 0)

    for (let weekOffset = 0; weekOffset < 4; weekOffset += 1) {
      for (const template of latestWeekScheduleTemplates) {
        const startTime = nextDateForTemplate(baseDate, template, weekOffset)
        if (startTime.getTime() <= Date.now()) continue
        const endTime = new Date(startTime.getTime() + 50 * 60 * 1000)
        const locationId = locationIdByCode.get(template.locationCode)!
        const sessionId = idFor(
          "session",
          `${SUBDOMAIN}:provisional:${template.locationCode}:${template.sourceSessionName}:${startTime.toISOString()}`
        )
        await prisma.classSession.upsert({
          where: { id: sessionId },
          update: {
            startTime,
            endTime,
            studioId,
            classTypeId: classTypeIdByName.get(template.className)!,
            teacherId: resolveTeacherIdForProvisionalTemplate(template),
            locationId,
          },
          create: {
            id: sessionId,
            startTime,
            endTime,
            timezone: locationDefinitions[template.locationCode].timezone,
            capacity: 10,
            notes: "Provisional dry-run timetable generated from the latest LegitFit export week. Verify teacher allocation before final cutover.",
            recurringGroupId: "reformed-provisional-dry-run",
            studioId,
            classTypeId: classTypeIdByName.get(template.className)!,
            teacherId: resolveTeacherIdForProvisionalTemplate(template),
            locationId,
          },
        })
      }
    }
  }

  for (const row of paymentRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const status = paymentStatus(row)
    const paymentDate = parseDate(row["Payment Date"]) || new Date()
    const paymentId = idFor("payment", `${SUBDOMAIN}:${row.file}:${row.__rowNumber}:${email}`)
    await prisma.payment.upsert({
      where: { id: paymentId },
      update: {
        amount: toMinor(row.Charged),
        netAmount: toMinor(row.Received),
        currency: row.currency,
        status,
        description: `LegitFit ${row.Type || "Payment"}: ${row.Product || "Unknown product"} (${locationDefinitions[row.locationCode].name})`,
        refundedAmount: status === PaymentStatus.REFUNDED ? toMinor(row.Charged) : null,
        refundedAt: status === PaymentStatus.REFUNDED ? paymentDate : null,
      },
      create: {
        id: paymentId,
        amount: toMinor(row.Charged),
        netAmount: toMinor(row.Received),
        currency: row.currency,
        status,
        description: `LegitFit ${row.Type || "Payment"}: ${row.Product || "Unknown product"} (${locationDefinitions[row.locationCode].name})`,
        refundedAmount: status === PaymentStatus.REFUNDED ? toMinor(row.Charged) : null,
        refundedAt: status === PaymentStatus.REFUNDED ? paymentDate : null,
        studioId,
        clientId,
        createdAt: paymentDate,
        updatedAt: paymentDate,
      },
    })
  }

  for (const row of entitlementRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const productName = String(row["Package Name"] || row["Membership Name"] || "Imported entitlement")
    const planId = idFor("plan", `${SUBDOMAIN}:${row.file}:${row.__rowNumber}:${email}`)
    await prisma.clientBookingPlan.upsert({
      where: { id: planId },
      update: {
        kind: row.kind === "packages" ? "package" : "membership",
        status: /^active$/i.test(String(row.Status || "")) ? "active" : /^pending/i.test(String(row.Status || "")) ? "pending_transfer" : "expired",
        title: productName,
        currency: row.currency,
        pricePerCycle: parseMoney(row["Amount Paid"]) || null,
        nextChargeAt: parseDate(row["Next Billing"]),
        locationId: locationIdByCode.get(row.locationCode),
        locationName: locationDefinitions[row.locationCode].name,
      },
      create: {
        id: planId,
        studioId,
        clientId,
        kind: row.kind === "packages" ? "package" : "membership",
        status: /^active$/i.test(String(row.Status || "")) ? "active" : /^pending/i.test(String(row.Status || "")) ? "pending_transfer" : "expired",
        title: productName,
        description: `Imported from LegitFit ${row.kind}. Stripe transfer pending where applicable.`,
        autoRenew: row.kind === "memberships",
        creditsPerRenewal: row.kind === "packages" ? Number(row["Remaining Sessions"] || 0) || null : null,
        pricePerCycle: parseMoney(row["Amount Paid"]) || null,
        currency: row.currency,
        nextChargeAt: parseDate(row["Next Billing"]),
        locationId: locationIdByCode.get(row.locationCode),
        locationName: locationDefinitions[row.locationCode].name,
      },
    })
  }

  const creditTotals = new Map<string, {
    clientId: string
    locationId: string
    amount: number
    rows: Array<{ file: string; row: number; productName: string }>
  }>()
  for (const row of activeCreditRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const amount = Number(row["Remaining Sessions"] || 0) || 0
    if (amount <= 0) continue
    const locationId = locationIdByCode.get(row.locationCode)!
    const key = `${clientId}:${locationId}`
    const current = creditTotals.get(key) || { clientId, locationId, amount: 0, rows: [] }
    current.amount += amount
    current.rows.push({ file: String(row.file), row: row.__rowNumber, productName: String(row["Package Name"] || "") })
    creditTotals.set(key, current)
  }

  for (const creditTotal of creditTotals.values()) {
    const balance = await prisma.clientLocationCreditBalance.upsert({
      where: { clientId_locationId: { clientId: creditTotal.clientId, locationId: creditTotal.locationId } },
      update: { credits: creditTotal.amount },
      create: { studioId, clientId: creditTotal.clientId, locationId: creditTotal.locationId, credits: creditTotal.amount },
      select: { credits: true },
    })
    await prisma.clientCreditLedger.upsert({
      where: { id: idFor("ledger", `${SUBDOMAIN}:credit:${creditTotal.clientId}:${creditTotal.locationId}`) },
      update: {},
      create: {
        id: idFor("ledger", `${SUBDOMAIN}:credit:${creditTotal.clientId}:${creditTotal.locationId}`),
        studioId,
        clientId: creditTotal.clientId,
        locationId: creditTotal.locationId,
        delta: creditTotal.amount,
        balanceAfter: balance.credits,
        reason: "migration_import",
        source: "legitfit",
        metadata: { sourceRows: creditTotal.rows } as Prisma.InputJsonValue,
      },
    })
  }

  for (const row of importBookingRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    const startTime = parseDate(row["Session Date"])
    if (!clientId || !startTime) continue
    const className = normalizeSourceClassName(row.Session)
    const sourceSessionName = normalizeName(row.Session)
    const sessionId = idFor("session", `${SUBDOMAIN}:${row.locationCode}:${sourceSessionName}:${startTime.toISOString()}`)
    const status = bookingStatus(row, startTime)
    await prisma.booking.upsert({
      where: { clientId_classSessionId: { clientId, classSessionId: sessionId } },
      update: {
        status,
        paidAmount: parseMoney(row["Amount Paid"]),
        cancelledAt: status === BookingStatus.CANCELLED ? parseDate(row["Cancelled At"]) || parseDate(row["Booking Date"]) : null,
        cancellationReason: status === BookingStatus.CANCELLED ? String(row.Status || "") : null,
      },
      create: {
        id: idFor("booking", `${SUBDOMAIN}:${row.file}:${row.__rowNumber}:${email}`),
        studioId,
        clientId,
        classSessionId: sessionId,
        status,
        paidAmount: parseMoney(row["Amount Paid"]),
        notes: `LegitFit service used: ${row["Service Used"] || "n/a"}`,
        cancelledAt: status === BookingStatus.CANCELLED ? parseDate(row["Cancelled At"]) || parseDate(row["Booking Date"]) : null,
        cancellationReason: status === BookingStatus.CANCELLED ? String(row.Status || "") : null,
        createdAt: parseDate(row["Booking Date"]) || new Date(),
      },
    })
  }

  await prisma.studioOnboardingConfig.upsert({
    where: { studioId },
    update: {
      sourceSystem: StudioMigrationSource.OTHER,
      sourceLabel: "LegitFit",
      exportReceived: true,
      importValidated: true,
      historicalDataImported: true,
      notes: "Initial Reformed import complete. Stripe subscription/customer transfer still pending.",
    },
    create: {
      studioId,
      sourceSystem: StudioMigrationSource.OTHER,
      sourceLabel: "LegitFit",
      exportReceived: true,
      importValidated: true,
      historicalDataImported: true,
      notes: "Initial Reformed import complete. Stripe subscription/customer transfer still pending.",
    },
  })

  console.log(`Imported Reformed into studio ${studioId} (${SUBDOMAIN})`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
