import { readFileSync } from "node:fs"
import { PrismaClient } from "@prisma/client"
import { parseStudioFeatureChanges, resolveStudioFeatureValues } from "../src/lib/studio-features/values"

// Sets agreed per-studio switches (Features & rules) from a reviewed list.
// Dry run by default; --apply writes StudioFeatureSetting rows only (no bookings, payments or messages).
// Usage: ts-node scripts/studio-features-apply.ts --target local|staging|production --file <values.json> [--apply]
// List format: { "studios": { "<subdomain>": { "<area>.<name>": value } } }
const targets = { local: "DATABASE_URL", staging: "SUPABASE_STAGING_DATABASE_URL", production: "SUPABASE_PROD_DATABASE_URL" } as const

function option(name: string) {
  const index = process.argv.indexOf(name)
  return index > 0 ? process.argv[index + 1] : undefined
}

async function main() {
  const target = option("--target") as keyof typeof targets | undefined
  const file = option("--file")
  const apply = process.argv.includes("--apply")
  if (!target || !targets[target] || !file) throw new Error("Usage: --target local|staging|production --file <values.json> [--apply]")
  const url = process.env[targets[target]]
  if (!url) throw new Error(`${targets[target]} is not set; there is no default database.`)
  if (target === "local" && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("The local target must be a database on this machine.")

  const list = JSON.parse(readFileSync(file, "utf8")) as { studios?: Record<string, unknown> }
  if (!list.studios || typeof list.studios !== "object") throw new Error("The list needs a studios object keyed by subdomain.")
  // Every value is checked against the registry before anything is read or written.
  const plan = Object.entries(list.studios).map(([subdomain, values]) => ({ subdomain, changes: parseStudioFeatureChanges(values) }))

  const client = new PrismaClient({ datasources: { db: { url } } })
  try {
    const report = []
    for (const { subdomain, changes } of plan) {
      const studio = await client.studio.findUnique({ where: { subdomain }, select: { id: true, name: true } })
      if (!studio) throw new Error(`Studio ${subdomain} was not found.`)
      const stored = await client.studioFeatureSetting.findMany({ where: { studioId: studio.id }, select: { key: true, value: true } })
      const current = resolveStudioFeatureValues(stored)
      const updates = changes.filter((change) => current[change.key] !== change.value)
      if (apply && updates.length) {
        await client.$transaction(updates.map((change) => client.studioFeatureSetting.upsert({
          where: { studioId_key: { studioId: studio.id, key: change.key } },
          create: { studioId: studio.id, key: change.key, value: change.value },
          update: { value: change.value, updatedById: null },
        })))
      }
      report.push({ studio: studio.name, unchanged: changes.length - updates.length, changes: updates.map((change) => ({ key: change.key, from: current[change.key], to: change.value })) })
    }
    console.log(JSON.stringify({ target, mode: apply ? "applied" : "dry run", studios: report }, null, 2))
  } finally {
    await client.$disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Studio feature update failed")
  process.exitCode = 1
})
