import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { PrismaClient } from "@prisma/client"
import { weekdayPlural, weeklySlotKey, weeklySlotRefOf, type WeeklyClassLink } from "../src/lib/class-series"
import { applyWeeklyLinks, planStudioWeeklyLinks } from "../src/lib/class-series-links"
import { getDatePartsInTimeZone } from "../src/lib/timezone"

// Links a studio's upcoming classes that clearly belong to one weekly class (same
// weekday, local start time, class and room, at least 3 classes) into one series.
// Written for Reformed, whose timetable came over from LegitFit as separate dated
// classes. The ONLY field ever written is ClassSession.recurringGroupId: times,
// instructors, rooms, sizes, notes and bookings are never touched. Classes already
// in a real series stay where they are, and a slot holding two series is left alone.
//
// Dry run (default): read-only database transaction. Writes <out>/link-plan-<time>.json
// (every class that would be linked, with its old and new link) and prints a summary.
//
// --apply <link-plan.json> --expect <n>: links ONLY the classes listed in that approved
// plan, in one transaction. A class only moves if it still has the link it had in the
// plan and has not been cancelled. Classes that have started since the dry run are
// skipped; any other difference stops the run and nothing is written. The plan file
// doubles as the undo list (fromGroupId for every class).
//
//   DATABASE_URL=... pnpm timetable:link-weekly-series --studio <id> --out <dir>
//   DATABASE_URL=... pnpm timetable:link-weekly-series --studio <id> --out <dir> --apply <plan.json> --expect <n>

const CANCELLED_CLASS_AUDIT_MARKER = "Class cancelled by studio"

type Options = { studioId: string; outDir: string; applyFile: string | null; expect: number | null }

type LinkPlanFile = {
  kind: "weekly-series-link-plan"
  createdAt: string
  databaseRef: string
  studioId: string
  studioName: string
  totals: Record<string, number>
  slots: {
    location: string
    weekday: string
    localTime: string
    className: string
    classes: number
    outcome: "new series" | "join series" | "already one series" | "left alone: fewer than 3 classes" | "left alone: two series"
    linking: number
    firstDate: string
    lastDate: string
  }[]
  links: WeeklyClassLink[]
}

function parseOptions(argv: string[]): Options {
  const options: Options = { studioId: "", outDir: "", applyFile: null, expect: null }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = () => {
      const next = argv[index + 1]
      if (!next || next.startsWith("--")) throw new Error(`${arg} needs a value`)
      index += 1
      return next
    }
    if (arg === "--studio") options.studioId = value()
    else if (arg === "--out") options.outDir = value()
    else if (arg === "--apply") options.applyFile = value()
    else if (arg === "--expect") options.expect = Number(value())
    else throw new Error(`Unknown option ${arg}`)
  }
  if (!options.studioId) throw new Error("--studio <id> is required")
  if (!options.outDir) throw new Error("--out <dir> is required")
  if (options.applyFile && !Number.isSafeInteger(options.expect)) {
    throw new Error("--apply needs --expect <number of classes you approved linking>")
  }
  return options
}

function databaseRefFromUrl(url: string) {
  try {
    const parsed = new URL(url)
    const user = decodeURIComponent(parsed.username)
    return user.includes(".") ? user.split(".").slice(1).join(".") : parsed.hostname
  } catch {
    return "unknown"
  }
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-")
}

