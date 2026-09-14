import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"

let authenticated = true
let enabled = true
const calls: Array<{ lane: string; limit: number; options: Record<string, unknown> }> = []
const dependencies: Record<string, unknown> = {
  "next/server": { NextResponse: { json: (payload: unknown, options?: { status?: number }) => ({ status: options?.status || 200, payload }) } },
  "@/lib/automation-worker-auth": { hasAutomationWorkerAccess: () => authenticated ? { ok: true } : { ok: false, status: 401, error: "Unauthorized" } },
  "@/lib/payments/provider-infrastructure-rollout": { providerPaymentInfrastructureEnabled: () => enabled },
  "@/lib/payments/recurring-billing-run-lease": { withRecurringBillingRunLease: async (run: () => Promise<unknown>) => ({ acquired: true, value: await run() }) },
  "@/lib/payments/provider-setup-authority-recovery-worker": { processDueProviderSetupAuthorityRecovery: async (limit: number, options: Record<string, unknown>) => {
    calls.push({ lane: "setup", limit, options }); return { activated: 1 }
  } },
  "@/lib/payments/provider-recurring-billing-service": { processDueProviderNeutralMembershipRebilling: async (limit: number, options: Record<string, unknown>) => {
    calls.push({ lane: "membership", limit, options }); return { providerCallsStarted: 1 }
  } },
}
const moduleExports: { POST?: (request: unknown) => Promise<{ status: number; payload: Record<string, unknown> }> } = {}
runInNewContext(ts.transpileModule(readFileSync("src/app/api/internal/automations/run/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  exports: moduleExports,
  require: (name: string) => dependencies[name] || new Proxy({}, { get: () => () => { throw new Error(`Unexpected broad worker call: ${name}`) } }),
  console,
})
const post = (body: unknown) => moduleExports.POST!({ json: async () => body })
async function main() {
  const operationId = "cmrecoverysetup00000000001"
  const planId = "cmrecoveryplan000000000001"
  authenticated = false
  assert.equal((await post({ setupOperationId: operationId })).status, 401)
  assert.equal(calls.length, 0, "unauthenticated recovery must not invoke any worker")
  authenticated = true
  for (const body of [{ setupOperationId: "" }, { setupOperationId: 42 }, { setupOperationId: "invalid" },
    { membershipPlanId: false }, { setupOperationId: operationId, membershipPlanId: planId }]) {
    assert.equal((await post(body)).status, 400)
  }
  assert.equal(calls.length, 0, "invalid targets must not fall through into global processing")
  enabled = false
  assert.equal((await post({ setupOperationId: operationId })).status, 409)
  assert.equal(calls.length, 0, "disabled infrastructure must not run unrelated automations")
  enabled = true
  const setupResult = await post({ setupOperationId: operationId, limit: 500 })
  assert.equal(setupResult.status, 200)
  assert.equal(setupResult.payload.targetedSetupOperationId, operationId)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].lane, "setup")
  assert.equal(calls[0].limit, 1)
  assert.equal(calls[0].options.operationId, operationId)
  assert.equal(calls[0].options.maxCanonicalReads, 1)
  assert.equal((await post({ membershipPlanId: planId })).status, 200)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].lane, "membership")
  assert.equal(calls[1].options.planId, planId)
  assert.equal(calls[1].options.maxProviderCallsPerRun, 1)
  console.log("targeted payment recovery route logic passed")
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
