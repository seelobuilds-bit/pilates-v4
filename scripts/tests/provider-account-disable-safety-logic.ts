import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const repository = read("src/lib/payments/provider-account-repository.ts")
const service = read("src/lib/payments/provider-account-service.ts")
const transition = read(
  "src/lib/payments/provider-switch-operation-service.ts"
)
const transitionPolicy = read("src/lib/payments/provider-switch-operation.ts")
const route = read(
  "src/app/api/studio/payment-providers/accounts/[accountId]/route.ts"
)
const routing = read("src/lib/payments/payment-routing-service.ts")

const repositoryDisableStart = repository.indexOf(
  "async disable(studioId: string, accountId: string)"
)
const repositoryBlockersStart = repository.indexOf(
  "async deactivationBlockers(studioId: string, accountId: string)",
  repositoryDisableStart
)
assert.ok(
  repositoryDisableStart >= 0 && repositoryBlockersStart > repositoryDisableStart,
  "provider account repository must expose a bounded disable implementation"
)
const repositoryDisable = repository.slice(
  repositoryDisableStart,
  repositoryBlockersStart
)
const rowLock = repositoryDisable.indexOf("FOR UPDATE")
const dependencyCheck = repositoryDisable.indexOf(
  "deactivationBlockersForAccount(tx, owned.id)"
)
const disableWrite = repositoryDisable.indexOf(
  "await tx.paymentProviderAccount.update"
)
assert.ok(
  rowLock >= 0 && dependencyCheck > rowLock && disableWrite > dependencyCheck,
  "raw disable must lock and recheck every dependency in the same transaction before writing DISABLED"
)
assert.match(repositoryDisable, /ACCOUNT_DEPENDENCIES_ACTIVE/)
assert.match(
  repository,
  /providerPaymentMethod\.count\([\s\S]*status: "ACTIVE"[\s\S]*reusable: true/
)
assert.match(
  repository,
  /storedPaymentMandate\.count\([\s\S]*status: "ACTIVE"/
)
assert.match(
  repository,
  /paymentDispute\.count\([\s\S]*status: \{ notIn: \["WON", "LOST", "CANCELED"\] \}/,
  "raw account disable must count unknown and every nonterminal dispute"
)
assert.doesNotMatch(
  repository,
  /openDisputes:\s*0/,
  "disputes must never be represented by a hard-coded safe count"
)
assert.match(
  repository,
  /providerWebhookEvent\.count\([\s\S]*path: \["_current", "resourceType"\][\s\S]*equals: "DISPUTE"/,
  "unmatched and dead-letter dispute webhooks must block raw account disable"
)
assert.match(
  repository,
  /eventType: \{ startsWith: "DISPUTE_", mode: "insensitive" \}/,
  "a malformed signed dispute event without a canonical resource type must also block raw account disable"
)
assert.match(
  repository,
  /openDisputes: openLedgerDisputes \+ unresolvedDisputeEvents/,
  "the canonical ledger and unresolved signed inbox must share one fail-closed blocker count"
)

const serviceDisableStart = service.indexOf(
  "async disable(studioId: string, accountId: string)"
)
const serviceRevokeStart = service.indexOf(
  "async revoke(studioId: string, accountId: string)",
  serviceDisableStart
)
const serviceDisable = service.slice(serviceDisableStart, serviceRevokeStart)
assert.match(
  serviceDisable,
  /repository\.deactivationBlockers[\s\S]*ACCOUNT_DEPENDENCIES_ACTIVE[\s\S]*repository\.disable/,
  "the public service must refuse before invoking a repository disable when dependencies are known"
)

assert.match(route, /providerAccountApi\.disable\(accountId\)/)
assert.doesNotMatch(
  route,
  /paymentProviderAccount\.(?:update|delete)/,
  "the DELETE route must never write account status directly"
)
const activationStart = routing.indexOf(
  "export async function activateStudioPaymentRoute"
)
const retirementStart = routing.indexOf(
  "export async function retireStudioPaymentRoute",
  activationStart
)
const activation = routing.slice(activationStart, retirementStart)
const accountLock = activation.indexOf(
  'SELECT id FROM "PaymentProviderAccount"'
)
const accountRead = activation.indexOf(
  "const account = await tx.paymentProviderAccount.findFirst"
)
const routeCreate = activation.indexOf("await tx.paymentRoute.create")
assert.ok(
  accountLock >= 0 && accountRead > accountLock && routeCreate > accountRead,
  "route activation and account disable must share the provider-account row lock"
)

assert.match(
  transitionPolicy,
  /accountStatus !== "DISABLED"[\s\S]*REPAIR_PARTIAL_DISABLE[\s\S]*REPLAY/,
  "safe transition must repair accounts left DISABLED by the legacy raw path"
)
assert.match(transition, /providerAccountTransitionExecutionKind\(/)
assert.doesNotMatch(
  transition,
  /if \(!account\.acceptsNewPayments && account\.status === "DISABLED"\)/,
  "DISABLED must not abort dependency cleanup before the transition decision"
)
assert.match(
  transition,
  /REFUSE_ACCOUNT_LOST_DOWNGRADE[\s\S]*lost provider account cannot be downgraded/,
  "an ACCOUNT_LOST transition must not be weakened by a later planned-switch replay"
)
assert.match(
  transition,
  /storedPaymentMandate\.updateMany\([\s\S]*status: "REVOKED"[\s\S]*providerPaymentMethod\.updateMany\([\s\S]*status: "INACTIVE"/,
  "ACCOUNT_LOST repair must revoke saved authority in the same safe transition"
)

console.log("provider account raw-disable safety logic passed")
