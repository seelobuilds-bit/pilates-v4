import { PrismaClient } from "@prisma/client"
import { loadLocalEnv } from "./lib/load-local-env"
import { compareRyftPaymentProjection } from "../src/lib/ryft-migration-readiness"
import { PAYMENT_PLATFORM_ACCOUNT_SCOPE } from "../src/lib/payments/provider"
import { createRyftClient } from "../src/lib/ryft/client"
import { getRyftServerConfig, type RyftEnvironment } from "../src/lib/ryft/config"

loadLocalEnv()

const db = new PrismaClient()
const argv = process.argv.slice(2)
const jsonOutput = argv.includes("--json")
const allowDrift = argv.includes("--allow-drift")
const studioArgument = argv
  .find((argument) => argument.startsWith("--studio="))
  ?.slice("--studio=".length)
  .trim()
const hours = Number(
  argv.find((argument) => argument.startsWith("--hours="))?.slice("--hours=".length) || 168
)
const limit = Number(
  argv.find((argument) => argument.startsWith("--limit="))?.slice("--limit=".length) || 500
)

function reconciliationPaceMs(environment: RyftEnvironment) {
  const raw =
    argv.find((argument) => argument.startsWith("--pace-ms="))?.slice("--pace-ms=".length) ||
    process.env.RYFT_RECONCILE_PACE_MS ||
    (environment === "sandbox" ? "100" : "0")
  const paceMs = Number(raw)
  if (!Number.isSafeInteger(paceMs) || paceMs < 0 || paceMs > 10_000) {
    throw new Error("--pace-ms/RYFT_RECONCILE_PACE_MS must be an integer from 0 to 10000")
  }
  return paceMs
}

function sleep(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

async function main() {
  if (!studioArgument) {
    throw new Error("Pass --studio=<studio-id-or-subdomain>; reconciliation is read-only")
  }
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 366) {
    throw new Error("--hours must be between 1 and 8784")
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5_000) {
    throw new Error("--limit must be an integer between 1 and 5000")
  }
  const config = getRyftServerConfig()
  const client = createRyftClient({}, config)
  const paceMs = reconciliationPaceMs(config.environment)
  const studio = await db.studio.findFirst({
    where: { OR: [{ id: studioArgument }, { subdomain: studioArgument.toLowerCase() }] },
    select: { id: true, name: true, subdomain: true },
  })
  if (!studio) throw new Error(`Studio ${studioArgument} was not found`)

  const payments = await db.payment.findMany({
    where: {
      studioId: studio.id,
      provider: "RYFT",
      updatedAt: { gte: new Date(Date.now() - hours * 60 * 60_000) },
    },
    select: {
      id: true,
      amount: true,
      currency: true,
      status: true,
      providerAccountScopeId: true,
      providerPaymentSessionId: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
  })

  const results: Array<Record<string, unknown>> = []
  let remoteReadCount = 0
  for (const payment of payments) {
    if (!payment.providerAccountScopeId || !payment.providerPaymentSessionId) {
      results.push({
        paymentId: payment.id,
        ok: false,
        drift: ["missing-provider-reference"],
      })
      continue
    }
    try {
      if (remoteReadCount > 0 && paceMs > 0) await sleep(paceMs)
      remoteReadCount += 1
      const remote = await client.paymentSessions.get(
        payment.providerPaymentSessionId,
        payment.providerAccountScopeId === PAYMENT_PLATFORM_ACCOUNT_SCOPE
          ? {}
          : { accountId: payment.providerAccountScopeId }
      )
      if (
        !remote.id ||
        typeof remote.amount !== "number" ||
        !Number.isSafeInteger(remote.amount) ||
        typeof remote.currency !== "string" ||
        typeof remote.status !== "string"
      ) {
        throw new Error("Ryft returned an incomplete Payment Session")
      }
      const comparison = compareRyftPaymentProjection({
        local: {
          id: payment.id,
          amountMinor: Math.trunc(payment.amount),
          currency: payment.currency,
          status: payment.status,
          providerPaymentSessionId: payment.providerPaymentSessionId,
        },
        remote: {
          id: remote.id,
          amount: remote.amount,
          currency: remote.currency,
          status: remote.status,
          localPaymentId:
            remote.metadata?.localPaymentId || remote.metadata?.paymentId || null,
        },
      })
      results.push({
        paymentId: payment.id,
        paymentSessionId: payment.providerPaymentSessionId,
        ok: comparison.drift.length === 0,
        localStatus: payment.status,
        remoteStatus: remote.status,
        expectedLocalStatus: comparison.expectedLocalStatus,
        drift: comparison.drift,
      })
    } catch (error) {
      results.push({
        paymentId: payment.id,
        paymentSessionId: payment.providerPaymentSessionId,
        ok: false,
        drift: ["remote-read-failed"],
        error: error instanceof Error ? error.message : "unknown remote read error",
      })
    }
  }

  const drifted = results.filter((result) => result.ok !== true)
  const report = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    environment: config.environment,
    studio,
    windowHours: hours,
    paceMs,
    scanned: results.length,
    matched: results.length - drifted.length,
    drifted: drifted.length,
    results,
  }
  if (jsonOutput) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(`Ryft read-only reconciliation: ${studio.name} (${studio.subdomain})`)
    console.log(`- scanned: ${report.scanned}`)
    console.log(`- request pacing: ${report.paceMs}ms`)
    console.log(`- matched: ${report.matched}`)
    console.log(`- drifted/unreadable: ${report.drifted}`)
    for (const result of drifted) {
      console.log(`- ${result.paymentId}: ${(result.drift as string[]).join(", ")}`)
    }
  }
  if (drifted.length > 0 && !allowDrift) process.exitCode = 1
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
