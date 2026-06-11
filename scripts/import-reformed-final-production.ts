import { createHash, randomBytes } from "node:crypto"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import {
  BookingStatus,
  PaymentStatus,
  Prisma,
  PrismaClient,
  Role,
  StudioCountry,
  StudioMigrationSource,
} from "@prisma/client"

type LocationCode = "NI" | "IE"
type CsvRecord = { __rowNumber: number; [key: string]: string | number }

const APPLY = process.argv.includes("--apply")
const REPLACE_EXISTING = process.argv.includes("--replace-existing")
const TARGET_PROD = process.argv.includes("--target-prod")
const DRY_RUN = !APPLY

const ROOT = process.cwd()
const INCOMING_ROOT = path.join(ROOT, "imports", "reformed", "incoming", "final-2026-06-03")
const DASHBOARD_ROOT = path.join(ROOT, "imports", "reformed", "raw-dashboard")
const REPORT_ROOT = path.join(ROOT, "imports", "reformed", "reports", "final-2026-06-03")
const REPORT_PATH = path.join(REPORT_ROOT, APPLY ? "prod-import-apply-summary.json" : "prod-import-dry-run.json")
const SUBDOMAIN = process.env.REFORMED_SUBDOMAIN || "reformed"
const OWNER_EMAIL = process.env.REFORMED_OWNER_EMAIL || "reformed.owner.sample@thecurrent.app"
const OWNER_PASSWORD = process.env.REFORMED_OWNER_PASSWORD || ""
const TEACHER_PASSWORD = process.env.REFORMED_TEACHER_PASSWORD || randomBytes(24).toString("base64url")
const PROD_BACKUP_FILE = process.env.REFORMED_PROD_BACKUP_FILE || ""

const csvSources = [
  { locationCode: "IE" as const, currency: "eur", type: "memberships" as const, file: "ie/All Memberships--2026-06-03.csv" },
  { locationCode: "IE" as const, currency: "eur", type: "packages" as const, file: "ie/All Packages--2026-06-03.csv" },
  { locationCode: "IE" as const, currency: "eur", type: "payments" as const, file: "ie/All Payments--2026-01-01--2026-06-03.csv" },
  { locationCode: "IE" as const, currency: "eur", type: "bookings" as const, file: "ie/Bookings--2026-01-01--2026-06-03.csv" },
  { locationCode: "NI" as const, currency: "gbp", type: "memberships" as const, file: "ni/All Memberships--2026-06-03 (1).csv" },
  { locationCode: "NI" as const, currency: "gbp", type: "packages" as const, file: "ni/All Packages--2026-06-03 (1).csv" },
  { locationCode: "NI" as const, currency: "gbp", type: "payments" as const, file: "ni/All Payments--2024-01-01--2026-06-03.csv" },
  { locationCode: "NI" as const, currency: "gbp", type: "bookings" as const, file: "ni/Bookings--2024-01-01--2024-12-31.csv" },
  { locationCode: "NI" as const, currency: "gbp", type: "bookings" as const, file: "ni/Bookings--2025-01-01--2025-12-31.csv" },
  { locationCode: "NI" as const, currency: "gbp", type: "bookings" as const, file: "ni/Bookings--2026-01-01--2026-12-31.csv" },
]

const dashboardSources = {
  NI: {
    fullDir: "2026-06-02T22-58-37-845Z/ni/full-capture",
    timetableFiles: [
      "2026-06-03T12-46-36-363Z/ni/timetable-capture/timetable-windows.jsonl",
      "2026-06-02T22-58-37-845Z/ni/full-capture/timetable-windows.jsonl",
    ],
  },
  IE: {
    fullDir: "2026-06-03T09-12-51-957Z/ie/full-capture",
    timetableFiles: ["2026-06-03T12-58-37-392Z/ie/timetable-capture/timetable-windows.jsonl"],
  },
} satisfies Record<LocationCode, { fullDir: string; timetableFiles: string[] }>

const locationDefinitions: Record<LocationCode, {
  name: string
  address: string
  city: string
  state: string
  zipCode: string
  timezone: string
  currency: string
  country: string
}> = {
  NI: {
    name: "Enniskillen",
    address: "1 The Diamond",
    city: "Enniskillen",
    state: "Co. Fermanagh",
    zipCode: "BT74 7EQ",
    timezone: "Europe/London",
    currency: "gbp",
    country: "GB",
  },
  IE: {
    name: "Donegal Town",
    address: "Unit 1, Carran House, Sene Lane, Main Street",
    city: "Donegal",
    state: "Co. Donegal",
    zipCode: "F94 RY6R",
    timezone: "Europe/Dublin",
    currency: "eur",
    country: "IE",
  },
}

