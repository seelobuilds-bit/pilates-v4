import { PrismaClient } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"
import {
  assessRyftMigrationReadiness,
  loadStudioRyftMigrationSnapshot,
  type RyftMigrationSnapshot,
} from "../src/lib/ryft-migration-readiness"

loadLocalEnv()

const db = new PrismaClient()
const argv = process.argv.slice(2)
const jsonOutput = argv.includes("--json")
const allowBlocked = argv.includes("--allow-blocked")
const studioArgument = argv
  .find((argument) => argument.startsWith("--studio="))
  ?.slice("--studio=".length)
  .trim()

function printHuman(input: {
  studio: { name: string; subdomain: string }
  snapshot: RyftMigrationSnapshot
  assessment: ReturnType<typeof assessRyftMigrationReadiness>
}) {
  console.log(`Ryft migration readiness: ${input.studio.name} (${input.studio.subdomain})`)
  console.log(`- ready for activation: ${input.assessment.readyForActivation ? "yes" : "no"}`)
  console.log(`- ready to retire Stripe: ${input.assessment.readyToRetireStripe ? "yes" : "no"}`)
  console.log(`- configured Ryft accounts: ${input.snapshot.accounts.length}`)
  console.log(`- synchronized customers: ${input.snapshot.counts.ryftCustomers}`)
  console.log(`- reusable methods: ${input.snapshot.counts.reusableRyftMethods}`)
  console.log(`- processed webhooks: ${input.snapshot.counts.processedWebhooks}`)
  console.log(`- unfinished webhooks: ${input.snapshot.counts.unprocessedWebhooks}`)
  console.log(`- legacy Stripe recurring agreements: ${
    input.snapshot.counts.legacyStripeBookingPlans +
    input.snapshot.counts.legacyStripeVaultSubscribers +
    input.snapshot.counts.legacyStripeVaultEnrollments
  }`)
  if (input.assessment.blockers.length > 0) {
    console.log("Blockers:")
    for (const blocker of input.assessment.blockers) console.log(`- ${blocker}`)
  }
  if (input.assessment.warnings.length > 0) {
    console.log("Warnings:")
    for (const warning of input.assessment.warnings) console.log(`- ${warning}`)
  }
}

async function main() {
  if (!studioArgument) {
    throw new Error(
      "Pass one studio explicitly with --studio=<studio-id-or-subdomain>; the audit never activates or mutates a studio"
    )
  }

  const studio = await db.studio.findFirst({
    where: {
      OR: [{ id: studioArgument }, { subdomain: studioArgument.toLowerCase() }],
    },
    select: {
      id: true,
      name: true,
      subdomain: true,
    },
  })
  if (!studio) throw new Error(`Studio ${studioArgument} was not found`)

  const snapshot = await loadStudioRyftMigrationSnapshot(studio.id, { database: db })
  const assessment = assessRyftMigrationReadiness(snapshot)
  const report = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    studio: { id: studio.id, name: studio.name, subdomain: studio.subdomain },
    snapshot,
    assessment,
  }
  if (jsonOutput) console.log(JSON.stringify(report, null, 2))
  else printHuman({ studio, snapshot, assessment })

  if (!assessment.readyForActivation && !allowBlocked) process.exitCode = 1
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