async function dryRun(prisma: PrismaClient, options: Options, databaseRef: string) {
  const now = new Date()
  const result = await prisma.$transaction(async (tx) => {
    // The database rejects any write in this transaction.
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY")
    const studio = await tx.studio.findUnique({ where: { id: options.studioId }, select: { name: true } })
    if (!studio) throw new Error(`No studio ${options.studioId}`)
    const plan = await planStudioWeeklyLinks(tx, options.studioId, { now })
    const [classTypes, locations] = await Promise.all([
      tx.classType.findMany({ where: { studioId: options.studioId }, select: { id: true, name: true } }),
      tx.location.findMany({ where: { studioId: options.studioId }, select: { id: true, name: true } }),
    ])
    return { studio, plan, classTypes, locations }
  })

  const { plan, studio } = result
  const typeName = new Map(result.classTypes.map((row) => [row.id, row.name]))
  const locationName = new Map(result.locations.map((row) => [row.id, row.name]))
  const classById = new Map(plan.classes.map((cls) => [cls.id, cls]))
  const slotClasses = new Map<string, typeof plan.classes>()
  for (const cls of plan.classes) {
    const key = weeklySlotKey(weeklySlotRefOf(cls))
    slotClasses.set(key, [...(slotClasses.get(key) ?? []), cls])
  }

  const slots: LinkPlanFile["slots"] = plan.slots.map((slot) => {
    const classes = slotClasses.get(slot.key) ?? []
    const dates = classes.map((cls) => getDatePartsInTimeZone(cls.startTime, cls.timeZone).date).sort()
    const outcome: LinkPlanFile["slots"][number]["outcome"] =
      slot.skipped === "too_few"
        ? "left alone: fewer than 3 classes"
        : slot.skipped === "several_series"
          ? "left alone: two series"
          : slot.linkIds.length === 0
            ? "already one series"
            : slot.newSeries
              ? "new series"
              : "join series"
    return {
      location: locationName.get(slot.locationId) ?? slot.locationId,
      weekday: weekdayPlural(slot.weekday),
      localTime: slot.localTime,
      className: typeName.get(slot.classTypeId) ?? slot.classTypeId,
      classes: slot.classCount,
      outcome,
      linking: slot.linkIds.length,
      firstDate: dates[0] ?? "",
      lastDate: dates[dates.length - 1] ?? "",
    }
  })

  const totals = {
    upcomingClasses: plan.classes.length,
    weeklySlots: plan.slots.length,
    newSeries: slots.filter((slot) => slot.outcome === "new series").length,
    joinSeries: slots.filter((slot) => slot.outcome === "join series").length,
    alreadyOneSeries: slots.filter((slot) => slot.outcome === "already one series").length,
    leftAloneFewerThan3: slots.filter((slot) => slot.outcome === "left alone: fewer than 3 classes").length,
    leftAloneTwoSeries: slots.filter((slot) => slot.outcome === "left alone: two series").length,
    classesToLink: plan.links.length,
    fromNoLink: plan.links.filter((link) => link.fromGroupId === null).length,
    fromSeriesOfOne: plan.links.filter((link) => link.fromGroupId !== null).length,
  }
  // Every planned class must be one we loaded, and nothing already in a real series moves.
  for (const link of plan.links) {
    const cls = classById.get(link.classId)
    if (!cls) throw new Error(`Planned class ${link.classId} was not loaded`)
    if (link.fromGroupId && (plan.groupSizes.get(link.fromGroupId) ?? 0) >= 2) {
      throw new Error(`Planned to move ${link.classId} out of a real series; stopping`)
    }
  }

  const file: LinkPlanFile = {
    kind: "weekly-series-link-plan",
    createdAt: now.toISOString(),
    databaseRef,
    studioId: options.studioId,
    studioName: studio.name,
    totals,
    slots,
    links: plan.links,
  }
  mkdirSync(options.outDir, { recursive: true })
  const planPath = path.join(options.outDir, `link-plan-${stamp()}.json`)
  writeFileSync(planPath, JSON.stringify(file, null, 2) + "\n")

  console.log(`Dry run for ${studio.name} on database ${databaseRef}. Nothing was changed.`)
  console.table(totals)
  console.table(slots.filter((slot) => slot.outcome !== "already one series"))
  console.log(`Plan: ${planPath}`)
  console.log(`To apply exactly this plan: --apply ${planPath} --expect ${plan.links.length}`)
}

async function apply(prisma: PrismaClient, options: Options, databaseRef: string) {
  const file = JSON.parse(readFileSync(options.applyFile as string, "utf8")) as LinkPlanFile
  if (file.kind !== "weekly-series-link-plan") throw new Error("That file is not a weekly series link plan")
  if (file.studioId !== options.studioId) throw new Error(`The plan is for ${file.studioId}, not ${options.studioId}`)
  if (file.databaseRef !== databaseRef) throw new Error(`The plan was made on database ${file.databaseRef}, not ${databaseRef}`)
  if (file.links.length !== options.expect) {
    throw new Error(`The plan lists ${file.links.length} classes but --expect says ${options.expect}`)
  }

  const now = new Date()
  const outcome = await prisma.$transaction(
    async (tx) => {
      const ids = file.links.map((link) => link.classId)
      const rows = await tx.classSession.findMany({
        where: { id: { in: ids }, studioId: options.studioId },
        select: { id: true, startTime: true, recurringGroupId: true, notes: true },
      })
      const byId = new Map(rows.map((row) => [row.id, row]))
      const ready: WeeklyClassLink[] = []
      const started: string[] = []
      const problems: string[] = []
      for (const link of file.links) {
        const row = byId.get(link.classId)
        if (!row) problems.push(`${link.classId}: no longer exists`)
        else if (row.startTime.getTime() <= now.getTime()) started.push(link.classId)
        else if (row.notes?.includes(CANCELLED_CLASS_AUDIT_MARKER)) problems.push(`${link.classId}: cancelled since the dry run`)
        else if (row.recurringGroupId !== link.fromGroupId) problems.push(`${link.classId}: its link changed since the dry run`)
        else ready.push(link)
      }
      if (problems.length > 0) {
        throw new Error(`Stopped, nothing was changed. Make a new dry run.\n${problems.slice(0, 20).join("\n")}`)
      }
      const linked = await applyWeeklyLinks(tx, options.studioId, ready, now)
      if (linked !== ready.length) {
        throw new Error(`Stopped, nothing was changed: expected to link ${ready.length} classes but ${linked} matched`)
      }
      return { linked, started }
    },
    { timeout: 60_000, maxWait: 10_000 }
  )

  const logPath = path.join(options.outDir, `link-applied-${stamp()}.json`)
  mkdirSync(options.outDir, { recursive: true })
  writeFileSync(
    logPath,
    JSON.stringify({ appliedAt: now.toISOString(), databaseRef, studioId: options.studioId, plan: options.applyFile, ...outcome }, null, 2) + "\n"
  )
  console.log(`Linked ${outcome.linked} classes on ${databaseRef}. Left ${outcome.started.length} that had already started.`)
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