type ClientSource = {
  key: string
  email: string
  firstName: string
  lastName: string
  phone?: string | null
  birthday?: Date | null
  locations: Set<LocationCode>
  sourceAccounts: Set<LocationCode>
  csvRows: number
  dashboardRows: number
}

type TimetableEvent = {
  _id?: string
  title?: string
  start?: string
  end?: string
  size?: number
  staff?: Array<{ _id?: string; firstName?: string; lastName?: string; email?: string }> | { _id?: string; firstName?: string; lastName?: string; email?: string }
  filledSlotCount?: number
  bookings?: unknown[]
}

type TimetableRosterBooking = {
  locationCode: LocationCode
  className: string
  start: string
  sourceEventId: string
  sourceBookingId: string
  sourceStatus: string
  clientEmail: string
  clientName: string
}

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) return
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match || process.env[match[1]]) continue
    let value = match[2].trim()
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    process.env[match[1]] = value
  }
}

loadEnvFile(path.join(ROOT, ".env.local"))
loadEnvFile(path.join(ROOT, ".env"))

if (TARGET_PROD) {
  process.env.DATABASE_URL = process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL || process.env.DATABASE_URL
  process.env.DIRECT_URL = process.env.SUPABASE_PROD_DIRECT_URL || process.env.DIRECT_URL
}

const prisma = new PrismaClient()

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
    .filter((cells) => cells.some((cell) => cell.trim().length > 0))
    .map((cells, rowIndex) => ({
      __rowNumber: rowIndex + 2,
      ...Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex] || ""])),
    }))
}

function readCsv(file: string) {
  return parseCsv(readFileSync(path.join(INCOMING_ROOT, file), "utf8"))
}

function readJson(file: string) {
  return JSON.parse(readFileSync(file, "utf8"))
}

function readJsonl(file: string) {
  return readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}

type JsonlRow = ReturnType<typeof readJsonl>[number]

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

