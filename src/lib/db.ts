import { Prisma, PrismaClient } from "@prisma/client"
import { withReadOnlyTransactions } from "./read-only-prisma"
import { PRISMA_TRANSACTION_OPTIONS } from "./db-runtime-config"
import { createStudioReportInvalidationScheduler } from "./reporting/studio-report-invalidation-scheduler"

const REPORT_MUTATION_MODELS = new Set([
  "Booking",
  "ClassSession",
  "Client",
  "Location",
  "MerchOrder",
  "Payment",
  "StudioStripeAccount",
  "Waitlist",
])
const REPORT_MUTATION_OPERATIONS = new Set([
  "create",
  "createMany",
  "delete",
  "deleteMany",
  "update",
  "updateMany",
  "upsert",
])
const reportWarmupTimers = new Map<string, ReturnType<typeof setTimeout>>()
let hasWarnedReportFreshnessUnavailable = false
let reportFreshnessSchemaUnavailable = false
const AUTO_WARM_REPORTS_ON_MUTATION = process.env.REPORT_AUTO_WARMUP === "true"

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

function resolveDatabaseUrl() {
  const raw = process.env.DATABASE_URL
  if (!raw) return undefined

  try {
    const parsed = new URL(raw)
    // Avoid queue timeouts in low-connection pooler environments.
    if (!parsed.searchParams.has("pool_timeout")) {
      parsed.searchParams.set("pool_timeout", "30")
    }
    return parsed.toString()
  } catch {
    return raw
  }
}

const prismaUrl = resolveDatabaseUrl()

function createBasePrismaClient() {
  const options: Prisma.PrismaClientOptions = {
    transactionOptions: PRISMA_TRANSACTION_OPTIONS,
    ...(prismaUrl
      ? {
          datasources: {
            db: {
              url: prismaUrl,
            },
          },
        }
      : {}),
  }
  return withReadOnlyTransactions(new PrismaClient(options), process.env.CURRENT_QA_READ_ONLY === "true")
}

function createPrismaClient() {
  const client = createBasePrismaClient()
  const reportInvalidation = createStudioReportInvalidationScheduler((studioId) =>
    markStudioReportsChanged(client, studioId)
  )

  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const result = await query(args)
          if (!model || !REPORT_MUTATION_MODELS.has(model) || !REPORT_MUTATION_OPERATIONS.has(operation)) {
            return result
          }

          for (const studioId of collectStudioIdsFromReportMutation(args, result)) {
            reportInvalidation.schedule(studioId)
          }
          return result
        },
      },
    },
  })
}

export const db: PrismaClient = (globalForPrisma.prisma ?? createPrismaClient()) as unknown as PrismaClient

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db

function collectStudioIdsFromReportMutation(args: unknown, result: unknown) {
  const studioIds = new Set<string>()
  collectStudioId(args, studioIds)
  collectStudioId(result, studioIds)
  return studioIds
}

function collectStudioId(value: unknown, studioIds: Set<string>) {
  if (!value || typeof value !== "object") return
  if (Array.isArray(value)) {
    for (const item of value) collectStudioId(item, studioIds)
    return
  }

  const record = value as Record<string, unknown>
  if (typeof record.studioId === "string") studioIds.add(record.studioId)
  for (const key of ["data", "where", "create", "update"]) {
    collectStudioId(record[key], studioIds)
  }
}

async function markStudioReportsChanged(client: PrismaClient, studioId: string) {
  if (reportFreshnessSchemaUnavailable) return
  try {
    await client.$executeRaw`
      INSERT INTO "StudioReportFreshness" ("studioId", "version", "updatedAt")
      VALUES (${studioId}, 1, NOW())
      ON CONFLICT ("studioId") DO UPDATE SET
        "version" = "StudioReportFreshness"."version" + 1,
        "updatedAt" = NOW()
    `
    await client.$executeRaw`
      UPDATE "StudioReportSnapshot"
      SET "expiresAt" = NOW(), "updatedAt" = NOW()
      WHERE "studioId" = ${studioId}
    `
    queueReportWarmup(studioId)
  } catch (error) {
    if (isMissingReportFreshnessSchema(error)) {
      reportFreshnessSchemaUnavailable = true
    }
    if (!hasWarnedReportFreshnessUnavailable) {
      hasWarnedReportFreshnessUnavailable = true
      console.warn("Studio report live freshness skipped. Apply prisma/sql/add_studio_report_freshness.sql to enable it.", error)
    }
  }
}

function isMissingReportFreshnessSchema(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  if (error.code !== "P2010") return false
  const databaseCode = error.meta?.code
  return databaseCode === "42P01"
}

function queueReportWarmup(studioId: string) {
  if (!AUTO_WARM_REPORTS_ON_MUTATION) return

  const existing = reportWarmupTimers.get(studioId)
  if (existing) clearTimeout(existing)

  const timer = setTimeout(() => {
    reportWarmupTimers.delete(studioId)
    void import("@/lib/reporting/studio-report-warmup")
      .then(({ warmStudioReportSnapshotSet }) =>
        warmStudioReportSnapshotSet({
          studioId,
          periods: ["7", "30"],
          maxLocations: 6,
        })
      )
      .catch((error) => {
        console.error("Failed to warm live studio report snapshots:", { studioId, error })
      })
  }, 1_500)
  reportWarmupTimers.set(studioId, timer)
}
