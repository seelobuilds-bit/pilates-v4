import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs"
import path from "node:path"
import { BookingStatus, PrismaClient } from "@prisma/client"

type TimetableBooking = {
  _id?: string
  status?: string
  client?: {
    _id?: string
    firstName?: string
    lastName?: string
    email?: string
  }
}

type TimetableEvent = {
  _id?: string
  title?: string
  start?: string
  end?: string
  bookings?: TimetableBooking[]
}

type RepairCandidate = {
  sourceBookingId: string
  sourceEventId: string
  sourceStatus: string
  status: BookingStatus
  clientEmail: string
  clientName: string
  className: string
  startTime: Date
  sessionId: string
  clientId: string
}

const ROOT = process.cwd()
const APPLY = process.argv.includes("--apply")
const TARGET_PROD = process.argv.includes("--target-prod")
const SINCE = new Date("2026-06-04T00:00:00.000Z")
const SUBDOMAIN = process.env.REFORMED_SUBDOMAIN || "reformed"
const PROD_BACKUP_FILE = process.env.REFORMED_REPAIR_BACKUP_FILE || ""
const TIMETABLE_FILE = path.join(
  ROOT,
  "imports",
  "reformed",
  "raw-dashboard",
  "2026-06-03T12-58-37-392Z",
  "ie",
  "timetable-capture",
  "timetable-windows.jsonl"
)
const REPORT_DIR = path.join(ROOT, "imports", "reformed", "reports", "donegal-timetable-booking-repair")
const REPORT_FILE = path.join(REPORT_DIR, APPLY ? "apply-summary.json" : "dry-run-summary.json")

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

if (TARGET_PROD) {
  process.env.DATABASE_URL = process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL || process.env.DATABASE_URL
  process.env.DIRECT_URL = process.env.SUPABASE_PROD_DIRECT_URL || process.env.DIRECT_URL
}

if (APPLY && !TARGET_PROD) {
  throw new Error("Refusing to apply without --target-prod. Dry-run locally first, then apply explicitly to prod.")
}

if (APPLY && (!PROD_BACKUP_FILE || !existsSync(PROD_BACKUP_FILE))) {
  throw new Error("Refusing to apply without REFORMED_REPAIR_BACKUP_FILE pointing at an existing production backup.")
}

const prisma = new PrismaClient()

function idFor(prefix: string, value: string) {
  return `${prefix}_${createHash("sha256").update(value).digest("hex").slice(0, 22)}`
}

function normalizeEmail(value: unknown) {
  return String(value || "").trim().toLowerCase()
}

function normalizeName(value: unknown) {
  return String(value || "").trim().replace(/\s+/g, " ")
}

function normalizeClassName(value: unknown) {
  const name = normalizeName(value)
  if (/beginner/i.test(name)) return "Reformer Beginner"
  if (/intermediate/i.test(name)) return "Reformer Intermediate"
  if (/athletic/i.test(name)) return "Athletic Reformer"
  if (/men/i.test(name)) return "Men's Reformer"
  return name || "Imported Class"
}