function clientKeyFromEmail(email: string) {
  return `email:${normalizeEmail(email)}`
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
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function profileRowFullyOk(row: JsonlRow) {
  return ["detail", "accessibilityNotes", "generalNotes", "servicesMemberships", "servicesPackages", "timeline"].every((key) => row[key]?.ok)
}

function dashboardClientFromProfile(row: JsonlRow) {
  return row.detail?.body?.data?.clientConnection || row.client || null
}

function profileResumeFiles(account: LocationCode) {
  const files: string[] = []
  for (const entry of readdirSync(DASHBOARD_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = path.join(DASHBOARD_ROOT, entry.name, account.toLowerCase(), "profile-resume", "client-profiles.jsonl")
    if (existsSync(file)) files.push(file)
  }
  return files.sort()
}

function normalizeClassName(value: unknown) {
  const name = normalizeName(value)
  if (/beginner/i.test(name)) return "Reformer Beginner"
  if (/intermediate/i.test(name)) return "Reformer Intermediate"
  if (/athletic/i.test(name)) return "Athletic Reformer"
  if (/men/i.test(name)) return "Men's Reformer"
  return name || "Imported Class"
}

function eventStaff(event: TimetableEvent) {
  return (Array.isArray(event.staff) ? event.staff : event.staff ? [event.staff] : []).filter(Boolean)
}

function staffName(staff: { firstName?: string; lastName?: string; email?: string }) {
  return normalizeName(`${staff.firstName || ""} ${staff.lastName || ""}`) || normalizeEmail(staff.email) || "Unknown Teacher"
}

function countBy<T>(items: T[], getKey: (item: T) => string) {
  const counts: Record<string, number> = {}
  for (const item of items) {
    const key = getKey(item) || "(blank)"
    counts[key] = (counts[key] || 0) + 1
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
}

function paymentStatus(record: CsvRecord) {
  const status = String(record.Status || "")
  if (/refund/i.test(status)) return PaymentStatus.REFUNDED
  if (/fail/i.test(status)) return PaymentStatus.FAILED
  if (/paid/i.test(status)) return PaymentStatus.SUCCEEDED
  return PaymentStatus.PENDING
}

function bookingStatus(record: CsvRecord, startTime: Date) {
  const status = String(record.Status || "")
  if (/cancel/i.test(status)) return BookingStatus.CANCELLED
  if (startTime.getTime() < Date.now()) return BookingStatus.COMPLETED
  return BookingStatus.CONFIRMED
}

function timetableBookingStatus(sourceStatus: string, startTime: Date) {
  if (/cancel/i.test(sourceStatus)) return BookingStatus.CANCELLED
  if (startTime.getTime() < Date.now()) return BookingStatus.COMPLETED
  return BookingStatus.CONFIRMED
}

function timetableStatusPriority(status: BookingStatus) {
  if (status === BookingStatus.CONFIRMED) return 3
  if (status === BookingStatus.COMPLETED) return 2
  if (status === BookingStatus.CANCELLED) return 1
  return 0
}

function bookingKey(row: CsvRecord & { locationCode: LocationCode }) {
  const email = normalizeEmail(row["Client Email"])
  const startTime = parseDate(row["Session Date"])
  if (!email || !startTime) return ""
  return `${row.locationCode}:${email}:${normalizeClassName(row.Session).toLowerCase()}:${startTime.toISOString()}`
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
    const key = bookingKey(row)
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

function dedupeTimetableRosterBookings(
  events: Array<TimetableEvent & { locationCode: LocationCode }>,
  warnings: string[]
) {
  const byKey = new Map<string, TimetableRosterBooking>()
  let sourceRows = 0
  for (const event of events) {
    const startTime = parseDate(event.start)
    if (!startTime || !Array.isArray(event.bookings)) continue
    const className = normalizeClassName(event.title)
    for (const rawBooking of event.bookings) {
      sourceRows += 1
      const booking = rawBooking as {
        _id?: string
        status?: string
        client?: { firstName?: string; lastName?: string; email?: string }
      }
      const email = normalizeEmail(booking.client?.email)
      if (!email) {
        warnings.push(`Timetable event ${event._id || event.start || "unknown"} skipped roster booking without client email`)
        continue
      }
      const candidate = {
        locationCode: event.locationCode,
        className,
        start: startTime.toISOString(),
        sourceEventId: event._id || "",
        sourceBookingId: booking._id || `${event._id || event.start}:${email}`,
        sourceStatus: String(booking.status || ""),
        clientEmail: email,
        clientName: normalizeName(`${booking.client?.firstName || ""} ${booking.client?.lastName || ""}`),
      }
      const key = `${candidate.locationCode}:${candidate.clientEmail}:${candidate.className.toLowerCase()}:${candidate.start}`
      const current = byKey.get(key)
      if (
        !current ||
        timetableStatusPriority(timetableBookingStatus(candidate.sourceStatus, startTime)) >
          timetableStatusPriority(timetableBookingStatus(current.sourceStatus, startTime))
      ) {
        byKey.set(key, candidate)
      }
    }
  }
  return { rows: [...byKey.values()], sourceRows, duplicateRows: sourceRows - byKey.size }
}

function bookingFlowConfig() {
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
          subscriptionOffers: [{ id: "ni-membership-8", label: "Membership - 8", description: "Eight classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 110 }],
          packOffers: [
            { id: "ni-pack-5", label: "5 Class Pass", description: "Five Enniskillen classes.", packSize: 5, discountPercent: 0, fixedPrice: 80, autoRenewEnabled: true },
            { id: "ni-pack-10", label: "10 Class Pass", description: "Ten Enniskillen classes.", packSize: 10, discountPercent: 0, fixedPrice: 150, autoRenewEnabled: true },
          ],
        },
        {
          locationName: "Donegal Town",
          singleOffers: [{ id: "ie-single", label: "Single Class", description: "One Donegal class.", pricingMode: "fixedPrice", fixedPrice: 21 }],
          subscriptionOffers: [
            { id: "ie-membership-4", label: "Membership - 4", description: "Four classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 70 },
            { id: "ie-membership-8", label: "Membership - 8", description: "Eight classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 140 },
            { id: "ie-membership-12", label: "Membership - 12", description: "Twelve classes every four weeks.", billingInterval: "week", intervalCount: 4, discountPercent: 0, fixedPrice: 210 },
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

function loadFinalSources() {
  const clients = new Map<string, ClientSource>()
  const bookingRows: Array<CsvRecord & { file: string; locationCode: LocationCode; currency: string }> = []
  const entitlementRows: Array<CsvRecord & { file: string; locationCode: LocationCode; currency: string; kind: "packages" | "memberships" }> = []
  const paymentRows: Array<CsvRecord & { file: string; locationCode: LocationCode; currency: string }> = []
  const timetableEvents = new Map<string, TimetableEvent & { locationCode: LocationCode }>()
  const warnings: string[] = []
  const profileStats = {
    rowsFullyOk: { NI: 0, IE: 0 } as Record<LocationCode, number>,
    clientsWithPhone: 0,
    clientsWithDob: 0,
    clientsWithAccessibilityNotes: 0,
    clientsWithGeneralNotes: 0,
  }

  function upsertClient(input: { email: string; firstName: string; lastName: string; phone?: string | null; birthday?: Date | null; location: LocationCode; dashboard?: boolean }) {
    const email = normalizeEmail(input.email)
    if (!email) return
    const key = clientKeyFromEmail(email)
    const current = clients.get(key) || {
      key,
      email,
      firstName: input.firstName || "Unknown",
      lastName: input.lastName || "Client",
      phone: null,
      birthday: null,
      locations: new Set<LocationCode>(),
      sourceAccounts: new Set<LocationCode>(),
      csvRows: 0,
      dashboardRows: 0,
    }
    if (input.firstName && current.firstName === "Unknown") current.firstName = input.firstName
    if (input.lastName && current.lastName === "Client") current.lastName = input.lastName
    if (input.phone) current.phone = input.phone
    if (input.birthday) current.birthday = input.birthday
    current.locations.add(input.location)
    current.sourceAccounts.add(input.location)
    if (input.dashboard) current.dashboardRows += 1
    else current.csvRows += 1
    clients.set(key, current)
  }

  for (const source of csvSources) {
    for (const row of readCsv(source.file)) {
      const email = normalizeEmail(row["Client Email"])
      if (email) {
        const name = splitName(row["Client Name"] || `${row["Client First Name"] || ""} ${row["Client Last Name"] || ""}`)
        upsertClient({ email, ...name, location: source.locationCode })
      } else if (source.type === "payments") {
        warnings.push(`${source.file}:${row.__rowNumber} payment skipped from client attribution because Client Email is blank`)
      }

      if (source.type === "bookings") bookingRows.push({ ...row, file: source.file, locationCode: source.locationCode, currency: source.currency })
      if (source.type === "payments") paymentRows.push({ ...row, file: source.file, locationCode: source.locationCode, currency: source.currency })
      if (source.type === "packages" || source.type === "memberships") {
        entitlementRows.push({ ...row, file: source.file, locationCode: source.locationCode, currency: source.currency, kind: source.type })
      }
    }
  }

  for (const [locationCode, config] of Object.entries(dashboardSources) as Array<[LocationCode, typeof dashboardSources[LocationCode]]>) {
    const fullDir = path.join(DASHBOARD_ROOT, config.fullDir)
    const clientIndex = readJson(path.join(fullDir, "clients-index.json"))
    for (const client of clientIndex.clients || []) {
      upsertClient({
        email: client.email,
        firstName: normalizeName(client.firstName) || "Unknown",
        lastName: normalizeName(client.lastName) || "Client",
        phone: normalizeName(client.phoneNumber) || null,
        birthday: parseDate(client.dob),
        location: locationCode,
        dashboard: true,
      })

    }

    const bestProfileRows = new Map<string, JsonlRow>()
    const fullProfileFile = path.join(fullDir, "client-profiles.jsonl")
    for (const file of [fullProfileFile, ...profileResumeFiles(locationCode)]) {
      if (!existsSync(file)) continue
      for (const row of readJsonl(file)) {
        if (row.clientId && profileRowFullyOk(row)) bestProfileRows.set(row.clientId, row)
      }
    }

    profileStats.rowsFullyOk[locationCode] = bestProfileRows.size
    for (const row of bestProfileRows.values()) {
      const client = dashboardClientFromProfile(row)
      if (!client?.email) continue
      const accessibilityNotes = normalizeName(row.accessibilityNotes?.body?.data?.clientConnection?.accessibilityNotes)
      const generalNotes = row.generalNotes?.body?.data?.getClientDocument
      if (client.phoneNumber) profileStats.clientsWithPhone += 1
      if (client.dob) profileStats.clientsWithDob += 1
      if (accessibilityNotes) profileStats.clientsWithAccessibilityNotes += 1
      if (generalNotes) profileStats.clientsWithGeneralNotes += 1
      upsertClient({
        email: client.email,
        firstName: normalizeName(client.firstName) || "Unknown",
        lastName: normalizeName(client.lastName) || "Client",
        phone: normalizeName(client.phoneNumber) || null,
        birthday: parseDate(client.dob),
        location: locationCode,
        dashboard: true,
      })

      const timeline = row.timeline?.body?.data?.clientConnection?.timeline || []
      for (const item of timeline) {
        const start = parseDate(item.start)
        if (!start || !item.event?.title) continue
        const key = `${locationCode}:${normalizeClassName(item.event.title).toLowerCase()}:${start.toISOString()}`
        if (!timetableEvents.has(key)) {
          timetableEvents.set(key, {
            _id: item.event._id,
            title: item.event.title,
            start: item.start,
            end: item.bookingEnd,
            staff: item.event.staff,
            size: undefined,
            filledSlotCount: undefined,
            bookings: undefined,
            locationCode,
          })
        }
      }
    }

    for (const file of config.timetableFiles) {
      for (const row of readJsonl(path.join(DASHBOARD_ROOT, file))) {
        if (!(row.ok ?? (row.events?.ok && row.appendices?.ok))) continue
        for (const event of row.events?.body?.data?.events || []) {
          const start = parseDate(event.start)
          if (!start) continue
          const key = `${locationCode}:${normalizeClassName(event.title).toLowerCase()}:${start.toISOString()}`
          timetableEvents.set(key, { ...event, locationCode })
        }
      }
    }
  }

  const dedupedTimetableRosterBookings = dedupeTimetableRosterBookings([...timetableEvents.values()], warnings)

  return {
    clients,
    bookingRows,
    entitlementRows,
    paymentRows,
    timetableEvents,
    dedupedBookings: dedupeBookingRows(bookingRows),
    dedupedTimetableRosterBookings,
    profileStats,
    warnings,
  }
}

async function clearImportedReformedData(studioId: string) {
  await prisma.merchOrder.deleteMany({ where: { store: { studioId } } })
  await prisma.vaultReview.deleteMany({ where: { course: { studioId } } })
  await prisma.vaultBundleSubscription.deleteMany({ where: { bundle: { studioId } } })
  await prisma.vaultSubscriber.deleteMany({ where: { plan: { studioId } } })
  await prisma.vaultEnrollment.deleteMany({ where: { course: { studioId } } })
  await prisma.automationJob.deleteMany({ where: { studioId } })
  await prisma.teacherReview.deleteMany({ where: { studioId } })
  await prisma.waitlist.deleteMany({ where: { studioId } })
  await prisma.message.deleteMany({ where: { studioId } })
  await prisma.clientFormSubmission.deleteMany({ where: { studioId } })
  await prisma.clientFormRequest.deleteMany({ where: { studioId } })
  await prisma.clientCreditLedger.deleteMany({ where: { studioId } })
  await prisma.clientLocationCreditBalance.deleteMany({ where: { studioId } })
  await prisma.clientBookingPlan.deleteMany({ where: { studioId } })
  await prisma.booking.deleteMany({ where: { studioId } })
  await prisma.payment.deleteMany({ where: { studioId } })
  await prisma.clientStripeCustomer.deleteMany({ where: { studioId } })
  await prisma.mobilePushDevice.deleteMany({ where: { studioId } })
  await prisma.clientNote.deleteMany({ where: { studioId } })
  await prisma.classSwapRequest.deleteMany({ where: { studioId } })
  await prisma.classSession.deleteMany({ where: { studioId } })
  await prisma.client.deleteMany({ where: { studioId } })
  await prisma.teacherInvoice.deleteMany({ where: { studioId } })
  await prisma.classFlowProgress.deleteMany({ where: { studioId } })
  await prisma.trainingRequest.deleteMany({ where: { studioId } })
  await prisma.studioServiceRequest.deleteMany({ where: { studioId } })
  await prisma.teacherPayRate.deleteMany({ where: { teacher: { studioId } } })
  await prisma.teacherBlockedTime.deleteMany({ where: { teacher: { studioId } } })
  await prisma.timeOffRequest.deleteMany({ where: { studioId } })
  await prisma.timeOffBalance.deleteMany({ where: { studioId } })
  await prisma.teacher.deleteMany({ where: { studioId } })
  await prisma.classType.deleteMany({ where: { studioId } })
}

async function main() {
  if (APPLY && !TARGET_PROD) throw new Error("Refusing to apply without --target-prod")
  if (APPLY && !REPLACE_EXISTING) throw new Error("Refusing to apply without --replace-existing")
  if (APPLY && (!PROD_BACKUP_FILE || !existsSync(PROD_BACKUP_FILE))) throw new Error("Refusing to apply without REFORMED_PROD_BACKUP_FILE pointing to an existing production backup.")

  const sources = loadFinalSources()
  const classNames = new Set<string>()
  const teacherNames = new Set<string>()
  for (const event of sources.timetableEvents.values()) {
    classNames.add(normalizeClassName(event.title))
    for (const staff of eventStaff(event)) teacherNames.add(staffName(staff))
  }
  for (const row of sources.bookingRows) classNames.add(normalizeClassName(row.Session))

  const activeCreditRows = sources.entitlementRows.filter((row) =>
    row.kind === "packages" && /^active$/i.test(String(row.Status || "")) && Number(row["Remaining Sessions"] || 0) > 0
  )
  const bookingsWithoutMatchingTimetableSession = sources.dedupedBookings.rows.filter((row) => {
    const startTime = parseDate(row["Session Date"])
    if (!startTime) return true
    const className = normalizeClassName(row.Session)
    return !sources.timetableEvents.has(`${row.locationCode}:${className.toLowerCase()}:${startTime.toISOString()}`)
  })

  const drySummary = {
    apply: APPLY,
    targetProd: TARGET_PROD,
    replaceExisting: REPLACE_EXISTING,
    subdomain: SUBDOMAIN,
    counts: {
      clients: sources.clients.size,
      csvBookingRows: sources.bookingRows.length,
      importBookingRows: sources.dedupedBookings.rows.length,
      duplicateBookingRowsCollapsed: sources.dedupedBookings.duplicateRows,
      timetableRosterBookingRows: sources.dedupedTimetableRosterBookings.sourceRows,
      importTimetableRosterBookings: sources.dedupedTimetableRosterBookings.rows.length,
      duplicateTimetableRosterRowsCollapsed: sources.dedupedTimetableRosterBookings.duplicateRows,
      bookingsWithoutMatchingTimetableSession: bookingsWithoutMatchingTimetableSession.length,
      payments: sources.paymentRows.length,
      entitlements: sources.entitlementRows.length,
      activePackageCreditRows: activeCreditRows.length,
      activePackageCreditTotal: activeCreditRows.reduce((sum, row) => sum + Number(row["Remaining Sessions"] || 0), 0),
      timetableEvents: sources.timetableEvents.size,
      classTypes: classNames.size,
      teachers: teacherNames.size,
      profileRowsFullyOk: sources.profileStats.rowsFullyOk,
      clientsWithPhoneFromProfiles: sources.profileStats.clientsWithPhone,
      clientsWithDobFromProfiles: sources.profileStats.clientsWithDob,
      clientsWithAccessibilityNotesFromProfiles: sources.profileStats.clientsWithAccessibilityNotes,
      clientsWithGeneralNotesFromProfiles: sources.profileStats.clientsWithGeneralNotes,
    },
    unmatchedBookingSamples: bookingsWithoutMatchingTimetableSession.slice(0, 25).map((row) => ({
      file: row.file,
      row: row.__rowNumber,
      location: row.locationCode,
      email: normalizeEmail(row["Client Email"]),
      session: normalizeClassName(row.Session),
      sessionDate: row["Session Date"],
      status: row.Status,
    })),
    unmatchedBookingStatusCounts: countBy(bookingsWithoutMatchingTimetableSession, (row) => String(row.Status || "")),
    unmatchedBookingLocationCounts: countBy(bookingsWithoutMatchingTimetableSession, (row) => row.locationCode),
    warnings: sources.warnings,
    notes: [
      "Imports from final fresh CSV exports plus dashboard profile/timetable captures.",
      "No customer notifications, Stripe charges, or Stripe subscription/customer mappings are created.",
      "Existing Reformed owner login is preserved when the studio already exists.",
      "Location-scoped credit balances are replaced from active package remaining sessions only.",
    ],
  }

  if (DRY_RUN) {
    writeFileSync(REPORT_PATH, `${JSON.stringify(drySummary, null, 2)}\n`)
    console.log(JSON.stringify(drySummary, null, 2))
    return
  }

  const existingStudio = await prisma.studio.findUnique({
    where: { subdomain: SUBDOMAIN },
    include: { owner: true },
  })
  if (!existingStudio && !OWNER_PASSWORD) throw new Error("Studio does not exist and REFORMED_OWNER_PASSWORD was not set.")

  const ownerEmail = existingStudio?.owner.email || OWNER_EMAIL
  const ownerId = existingStudio?.ownerId || idFor("user", `${SUBDOMAIN}:owner:${ownerEmail}`)
  if (!existingStudio) {
    const ownerHash = await bcrypt.hash(OWNER_PASSWORD, 10)
    await prisma.user.upsert({
      where: { email: ownerEmail },
      update: { password: ownerHash, firstName: "Reformed", lastName: "Owner", role: Role.OWNER },
      create: { id: ownerId, email: ownerEmail, password: ownerHash, firstName: "Reformed", lastName: "Owner", role: Role.OWNER },
    })
  }

  const studioId = existingStudio?.id || idFor("studio", SUBDOMAIN)
  await prisma.studio.upsert({
    where: { subdomain: SUBDOMAIN },
    update: {
      name: "Reformed",
      primaryColor: "#111111",
      stripeCurrency: "gbp",
      country: StudioCountry.UK,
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
      country: StudioCountry.UK,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      locationScopedCreditsEnabled: true,
      timezone: "Europe/London",
    },
  })

  await clearImportedReformedData(studioId)

  await prisma.studioAppConfig.upsert({
    where: { studioId },
    update: { appDisplayName: "Reformed", supportEmail: "info@reformedpilates.co", bookingFlowConfig: bookingFlowConfig() as Prisma.InputJsonValue },
    create: { studioId, appDisplayName: "Reformed", supportEmail: "info@reformedpilates.co", bookingFlowConfig: bookingFlowConfig() as Prisma.InputJsonValue },
  })

  await prisma.studioOnboardingConfig.upsert({
    where: { studioId },
    update: {
      sourceSystem: StudioMigrationSource.OTHER,
      sourceLabel: "LegitFit",
      exportReceived: true,
      importValidated: true,
      historicalDataImported: true,
      notes: "Reformed final dry-run import from fresh LegitFit CSV exports and dashboard captures. Stripe customer/subscription transfer pending.",
    },
    create: {
      studioId,
      sourceSystem: StudioMigrationSource.OTHER,
      sourceLabel: "LegitFit",
      exportReceived: true,
      importValidated: true,
      historicalDataImported: true,
      notes: "Reformed final dry-run import from fresh LegitFit CSV exports and dashboard captures. Stripe customer/subscription transfer pending.",
    },
  })

  const locationIdByCode = new Map<LocationCode, string>()
  for (const [code, location] of Object.entries(locationDefinitions) as Array<[LocationCode, typeof locationDefinitions[LocationCode]]>) {
    const id = idFor("loc", `${SUBDOMAIN}:${code}`)
    locationIdByCode.set(code, id)
    await prisma.location.upsert({
      where: { id },
      update: { name: location.name, address: location.address, city: location.city, state: location.state, zipCode: location.zipCode, timezone: location.timezone, studioId, isActive: true },
      create: { id, name: location.name, address: location.address, city: location.city, state: location.state, zipCode: location.zipCode, timezone: location.timezone, studioId, isActive: true },
    })
  }

  const teacherHash = await bcrypt.hash(TEACHER_PASSWORD, 10)
  const teacherIdByName = new Map<string, string>()
  for (const name of [...teacherNames].sort()) {
    const { firstName, lastName } = splitName(name)
    const email = `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z0-9]+/g, ".") + `@${SUBDOMAIN}.studio.local`
    const userId = idFor("user", `${SUBDOMAIN}:teacher:${email}`)
    const teacherId = idFor("teacher", `${SUBDOMAIN}:teacher:${email}`)
    await prisma.user.upsert({
      where: { email },
      update: { password: teacherHash, firstName, lastName, role: Role.TEACHER },
      create: { id: userId, email, password: teacherHash, firstName, lastName, role: Role.TEACHER },
    })
    await prisma.teacher.upsert({
      where: { id: teacherId },
      update: { userId, studioId, isActive: true, specialties: [] },
      create: { id: teacherId, userId, studioId, isActive: true, specialties: [] },
    })
    teacherIdByName.set(name.toLowerCase(), teacherId)
  }
  const fallbackTeacherId = teacherIdByName.values().next().value
  if (!fallbackTeacherId) throw new Error("No teachers found in timetable captures.")

  const classTypeIdByName = new Map<string, string>()
  for (const name of [...classNames].sort()) {
    const id = idFor("class", `${SUBDOMAIN}:${name}`)
    classTypeIdByName.set(name, id)
    await prisma.classType.upsert({
      where: { id },
      update: { name, description: "Imported from LegitFit.", duration: 50, capacity: 10, price: name.includes("Donegal") ? 21 : 17, studioId, isActive: true },
      create: { id, name, description: "Imported from LegitFit.", duration: 50, capacity: 10, price: 17, studioId, isActive: true },
    })
  }

  for (const client of sources.clients.values()) {
    await prisma.client.upsert({
      where: { email_studioId: { email: client.email, studioId } },
      update: {
        firstName: client.firstName,
        lastName: client.lastName,
        phone: client.phone || null,
        birthday: client.birthday || null,
        isActive: true,
      },
      create: {
        id: idFor("client", `${SUBDOMAIN}:${client.email}`),
        email: client.email,
        password: null,
        firstName: client.firstName,
        lastName: client.lastName,
        phone: client.phone || null,
        birthday: client.birthday || null,
        studioId,
        isActive: true,
        marketingEmailOptIn: false,
        marketingSmsOptIn: false,
      },
    })
  }

  const clientIdByEmail = new Map((await prisma.client.findMany({ where: { studioId }, select: { id: true, email: true } })).map((client) => [client.email.toLowerCase(), client.id]))

  const sessionIdByKey = new Map<string, string>()
  for (const event of sources.timetableEvents.values()) {
    const startTime = parseDate(event.start)
    if (!startTime) continue
    const endTime = parseDate(event.end) || new Date(startTime.getTime() + 50 * 60 * 1000)
    const className = normalizeClassName(event.title)
    const staff = eventStaff(event)
    const teacherName = staff[0] ? staffName(staff[0]) : ""
    const teacherId = teacherIdByName.get(teacherName.toLowerCase()) || fallbackTeacherId
    const locationId = locationIdByCode.get(event.locationCode)!
    const sessionId = idFor("session", `${SUBDOMAIN}:${event.locationCode}:${className}:${startTime.toISOString()}`)
    const key = `${event.locationCode}:${className.toLowerCase()}:${startTime.toISOString()}`
    sessionIdByKey.set(key, sessionId)
    await prisma.classSession.upsert({
      where: { id: sessionId },
      update: { startTime, endTime, studioId, classTypeId: classTypeIdByName.get(className)!, teacherId, locationId, capacity: event.size || 10, timezone: locationDefinitions[event.locationCode].timezone },
      create: {
        id: sessionId,
        startTime,
        endTime,
        timezone: locationDefinitions[event.locationCode].timezone,
        capacity: event.size || 10,
        notes: `Imported from LegitFit dashboard event ${event._id || ""}`.trim(),
        studioId,
        classTypeId: classTypeIdByName.get(className)!,
        teacherId,
        locationId,
      },
    })
  }

  for (const row of sources.paymentRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const status = paymentStatus(row)
    const paymentDate = parseDate(row["Payment Date"]) || new Date()
    const paymentId = idFor("payment", `${SUBDOMAIN}:final:${row.file}:${row.__rowNumber}:${email}`)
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

  for (const row of sources.entitlementRows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    if (!clientId) continue
    const productName = String(row["Package Name"] || row["Membership Name"] || "Imported entitlement")
    const planId = idFor("plan", `${SUBDOMAIN}:final:${row.file}:${row.__rowNumber}:${email}`)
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

  const creditTotals = new Map<string, { clientId: string; locationId: string; amount: number; rows: Array<{ file: string; row: number; productName: string }> }>()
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
    current.rows.push({ file: row.file, row: row.__rowNumber, productName: String(row["Package Name"] || "") })
    creditTotals.set(key, current)
  }

  for (const creditTotal of creditTotals.values()) {
    const balance = await prisma.clientLocationCreditBalance.upsert({
      where: { clientId_locationId: { clientId: creditTotal.clientId, locationId: creditTotal.locationId } },
      update: { credits: creditTotal.amount },
      create: { studioId, clientId: creditTotal.clientId, locationId: creditTotal.locationId, credits: creditTotal.amount },
      select: { credits: true },
    })
    await prisma.clientCreditLedger.create({
      data: {
        id: idFor("ledger", `${SUBDOMAIN}:final:credit:${creditTotal.clientId}:${creditTotal.locationId}`),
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

  for (const row of sources.dedupedBookings.rows) {
    const email = normalizeEmail(row["Client Email"])
    const clientId = clientIdByEmail.get(email)
    const startTime = parseDate(row["Session Date"])
    if (!clientId || !startTime) continue
    const className = normalizeClassName(row.Session)
    const sessionKey = `${row.locationCode}:${className.toLowerCase()}:${startTime.toISOString()}`
    const sessionId = sessionIdByKey.get(sessionKey)
    if (!sessionId) continue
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
        id: idFor("booking", `${SUBDOMAIN}:final:${row.file}:${row.__rowNumber}:${email}`),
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

  let timetableRosterBookingsCreated = 0
  for (const row of sources.dedupedTimetableRosterBookings.rows) {
    const clientId = clientIdByEmail.get(row.clientEmail)
    const startTime = parseDate(row.start)
    if (!clientId || !startTime) continue
    const sessionKey = `${row.locationCode}:${row.className.toLowerCase()}:${startTime.toISOString()}`
    const sessionId = sessionIdByKey.get(sessionKey)
    if (!sessionId) continue
    const existing = await prisma.booking.findUnique({
      where: { clientId_classSessionId: { clientId, classSessionId: sessionId } },
      select: { id: true },
    })
    if (existing) continue

    const status = timetableBookingStatus(row.sourceStatus, startTime)
    await prisma.booking.create({
      data: {
        id: idFor("booking", `${SUBDOMAIN}:final:timetable:${row.sourceBookingId}`),
        studioId,
        clientId,
        classSessionId: sessionId,
        status,
        paidAmount: null,
        notes: `LegitFit timetable roster booking ${row.sourceBookingId}; source event ${row.sourceEventId}`.trim(),
        cancelledAt: status === BookingStatus.CANCELLED ? new Date() : null,
        cancellationReason: status === BookingStatus.CANCELLED ? `LegitFit timetable status ${row.sourceStatus || "CANCELED"}` : null,
      },
    })
    timetableRosterBookingsCreated += 1
  }

  const finalCounts = {
    clients: await prisma.client.count({ where: { studioId } }),
    locations: await prisma.location.count({ where: { studioId } }),
    teachers: await prisma.teacher.count({ where: { studioId } }),
    classTypes: await prisma.classType.count({ where: { studioId } }),
    classSessions: await prisma.classSession.count({ where: { studioId } }),
    bookings: await prisma.booking.count({ where: { studioId } }),
    payments: await prisma.payment.count({ where: { studioId } }),
    bookingPlans: await prisma.clientBookingPlan.count({ where: { studioId } }),
    creditBalances: await prisma.clientLocationCreditBalance.count({ where: { studioId } }),
    creditLedgerRows: await prisma.clientCreditLedger.count({ where: { studioId } }),
    timetableRosterBookingsCreated,
  }

  const summary = { ...drySummary, studioId, ownerEmail, finalCounts }
  writeFileSync(REPORT_PATH, `${JSON.stringify(summary, null, 2)}\n`)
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