function readTimetableEvents() {
  if (!existsSync(TIMETABLE_FILE)) throw new Error(`Missing timetable capture file: ${TIMETABLE_FILE}`)
  const events: TimetableEvent[] = []
  for (const line of readFileSync(TIMETABLE_FILE, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue
    const row = JSON.parse(line)
    const rowEvents = row.events?.body?.data?.events
    if (Array.isArray(rowEvents)) events.push(...rowEvents)
  }
  return events
}

function rosterStatusPriority(status: BookingStatus) {
  if (status === BookingStatus.CONFIRMED) return 3
  if (status === BookingStatus.COMPLETED) return 2
  if (status === BookingStatus.CANCELLED) return 1
  return 0
}

function mapSourceStatus(value: string, startTime: Date) {
  if (/cancel/i.test(value)) return BookingStatus.CANCELLED
  return startTime.getTime() < Date.now() ? BookingStatus.COMPLETED : BookingStatus.CONFIRMED
}

async function main() {
  const studio = await prisma.studio.findUnique({
    where: { subdomain: SUBDOMAIN },
    select: { id: true, name: true },
  })
  if (!studio) throw new Error(`Studio not found for subdomain ${SUBDOMAIN}`)

  const donegal = await prisma.location.findFirst({
    where: { studioId: studio.id, name: "Donegal Town" },
    select: { id: true, name: true },
  })
  if (!donegal) throw new Error("Donegal Town location not found")

  const classTypes = await prisma.classType.findMany({
    where: { studioId: studio.id },
    select: { id: true, name: true },
  })
  const classTypeIdByName = new Map(classTypes.map((classType) => [classType.name.toLowerCase(), classType.id]))

  const clients = await prisma.client.findMany({
    where: { studioId: studio.id },
    select: { id: true, email: true },
  })
  const clientIdByEmail = new Map(clients.map((client) => [client.email.toLowerCase(), client.id]))

  const sessions = await prisma.classSession.findMany({
    where: { studioId: studio.id, locationId: donegal.id, startTime: { gte: SINCE } },
    select: { id: true, startTime: true, classTypeId: true },
  })
  const sessionIdByKey = new Map<string, string>()
  for (const session of sessions) {
    sessionIdByKey.set(`${session.classTypeId}:${session.startTime.toISOString()}`, session.id)
  }

  const collapsed = new Map<string, RepairCandidate>()
  const missingClients: Array<{ email: string; eventId: string; bookingId: string }> = []
  const missingSessions: Array<{ className: string; startTime: string; eventId: string }> = []
  const skippedNoEmail: Array<{ eventId: string; bookingId: string }> = []
  let sourceBookingsAfterSince = 0

  for (const event of readTimetableEvents()) {
    const startTime = event.start ? new Date(event.start) : null
    if (!startTime || Number.isNaN(startTime.getTime()) || startTime < SINCE) continue
    if (!Array.isArray(event.bookings) || event.bookings.length === 0) continue

    const className = normalizeClassName(event.title)
    const classTypeId = classTypeIdByName.get(className.toLowerCase())
    const sessionId = classTypeId ? sessionIdByKey.get(`${classTypeId}:${startTime.toISOString()}`) : null
    if (!sessionId) {
      missingSessions.push({ className, startTime: startTime.toISOString(), eventId: event._id || "" })
      continue
    }

    for (const booking of event.bookings) {
      sourceBookingsAfterSince += 1
      const email = normalizeEmail(booking.client?.email)
      if (!email) {
        skippedNoEmail.push({ eventId: event._id || "", bookingId: booking._id || "" })
        continue
      }

      const clientId = clientIdByEmail.get(email)
      if (!clientId) {
        missingClients.push({ email, eventId: event._id || "", bookingId: booking._id || "" })
        continue
      }

      const status = mapSourceStatus(String(booking.status || ""), startTime)
      const candidate: RepairCandidate = {
        sourceBookingId: booking._id || `${event._id || "event"}:${email}`,
        sourceEventId: event._id || "",
        sourceStatus: String(booking.status || ""),
        status,
        clientEmail: email,
        clientName: normalizeName(`${booking.client?.firstName || ""} ${booking.client?.lastName || ""}`),
        className,
        startTime,
        sessionId,
        clientId,
      }
      const key = `${clientId}:${sessionId}`
      const current = collapsed.get(key)
      if (!current || rosterStatusPriority(candidate.status) > rosterStatusPriority(current.status)) {
        collapsed.set(key, candidate)
      }
    }
  }

  const candidates = Array.from(collapsed.values())
  const existingBookings = await prisma.booking.findMany({
    where: {
      studioId: studio.id,
      OR: candidates.map((candidate) => ({
        clientId: candidate.clientId,
        classSessionId: candidate.sessionId,
      })),
    },
    select: { id: true, clientId: true, classSessionId: true, status: true },
  })
  const existingByKey = new Map(existingBookings.map((booking) => [`${booking.clientId}:${booking.classSessionId}`, booking]))
  const toCreate = candidates.filter((candidate) => !existingByKey.has(`${candidate.clientId}:${candidate.sessionId}`))

  if (APPLY) {
    for (const candidate of toCreate) {
      await prisma.booking.create({
        data: {
          id: idFor("booking", `${SUBDOMAIN}:ie:timetable:${candidate.sourceBookingId}`),
          studioId: studio.id,
          clientId: candidate.clientId,
          classSessionId: candidate.sessionId,
          status: candidate.status,
          paidAmount: null,
          notes: `LegitFit timetable roster booking ${candidate.sourceBookingId}; source event ${candidate.sourceEventId}`.trim(),
          cancelledAt: candidate.status === BookingStatus.CANCELLED ? new Date() : null,
          cancellationReason: candidate.status === BookingStatus.CANCELLED ? `LegitFit timetable status ${candidate.sourceStatus || "CANCELED"}` : null,
          createdAt: new Date(),
        },
      })
    }
  }

  const summary = {
    mode: APPLY ? "apply" : "dry-run",
    targetProd: TARGET_PROD,
    studio,
    location: donegal,
    sourceFile: TIMETABLE_FILE,
    since: SINCE.toISOString(),
    sourceBookingsAfterSince,
    uniqueRosterBookingsAfterCollapse: candidates.length,
    duplicateRosterRowsCollapsed: sourceBookingsAfterSince - skippedNoEmail.length - missingClients.length - candidates.length,
    existingBookings: existingBookings.length,
    createdBookings: APPLY ? toCreate.length : 0,
    bookingsToCreate: toCreate.length,
    toCreateStatusCounts: toCreate.reduce<Record<string, number>>((counts, candidate) => {
      counts[candidate.status] = (counts[candidate.status] || 0) + 1
      return counts
    }, {}),
    missingClients: missingClients.slice(0, 50),
    missingClientsCount: missingClients.length,
    missingSessions: missingSessions.slice(0, 50),
    missingSessionsCount: missingSessions.length,
    skippedNoEmailCount: skippedNoEmail.length,
    sampleToCreate: toCreate.slice(0, 10).map((candidate) => ({
      email: candidate.clientEmail,
      clientName: candidate.clientName,
      className: candidate.className,
      startTime: candidate.startTime.toISOString(),
      status: candidate.status,
      sourceStatus: candidate.sourceStatus,
    })),
  }

  mkdirSync(REPORT_DIR, { recursive: true })
  writeFileSync(REPORT_FILE, JSON.stringify(summary, null, 2))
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
